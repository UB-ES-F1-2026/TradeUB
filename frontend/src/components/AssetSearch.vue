<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { apiGet } from '../services/api'
import { useLivePrices } from '../composables/useLivePrices'
import MarketClosed from './MarketClosed.vue'
import { UiAlert, UiBadge, UiButton, UiCard, UiInput, UiTabs } from './ui'
import {
  ALL_ASSET_TYPES,
  ASSETS_LOAD_ERROR,
  ASSET_TYPE_TABS,
  NO_ASSETS_FOUND,
  SEARCH_DELAY_MS,
  assetTypeLabel,
  assetsSearchPath,
  filterAssetsByType,
  dailyChangeTrend,
  formatDailyChange,
  formatPrice,
  formatPriceTime,
} from '../utils/assets'

// Cercador d'actius (US5.1). Cerca mentre s'escriu pel nom, el ticker o l'ISIN; sense text mostra tot el catàleg.
// Cercar no és operar: es mostra a tots els usuaris registrats, encara que no estiguin verificats
// Amb selectable (només si l'usuari pot operar), cada resultat es pot triar per comprar-lo (US6.1, event select) i,
// si l'usuari en té unitats a holdings, per vendre-les (US6.2, event sell)
// Els preus són en directe (US5.6): s'actualitzen cada segon i l'event quotes els passa a qui obre la compra o la
// venda, perquè la targeta faci servir el mateix preu que la llista
const props = defineProps({
  selectable: { type: Boolean, default: false },
  // Unitats de cada posició per id d'actiu, com account.positions
  holdings: { type: Object, default: () => ({}) },
  // Id de l'actiu de la targeta oberta: el seu preu se segueix encara que la cerca ja no el mostri
  follow: { type: Number, default: null },
})
const emit = defineEmits(['select', 'sell', 'quotes'])

const canSell = (asset) => props.selectable && (props.holdings[asset.id] ?? 0) > 0

// El text de la cerca. Actius el pot omplir des de fora (v-model:query): en prémer un avís de l'actualitat del mercat
// (US17.1) s'hi posa el ticker. Si el pare no el passa, el cercador el gestiona sol
const query = defineModel('query', { type: String, default: '' })
const assets = ref([])
// Pestanya de tipus (US5.2). Filtra al frontend les files de la cerca, ja amb el preu en directe (US5.6), sense
// tornar a demanar el catàleg
const type = ref(ALL_ASSET_TYPES)
const visibleAssets = computed(() => filterAssetsByType(rows.value, type.value))
const resultsId = useId()
const typeLabel = computed(() => ASSET_TYPE_TABS.find((tab) => tab.value === type.value).label)
const loading = ref(false)
const error = ref('')

let timer = null
let lastRequest = 0

async function search() {
  const request = ++lastRequest
  const text = query.value.trim()
  loading.value = true
  error.value = ''
  try {
    const data = await apiGet(assetsSearchPath(text))
    // Si mentrestant s'ha fet una altra cerca, aquesta resposta ja no s'aplica
    if (request !== lastRequest) return
    assets.value = Array.isArray(data) ? data : []
  } catch {
    if (request !== lastRequest) return
    assets.value = []
    error.value = ASSETS_LOAD_ERROR
  } finally {
    if (request === lastRequest) loading.value = false
  }
}

// S'espera que l'usuari pari d'escriure per no fer una petició a cada tecla
watch(query, () => {
  clearTimeout(timer)
  timer = setTimeout(search, SEARCH_DELAY_MS)
})

onMounted(search)
onBeforeUnmount(() => clearTimeout(timer))

// --- Preus en directe ----------------------------------------------------------------------------------------
const followed = computed(() => {
  const ids = assets.value.map((asset) => asset.id)
  return props.follow !== null && !ids.includes(props.follow) ? [...ids, props.follow] : ids
})
const { quotes } = useLivePrices(followed)

// Cada fila mostra la cotització més recent: la del directe, tret que la cerca acabi de tornar amb una de posterior
const isFresher = (quote, asset) => quote && !(Date.parse(asset.price_at) > Date.parse(quote.price_at))
const rows = computed(() =>
  assets.value.map((asset) => {
    const quote = quotes.value[asset.id]
    return isFresher(quote, asset) ? { ...asset, ...quote } : asset
  }),
)

