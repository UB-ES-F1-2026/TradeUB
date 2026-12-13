<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import AllocationChart from '../components/AllocationChart.vue'
import PortfolioHistoryChart from '../components/PortfolioHistoryChart.vue'
import PortfolioSummary from '../components/PortfolioSummary.vue'
import VerificationRequired from '../components/VerificationRequired.vue'
import { UiAlert, UiBadge, UiButton, UiCard, UiPage, UiSelect } from '../components/ui'
import { useLivePrices } from '../composables/useLivePrices'
import { usePortfolioStore } from '../stores/portfolio'
import { useVerificationStore } from '../stores/verification'
import { assetTypeLabel } from '../utils/assets'
import { formatCurrency } from '../utils/currency'
import {
  DEFAULT_POSITION_SORT,
  POSITION_SORT_OPTIONS,
  formatGainLoss,
  formatGainLossPct,
  gainLoss,
  gainLossPct,
  gainLossTrend,
  marketValue,
  sortPositions,
} from '../utils/portfolio'
import { formatUnits } from '../utils/units'

// La Cartera només està disponible amb la identitat verificada i els termes acceptats (US2.4).
// El backend també ho comprova a GET /account/positions
const verification = useVerificationStore()
const portfolio = usePortfolioStore()
const router = useRouter()

// Fins que no s'ha comprovat l'estat en aquesta visita no es mostra ni la llista ni l'avís
const checked = ref(false)

onMounted(async () => {
  await verification.load()
  checked.value = true
  if (verification.canOperate) {
    portfolio.fetchPositions()
    portfolio.fetchRealized()
  }
})

// Preus en directe (US8.1): cada preu nou substitueix el de GET /account/positions i recalcula files i resum. Amb el
// mercat tancat el preu no es mou, i en sortir de la vista el composable s'atura
const { quotes } = useLivePrices(() => portfolio.positions.map((position) => position.asset_id))
const withLivePrice = (position) => {
  const quote = quotes.value[position.asset_id]
  if (quote?.price == null) return position
  // L'hora i l'estat del mercat són per al punt en directe del gràfic d'evolució (US8.6)
  return { ...position, price: quote.price, price_at: quote.price_at, market_open: quote.market_open }
}

// Ordre de les files (US8.3). Només es calcula en carregar i en canviar el selector, amb els preus que es veuen en
// aquell moment: un preu nou en directe no mou les files de lloc. No es recorda en tornar a entrar
const sort = ref(DEFAULT_POSITION_SORT)
const sorted = shallowRef([])
watch(
  [() => portfolio.positions, sort],
  () => {
    const [criterion, direction] = sort.value.split('-')
    sorted.value = sortPositions(portfolio.positions.map(withLivePrice), criterion, direction)
  },
  { immediate: true }
)
const livePositions = computed(() => sorted.value.map(withLivePrice))

// Fitxa de l'actiu (US10.1)
const assetRoute = (ticker) => ({ name: 'actiu', params: { ticker } })
const openAsset = (ticker) => router.push(assetRoute(ticker))

// Guany o pèrdua realitzat (US8.8): només si l'usuari ja ha fet alguna venda
const realized = computed(() => (portfolio.realized?.sales ? Number(portfolio.realized.realized_pnl) : null))

const rows = computed(() =>
  livePositions.value.map((position) => {
    const amount = gainLoss(position)
    return {
      ...position,
      value: marketValue(position),
      amount,
      pct: gainLossPct(position),
      trend: gainLossTrend(amount),
    }
  })
)
</script>

