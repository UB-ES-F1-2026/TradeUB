<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AssetNews from '../components/AssetNews.vue'
import AssetPosition from '../components/AssetPosition.vue'
import AssetPriceChart from '../components/AssetPriceChart.vue'
import BuyCard from '../components/BuyCard.vue'
import MarketClosed from '../components/MarketClosed.vue'
import PriceAlerts from '../components/PriceAlerts.vue'
import SellCard from '../components/SellCard.vue'
import { UiAlert, UiBadge, UiButton, UiCard, UiPage } from '../components/ui'
import { useLivePrices } from '../composables/useLivePrices'
import { apiGet, ApiError } from '../services/api'
import { useAccountStore } from '../stores/account'
import { usePortfolioStore } from '../stores/portfolio'
import { useVerificationStore } from '../stores/verification'
import {
  ASSET_LOAD_ERROR,
  ASSET_NOT_FOUND,
  assetTypeLabel,
  dailyChangeTrend,
  formatDailyChange,
  formatPrice,
  formatPriceTime,
} from '../utils/assets'

// Fitxa d'un actiu (US10.1): /actius/:ticker amb les dades de GET /assets/{ticker} i el preu en directe (US5.6).
// La veuen tots els usuaris registrats, com el cercador
const route = useRoute()
const router = useRouter()
const verification = useVerificationStore()
const portfolio = usePortfolioStore()
const account = useAccountStore()

const asset = ref(null)
const loading = ref(false)
const notFound = ref(false)
const error = ref('')

// Si es canvia de fitxa abans que arribi la resposta, la vella no s'aplica
let lastRequest = 0

async function load(ticker) {
  const request = ++lastRequest
  asset.value = null
  notFound.value = false
  error.value = ''
  loading.value = true
  try {
    const data = await apiGet(`/assets/${encodeURIComponent(ticker)}`)
    if (request === lastRequest) asset.value = data
  } catch (e) {
    if (request !== lastRequest) return
    if (e instanceof ApiError && e.status === 404) notFound.value = true
    else error.value = ASSET_LOAD_ERROR
  } finally {
    if (request === lastRequest) loading.value = false
  }
}

watch(() => route.params.ticker, (ticker) => ticker && load(ticker), { immediate: true })

// Preu en directe: el mateix composable i els mateixos formats que Actius
const { quotes } = useLivePrices(() => (asset.value ? [asset.value.id] : []))
const live = computed(() => asset.value && { ...asset.value, ...quotes.value[asset.value.id] })
const trend = computed(() => dailyChangeTrend(live.value?.daily_change_pct))

// La posició (C3) només la veu qui pot operar i si en té unitats. Surt de GET /account/positions, com a la Cartera, i
// es valora amb el preu en directe. Si les posicions no es poden llegir, la fitxa es mostra igual, sense la secció.
// El store account en guarda les unitats que fa servir la targeta de venda
onMounted(async () => {
  await verification.load()
  if (!verification.canOperate) return
  portfolio.fetchPositions()
  account.fetchPositions().catch(() => {})
})
const position = computed(() => {
  if (!verification.canOperate || !live.value) return null
  const held = portfolio.positions.find((p) => p.asset_id === live.value.id)
  return Number(held?.units) > 0 ? { ...held, price: live.value.price } : null
})

// --- Operar (C4) ---------------------------------------------------------------------------------------------
// Només es compra i es ven des de la fitxa, i només qui pot operar (el backend també ho comprova). "Ven" surt si
// l'usuari té unitats. Les targetes són les d'Actius, sense canvis, i reben l'actiu amb el preu en directe
const canSell = computed(() => verification.canOperate && account.unitsHeld(live.value?.id) > 0)
// 'buy', 'sell' o null. Només n'hi ha una d'oberta alhora
const operation = ref(null)

// En tancar la targeta (s'hagi operat o no) es tornen a llegir les posicions, perquè la secció quadri
function closeOperation() {
  operation.value = null
  portfolio.fetchPositions()
}

