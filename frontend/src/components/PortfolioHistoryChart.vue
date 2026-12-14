<script setup>
import { computed, ref, useId, watch } from 'vue'
import { apiGet } from '../services/api'
import { formatCurrency } from '../utils/currency'
import { PORTFOLIO_HISTORY_ERROR, livePortfolioQuote, portfolioHistoryPath, toHistoryPoints } from '../utils/portfolioHistory'
import {
  DEFAULT_PRICE_RANGE,
  PRICE_RANGE_NAMES,
  PRICE_RANGE_TABS,
  appendLivePoint,
  formatPointDate,
} from '../utils/priceChart'
import PriceChart from './PriceChart.vue'
import { UiAlert, UiCard, UiTabs } from './ui'

// Evolució del valor de la cartera (US8.6), amb el gràfic i els rangs de la fitxa (US10.2). Cada rang demana
// GET /account/portfolio-history; a 1D, mentre algun mercat és obert, hi entra el "Valor total" en directe (C2) sense
// tornar a demanar l'historial. Amb menys historial que el rang es mostra el que hi ha, i sense cap punt no surt (C4)
const props = defineProps({
  // Posicions amb el preu en directe: units, avg_price, price, price_at i market_open
  positions: { type: Array, required: true },
})

const range = ref(DEFAULT_PRICE_RANGE)
const points = ref([])
const loading = ref(false)
const error = ref('')
const panelId = useId()

// Si es canvia de rang abans que arribi la resposta, la vella no s'aplica
let lastRequest = 0

async function load() {
  const request = ++lastRequest
  points.value = []
  error.value = ''
  loading.value = true
  try {
    const data = await apiGet(portfolioHistoryPath(range.value))
    if (request === lastRequest) points.value = toHistoryPoints(data?.points)
  } catch {
    if (request === lastRequest) error.value = PORTFOLIO_HISTORY_ERROR
  } finally {
    if (request === lastRequest) loading.value = false
  }
}

watch(range, load, { immediate: true })

// Valor en directe: només quan ja hi ha historial (appendLivePoint decideix si hi entra)
watch(
  () => livePortfolioQuote(props.positions),
  (quote) => {
    if (points.value.length) points.value = appendLivePoint(points.value, quote, range.value)
  },
)

const visible = computed(() => loading.value || Boolean(error.value) || points.value.length > 0)
const rangeName = computed(() => PRICE_RANGE_NAMES[range.value])
// La data i l'hora de cada punt (C3), també a 1A
const formatTitle = (at) => formatPointDate(at)
</script>

<template>
  <UiCard
    v-if="visible"
    padding="md"
    class="history"
    data-test="portfolio-history"
  >
    <div class="history__head">
      <p class="eyebrow">
        Evolució
      </p>
      <UiTabs
        v-model="range"
        :options="PRICE_RANGE_TABS"
        label="Rang del gràfic"
        :controls="panelId"
        data-test="history-range-tabs"
      />
    </div>

    <div
      :id="panelId"
      role="tabpanel"
      :aria-label="`Evolució de la cartera · ${rangeName}`"
      class="history__panel"
    >
      <UiAlert
        v-if="error"
        variant="error"
        data-test="history-error"
      >
        {{ error }}
      </UiAlert>
      <p
        v-else-if="loading"
        class="history__muted"
      >
        Carregant el gràfic…
      </p>
      <!-- Línia neutra: el valor també puja i baixa amb les compres i les vendes, i no és un guany ni una pèrdua -->
      <PriceChart
        v-else
        :points="points"
        :label="`Valor de la cartera · ${rangeName}`"
        :format-title="formatTitle"
        :format-value="formatCurrency"
      />
    </div>
  </UiCard>
</template>

<style scoped>
.history {
  display: grid;
  min-width: 0;
  gap: var(--tub-space-4);
}
.history__head {
  display: grid;
  justify-items: start;
  gap: var(--tub-space-2);
}
.history__head .eyebrow {
  color: var(--tub-text-muted);
}
/* Mateixa alçada que el gràfic, perquè la targeta no salti en canviar de rang */
.history__panel {
  display: grid;
  min-width: 0;
  min-height: 18rem;
}
.history__muted {
  align-self: center;
  justify-self: center;
  color: var(--tub-text-muted);
  font-size: var(--tub-text-sm);
}

@media (max-width: 900px) {
  .history__panel {
    min-height: 13rem;
  }
}
</style>