<template>
  <UiPage title="Cartera">
    <template #actions>
      <UiBadge data-test="simulated-prices">
        Preus simulats
      </UiBadge>
    </template>

    <p
      v-if="!checked || verification.loading"
      class="page__muted"
    >
      Comprovant l'estat del compte…
    </p>

    <UiAlert
      v-else-if="verification.error"
      variant="error"
    >
      {{ verification.error }}
    </UiAlert>

    <template v-else-if="verification.canOperate">
      <UiAlert
        v-if="portfolio.error"
        variant="error"
        data-test="positions-error"
      >
        {{ portfolio.error }}
      </UiAlert>

      <p
        v-else-if="portfolio.loading && !portfolio.positions.length"
        class="page__muted"
      >
        Carregant les posicions…
      </p>

      <template v-else-if="!portfolio.positions.length">
        <!-- Encara que no quedin posicions, el resultat de les vendes ja fetes es continua veient (US8.8) -->
        <PortfolioSummary
          v-if="realized !== null"
          :positions="[]"
          :realized="realized"
        />
        <UiCard
          padding="lg"
          class="empty"
          data-test="positions-empty"
        >
          <p class="empty__text">
            Encara no tens cap inversió.
          </p>
          <UiButton @click="router.push('/actius')">
            Explora actius
          </UiButton>
        </UiCard>
      </template>

      <template v-else>
        <!-- Resum als 2/3 esquerres i distribució per tipus (US8.7) al terç dret, amb els mateixos preus en directe -->
        <div class="overview">
          <PortfolioSummary
            :positions="livePositions"
            :realized="realized"
          />
          <AllocationChart :positions="livePositions" />
        </div>

        <!-- Evolució del valor (US8.6), a tota l'amplada entre el resum i les posicions -->
        <PortfolioHistoryChart :positions="livePositions" />

        <UiCard padding="md">
          <div class="sort">
            <UiSelect
              v-model="sort"
              label="Ordena per"
              :options="POSITION_SORT_OPTIONS"
              data-test="positions-sort"
            />
          </div>
          <table class="positions">
            <thead>
              <tr class="eyebrow">
                <th scope="col">
                  Actiu
                </th>
                <th
                  scope="col"
                  class="positions__num"
                >
                  Unitats
                </th>
                <th
                  scope="col"
                  class="positions__num"
                >
                  Preu mitjà
                </th>
                <th
                  scope="col"
                  class="positions__num"
                >
                  Preu actual
                </th>
                <th
                  scope="col"
                  class="positions__num"
                >
                  Valor de mercat
                </th>
                <th
                  scope="col"
                  class="positions__num"
                >
                  Guany / pèrdua
                </th>
              </tr>
            </thead>
            <tbody>
              <!-- Tota la fila obre la fitxa (US10.1); amb el teclat, l'enllaç és el nom -->
              <tr
                v-for="row in rows"
                :key="row.asset_id"
                class="positions__row"
                data-test="position-row"
                @click="openAsset(row.ticker)"
              >
                <td class="positions__asset">
                  <RouterLink
                    :to="assetRoute(row.ticker)"
                    class="positions__main positions__link"
                    data-test="position-link"
                    @click.stop
                  >
                    {{ row.name }}
                  </RouterLink>
                  <span class="positions__sub">{{ row.ticker }} · {{ assetTypeLabel(row.type) }}</span>
                </td>
                <td
                  class="positions__num positions__units tabular"
                  data-test="position-units"
                >
                  <span class="positions__label">Unitats </span>{{ formatUnits(row.units) }}
                </td>
                <td
                  class="positions__num positions__avg tabular"
                  data-test="position-avg-price"
                >
                  <span class="positions__label">Preu mitjà </span>{{ formatCurrency(Number(row.avg_price)) }}
                </td>
                <td
                  class="positions__num positions__price tabular"
                  data-test="position-price"
                >
                  <span class="positions__label">Preu actual </span>{{ formatCurrency(Number(row.price)) }}
                </td>
                <td
                  class="positions__num positions__value tabular"
                  data-test="position-value"
                >
                  {{ formatCurrency(row.value) }}
                </td>
                <td
                  class="positions__num positions__result tabular"
                  :class="`positions__result--${row.trend}`"
                  data-test="position-result"
                >
                  <span class="positions__main">{{ formatGainLoss(row.amount) }}</span>
                  <span class="positions__sub">{{ formatGainLossPct(row.pct, row.amount) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </UiCard>
      </template>
    </template>

    <VerificationRequired
      v-else
      message="Verifica la teva identitat i accepta els termes i condicions per consultar la teva cartera."
    />
  </UiPage>
</template>

<style scoped>
.page__muted {
  color: var(--tub-text-muted);
}

.empty {
  display: grid;
  justify-items: center;
  gap: var(--tub-space-3);
  text-align: center;
}
.empty__text {
  font-size: var(--tub-text-lg);
  font-weight: 600;
  color: var(--tub-text);
}

.overview {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  gap: var(--tub-space-5);
}

/* A la dreta, a sobre de la taula; a 900 px o menys ocupa tota l'amplada */
.sort {
  width: 20rem;
  margin-left: auto;
}

.positions {
  width: 100%;
  border-collapse: collapse;
}
.positions th {
  padding: var(--tub-space-3);
  border-bottom: 1px solid var(--tub-border);
  color: var(--tub-text-muted);
  text-align: left;
}
.positions td {
  padding: var(--tub-space-4) var(--tub-space-3);
  border-bottom: 1px solid var(--tub-border);
  vertical-align: middle;
}
.positions__row:last-child td {
  border-bottom: 0;
}
/* Fila clicable: el mateix fons en passar el ratolí que l'Historial */
.positions__row {
  cursor: pointer;
}
.positions__row:hover td {
  background: var(--tub-surface-2);
}
.positions__link {
  text-decoration: none;
}
.positions__link:hover {
  text-decoration: underline;
}
.positions .positions__num {
  text-align: right;
  white-space: nowrap;
}
.positions__main,
.positions__sub {
  display: block;
}
.positions__main {
  font-weight: 600;
  color: var(--tub-text);
}
.positions__sub {
  margin-top: var(--tub-space-1);
  font-size: var(--tub-text-sm);
  color: var(--tub-text-muted);
}
.positions__value {
  font-weight: 600;
  color: var(--tub-text);
}
.positions__result--up .positions__main,
.positions__result--up .positions__sub {
  color: var(--tub-green-dark);
}
.positions__result--down .positions__main,
.positions__result--down .positions__sub {
  color: var(--tub-danger-text);
}
.positions__label {
  display: none;
}

@media (max-width: 900px) {
  .overview {
    grid-template-columns: minmax(0, 1fr);
  }
  .sort {
    width: 100%;
  }
  /* Cada posició passa a ser un bloc: actiu i valor a dalt, detall i resultat a sota */
  .positions thead {
    display: none;
  }
  .positions__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'asset value'
      'units result'
      'avg result'
      'price result';
    gap: var(--tub-space-1) var(--tub-space-3);
    padding: var(--tub-space-3) 0;
    border-bottom: 1px solid var(--tub-border);
  }
  .positions__row:last-child {
    border-bottom: 0;
  }
  .positions td,
  .positions__row:last-child td {
    display: block;
    padding: 0;
    border-bottom: 0;
  }
  .positions__asset {
    grid-area: asset;
  }
  .positions .positions__value {
    grid-area: value;
  }
  .positions .positions__units,
  .positions .positions__avg,
  .positions .positions__price {
    text-align: left;
    font-size: var(--tub-text-sm);
    color: var(--tub-text-muted);
  }
  .positions__units {
    grid-area: units;
  }
  .positions__avg {
    grid-area: avg;
  }
  .positions__price {
    grid-area: price;
  }
  .positions .positions__result {
    grid-area: result;
    align-self: end;
  }
  .positions__label {
    display: inline;
  }
}
</style>