// "Torna" va a la pantalla d'on s'ha vingut. Si la fitxa s'ha obert directament (sense pantalla anterior a l'app),
// porta a Actius
function back() {
  if (router.options.history.state?.back) router.back()
  else router.push({ name: 'actius' })
}
</script>

<template>
  <UiPage>
    <p
      v-if="loading"
      class="asset__muted"
    >
      Carregant l'actiu…
    </p>

    <!-- Actiu inexistent: targeta centrada amb una icona, com la 404 -->
    <div
      v-else-if="notFound"
      class="asset__center"
    >
      <UiCard
        padding="lg"
        class="asset__missing"
        data-test="asset-not-found"
      >
        <svg
          class="asset__missing-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <circle
            cx="10.5"
            cy="10.5"
            r="6.5"
          />
          <path d="M7.5 10.5h6M15.5 15.5 20 20" />
        </svg>
        <h1 class="asset__missing-title">
          {{ ASSET_NOT_FOUND }}
        </h1>
        <RouterLink
          :to="{ name: 'actius' }"
          class="asset__link"
          data-test="asset-not-found-link"
        >
          Ves a Actius
        </RouterLink>
      </UiCard>
    </div>

    <template v-else>
      <div>
        <UiButton
          variant="ghost"
          size="sm"
          data-test="asset-back"
          @click="back"
        >
          ‹ Torna
        </UiButton>
      </div>

      <UiAlert
        v-if="error"
        variant="error"
        data-test="asset-error"
      >
        {{ error }}
      </UiAlert>

      <template v-else-if="live">
        <!-- Capçalera de marca: dades de l'actiu i preu en directe -->
        <section
          class="hero tub-on-dark"
          data-test="asset-header"
        >
          <div class="hero__main">
            <p
              class="hero__meta eyebrow"
              data-test="asset-meta"
            >
              {{ live.ticker }} · ISIN {{ live.isin || '—' }} · {{ assetTypeLabel(live.type) }}
            </p>
            <h1
              class="hero__name"
              data-test="asset-name"
            >
              {{ live.name }}
            </h1>
            <p class="hero__quote">
              <span
                class="hero__price tabular"
                data-test="asset-price"
              >{{ formatPrice(live.price) }}</span>
              <span
                class="hero__change tabular"
                :class="`hero__change--${trend}`"
                data-test="asset-change"
              >{{ formatDailyChange(live.daily_change_pct) }}</span>
              <span
                class="hero__time tabular"
                data-test="asset-time"
              >
                <MarketClosed
                  v-if="live.market_open === false"
                  :price-at="live.price_at"
                />
                <template v-else>
                  <span
                    class="hero__live"
                    aria-hidden="true"
                  />
                  {{ formatPriceTime(live.price_at) }}
                </template>
              </span>
            </p>
          </div>
          <div class="hero__side">
            <!-- El catàleg és simulat: els preus no són de mercat (US5.3) -->
            <UiBadge
              variant="on-dark"
              data-test="simulated-prices"
            >
              Preus simulats
            </UiBadge>
            <div
              v-if="verification.canOperate"
              class="hero__actions"
            >
              <UiButton
                data-test="asset-buy"
                @click="operation = 'buy'"
              >
                Compra
              </UiButton>
              <UiButton
                v-if="canSell"
                variant="secondary"
                data-test="asset-sell"
                @click="operation = 'sell'"
              >
                Ven
              </UiButton>
            </div>
          </div>
        </section>

        <div
          class="asset__columns"
          :class="{ 'asset__columns--split': position || operation }"
        >
          <!-- Gràfic del preu amb els rangs (US10.2), amb el mateix preu en directe que la capçalera -->
          <AssetPriceChart :asset="live" />
          <!-- Columna dreta: la targeta de compra o venda, damunt de la posició -->
          <div
            v-if="position || operation"
            class="asset__side"
          >
            <template v-if="operation && verification.canOperate">
              <BuyCard
                v-if="operation === 'buy'"
                :asset="live"
                @close="closeOperation"
              />
              <SellCard
                v-else
                :asset="live"
                @close="closeOperation"
              />
            </template>
            <AssetPosition
              v-if="position"
              :position="position"
            />
          </div>
        </div>

        <!-- Alertes de preu (US15.1): com la posició, només per a qui pot operar -->
        <PriceAlerts
          v-if="verification.canOperate"
          :key="live.id"
          :asset="live"
        />

        <!-- Titulars simulats de l'actiu (US17.3), a tota l'amplada i sota el gràfic -->
        <AssetNews :asset-id="live.id" />
      </template>
    </template>
  </UiPage>