// Sentit de l'últim canvi de preu de cada actiu, per marcar-lo un moment en verd o en vermell. round canvia a cada
// actualització: com que forma part de la key, la cel·la es torna a crear i el destell torna a començar
const ticks = ref({})
let round = 0
watch(quotes, (next, previous) => {
  round += 1
  const changed = {}
  for (const [id, quote] of Object.entries(next)) {
    const before = Number(previous?.[id]?.price)
    const now = Number(quote.price)
    if (previous?.[id] && Number.isFinite(before) && Number.isFinite(now) && now !== before) {
      changed[id] = { trend: now > before ? 'up' : 'down', round }
    }
  }
  ticks.value = changed
  emit('quotes', next)
})
</script>

<template>
  <UiCard class="assets">
    <p class="eyebrow">
      Cercar actius
    </p>

    <UiInput
      v-model="query"
      label="Nom, ticker o ISIN"
      type="search"
      placeholder="Ex.: Apple, AAPL o US0378331005"
      data-test="asset-search"
    />

    <UiTabs
      v-model="type"
      :options="ASSET_TYPE_TABS"
      label="Tipus d'actiu"
      :controls="resultsId"
      data-test="asset-type-tabs"
    />

    <div
      :id="resultsId"
      role="tabpanel"
      :aria-label="typeLabel"
    >
      <!-- Només els avisos s'anuncien: els preus canvien cada segon i el lector de pantalla no pararia -->
      <div aria-live="polite">
        <UiAlert
          v-if="error"
          variant="error"
        >
          {{ error }}
        </UiAlert>

        <p
          v-else-if="!visibleAssets.length && loading"
          class="assets__muted"
        >
          Carregant actius…
        </p>

        <p
          v-else-if="!visibleAssets.length"
          class="assets__muted"
          data-test="no-results"
        >
          {{ NO_ASSETS_FOUND }}
        </p>
      </div>

      <div
        v-if="!error && visibleAssets.length"
        class="assets__table"
        :class="{ 'assets__table--selectable': selectable }"
      >
        <!-- Columnes fixes (decisió del PO, 25/11): Actiu, Tipus, Preu, Variació i, si pot operar, Accions -->
        <div
          class="assets__row assets__head eyebrow"
          aria-hidden="true"
        >
          <span>Actiu</span>
          <span>Tipus</span>
          <span class="assets__num">Preu</span>
          <span class="assets__num">Variació</span>
        </div>

        <ul
          class="assets__list"
          :aria-busy="loading"
        >
          <li
            v-for="asset in visibleAssets"
            :key="asset.ticker"
            class="assets__row assets__item"
            data-test="asset-result"
          >
            <div class="assets__info">
              <p class="assets__name">
                {{ asset.name }}
              </p>
              <p class="assets__ticker tabular">
                {{ asset.ticker }}
              </p>
            </div>
            <div class="assets__type">
              <UiBadge>{{ assetTypeLabel(asset.type) }}</UiBadge>
            </div>
            <!-- Preu en directe amb l'hora; amb el mercat tancat, la lluna i l'hora del tancament (US5.6) -->
            <div
              :key="ticks[asset.id] ? `${asset.ticker}-${ticks[asset.id].round}` : asset.ticker"
              class="assets__quote assets__num tabular"
              :class="ticks[asset.id] && `assets__quote--${ticks[asset.id].trend}`"
            >
              <p
                class="assets__price"
                data-test="asset-price"
              >
                <span
                  v-if="ticks[asset.id]"
                  class="assets__tick"
                  aria-hidden="true"
                >{{ ticks[asset.id].trend === 'up' ? '↑' : '↓' }}</span>
                {{ formatPrice(asset.price) }}
              </p>
              <p
                class="assets__time"
                data-test="asset-time"
              >
                <MarketClosed
                  v-if="asset.market_open === false"
                  :price-at="asset.price_at"
                />
                <template v-else>
                  {{ formatPriceTime(asset.price_at) }}
                </template>
              </p>
            </div>
            <p
              class="assets__change assets__num tabular"
              :class="`assets__change--${dailyChangeTrend(asset.daily_change_pct)}`"
              data-test="asset-change"
            >
              {{ formatDailyChange(asset.daily_change_pct) }}
            </p>
            <!-- Espai fix per a "Compra" i "Ven": si no es pot vendre, el de "Ven" queda buit i les columnes no es mouen -->
            <div
              v-if="selectable"
              class="assets__actions"
            >
              <UiButton
                variant="secondary"
                size="sm"
                :aria-label="`Comprar ${asset.name}`"
                data-test="asset-select"
                @click="emit('select', asset)"
              >
                Compra
              </UiButton>
              <UiButton
                v-if="canSell(asset)"
                variant="secondary"
                size="sm"
                :aria-label="`Vendre ${asset.name}`"
                data-test="asset-sell"
                @click="emit('sell', asset)"
              >
                Ven
              </UiButton>
            </div>
          </li>
        </ul>
      </div>
    </div>
  </UiCard>