</template>

<style scoped>
.asset__muted {
  color: var(--tub-text-muted);
}

.hero {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--tub-space-5);
  padding: var(--tub-space-6);
  border-radius: var(--tub-radius-xl);
  background: var(--tub-gradient-brand);
  box-shadow: var(--tub-shadow-card);
}
.hero__main {
  display: grid;
  gap: var(--tub-space-2);
  min-width: 0;
}
.hero__meta {
  color: var(--tub-text-on-dark-muted);
}
.hero__name {
  font-size: var(--tub-text-xl);
  font-weight: var(--tub-display-weight);
  letter-spacing: var(--tub-tracking-tight);
  overflow-wrap: anywhere;
}
.hero__quote {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--tub-space-2) var(--tub-space-4);
}
.hero__price {
  font-size: var(--tub-text-2xl);
  font-weight: var(--tub-display-weight);
  letter-spacing: var(--tub-tracking-tight);
}
.hero__change {
  font-size: var(--tub-text-lg);
  font-weight: 700;
}
.hero__change--up {
  color: var(--tub-green-light);
}
.hero__change--down {
  color: var(--tub-danger-light);
}
.hero__change--flat,
.hero__time {
  color: var(--tub-text-on-dark-muted);
}
.hero__time {
  display: inline-flex;
  align-items: center;
  gap: var(--tub-space-2);
}
/* Punt de "preu en directe" davant de l'hora */
.hero__live {
  width: 0.6rem;
  height: 0.6rem;
  border: 2px solid var(--tub-green-light);
  border-radius: var(--tub-radius-pill);
  background: var(--tub-green);
}
.hero__side {
  display: grid;
  justify-items: end;
  gap: var(--tub-space-4);
}

/* El gràfic ocupa els 2/3 esquerres i la posició el terç dret; sense posició, el gràfic ocupa tota l'amplada */
.asset__columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--tub-space-5);
  align-items: start;
}
.asset__columns--split {
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
}
.hero__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tub-space-3);
}
.asset__side {
  display: grid;
  gap: var(--tub-space-5);
}
.asset__center {
  display: grid;
  place-items: center;
  min-height: 50vh;
}
.asset__missing {
  display: grid;
  justify-items: center;
  gap: var(--tub-space-3);
  width: min(100%, 36rem);
  text-align: center;
}
.asset__missing-icon {
  width: 2.5rem;
  height: 2.5rem;
  color: var(--tub-text-muted);
}
.asset__missing-title {
  font-size: var(--tub-text-xl);
  font-weight: 700;
  color: var(--tub-text);
}
.asset__link {
  font-weight: 600;
  color: var(--tub-primary);
  text-decoration: none;
}
.asset__link:hover {
  text-decoration: underline;
}

@media (max-width: 900px) {
  .hero {
    padding: var(--tub-space-5);
  }
  .hero__side {
    justify-items: start;
  }
  .hero__price {
    font-size: var(--tub-text-xl);
  }
  .asset__columns--split {
    grid-template-columns: minmax(0, 1fr);
  }
  /* En una sola columna, la targeta i la posició van abans del gràfic */
  .asset__side {
    order: -1;
  }
}
</style>