</template>

<style scoped>
.assets {
  display: grid;
  gap: var(--tub-space-3);
}
.assets__muted {
  color: var(--tub-text-muted);
}
.assets__table {
  --assets-columns: minmax(0, 1fr) 5.5rem 9.5rem 5.5rem;
}
.assets__table--selectable {
  --assets-columns: minmax(0, 1fr) 5.5rem 9.5rem 5.5rem 11rem;
}
.assets__row {
  display: grid;
  grid-template-columns: var(--assets-columns);
  align-items: center;
  gap: var(--tub-space-4);
}
.assets__head {
  padding-bottom: var(--tub-space-2);
}
.assets__num {
  text-align: right;
}
.assets__list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.assets__item {
  padding: var(--tub-space-3) 0;
  border-top: 1px solid var(--tub-border);
}
.assets__info {
  min-width: 0;
}
.assets__name {
  font-weight: 600;
  color: var(--tub-text);
  overflow-wrap: anywhere;
}
.assets__ticker {
  font-size: var(--tub-text-sm);
  color: var(--tub-text-muted);
}
.assets__quote {
  padding: var(--tub-space-1) var(--tub-space-2);
  border-radius: var(--tub-radius-sm);
  white-space: nowrap;
}
.assets__price {
  font-weight: 600;
  color: var(--tub-text);
}
/* Quan el preu acaba de pujar o de baixar, el fons s'il·lumina en verd o en vermell i s'esvaeix */
.assets__quote--up {
  --assets-flash: var(--tub-green-soft);
  animation: assets-flash 0.9s ease-out;
}
.assets__quote--up .assets__price {
  color: var(--tub-green-dark);
}
.assets__quote--down {
  --assets-flash: var(--tub-danger-bg);
  animation: assets-flash 0.9s ease-out;
}
.assets__quote--down .assets__price {
  color: var(--tub-danger-text);
}
@keyframes assets-flash {
  from {
    background: var(--assets-flash);
  }
  to {
    background: transparent;
  }
}
@media (prefers-reduced-motion: reduce) {
  .assets__quote--up,
  .assets__quote--down {
    animation: none;
  }
}
.assets__tick {
  margin-right: var(--tub-space-1);
  font-size: var(--tub-text-xs);
}
.assets__time {
  font-size: var(--tub-text-xs);
  color: var(--tub-text-muted);
}
.assets__change {
  font-weight: 600;
}
.assets__change--up {
  color: var(--tub-green-dark);
}
.assets__change--down {
  color: var(--tub-danger-text);
}
.assets__change--flat {
  color: var(--tub-text-muted);
}
.assets__actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--tub-space-2);
}

/* A 900 px o menys no hi caben les cinc columnes: el nom va a dalt; el tipus, el preu i la variació a sota, i els
   botons a la línia següent */
@media (max-width: 900px) {
  .assets__head {
    display: none;
  }
  .assets__row {
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-areas:
      'info info info'
      'type quote change'
      'actions actions actions';
    gap: var(--tub-space-2) var(--tub-space-3);
  }
  .assets__info {
    grid-area: info;
  }
  .assets__type {
    grid-area: type;
  }
  .assets__quote {
    grid-area: quote;
  }
  .assets__change {
    grid-area: change;
  }
  .assets__actions {
    grid-area: actions;
  }
}
</style>
