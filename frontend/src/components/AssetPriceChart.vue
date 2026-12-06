<script setup>
import { computed, ref, useId, watch } from 'vue'
import { apiGet } from '../services/api'
import { formatPrice } from '../utils/assets'
import {
  DEFAULT_PRICE_RANGE,
  NO_PRICES,
  PRICE_RANGE_NAMES,
  PRICE_RANGE_TABS,
  PRICES_LOAD_ERROR,
  appendLivePoint,
  assetPricesPath,
  formatPeriodChange,
  formatPointDate,
  periodChange,
  toChartPoints,
} from '../utils/priceChart'
import PriceChart from './PriceChart.vue'
import { UiAlert, UiCard, UiTabs } from './ui'

// Gràfic del preu a la fitxa d'un actiu (US10.2). Cada rang demana GET /assets/{ticker}/prices (issue 206); a 1D i amb el
// mercat obert, cada preu en directe que rep la fitxa (US5.6) hi entra. Al costat dels rangs, la variació del període
const props = defineProps({
  // L'actiu amb el preu en directe: id, ticker, name, price, price_at i market_open
  asset: { type: Object, required: true },
})

const range = ref(DEFAULT_PRICE_RANGE)
const points = ref([])
const reference = ref(null)
const loading = ref(false)
const error = ref('')
const panelId = useId()

// Si es canvia de rang abans que arribi la resposta, la vella no s'aplica
let lastRequest = 0

async function load() {
  const request = ++lastRequest
  points.value = []
  reference.value = null
  error.value = ''
  loading.value = true
  try {
    const data = await apiGet(assetPricesPath(props.asset.ticker, range.value))
    if (request !== lastRequest) return
    points.value = toChartPoints(data?.points)
    reference.value = data?.reference_price ?? null
  } catch {
    if (request === lastRequest) error.value = PRICES_LOAD_ERROR
  } finally {
    if (request === lastRequest) loading.value = false
  }
}

watch([() => props.asset.ticker, range], load, { immediate: true })

// Preu en directe: només quan la sèrie ja és a punt (appendLivePoint decideix si hi entra)
watch(
  () => props.asset.price_at,
  () => {
    if (!loading.value && !error.value) points.value = appendLivePoint(points.value, props.asset, range.value)
  },
)

const change = computed(() => periodChange(points.value, reference.value))
const trend = computed(() => change.value?.trend ?? 'flat')
const rangeName = computed(() => PRICE_RANGE_NAMES[range.value])
const chartLabel = computed(() => {
  const summary = change.value ? `, variació ${formatPeriodChange(change.value)}` : ''
  return `Preu de ${props.asset.name} · ${rangeName.value}${summary}`
})
const formatTitle = (at) => formatPointDate(at, range.value)
</script>

<template>
  <UiCard
    padding="md"
    class="price"
    data-test="asset-price-chart"
  >
    <div class="price__head">
      <div class="price__controls">
        <p class="eyebrow">
          Preu
        </p>
        <UiTabs
          v-model="range"
          :options="PRICE_RANGE_TABS"
          label="Rang del gràfic"
          :controls="panelId"
          data-test="price-range-tabs"
        />
      </div>
      <p
        v-if="change"
        class="price__change tabular"
        :class="`price__change--${change.trend}`"
        data-test="price-period-change"
      >
        {{ formatPeriodChange(change) }}
      </p>
    </div>

    <div
      :id="panelId"
      role="tabpanel"
      :aria-label="`Gràfic de ${rangeName}`"
      class="price__panel"
    >
      <UiAlert
        v-if="error"
        variant="error"
        data-test="price-chart-error"
      >
        {{ error }}
      </UiAlert>
      <p
        v-else-if="loading"
        class="price__muted"
      >
        Carregant el gràfic…
      </p>
      <p
        v-else-if="!points.length"
        class="price__muted"
        data-test="price-chart-empty"
      >
        {{ NO_PRICES }}
      </p>
      <PriceChart
        v-else
        :points="points"
        :reference-price="reference"
        :trend="trend"
        :label="chartLabel"
        :format-title="formatTitle"
        :format-value="formatPrice"
      />
    </div>
  </UiCard>
</template>

<style scoped>
.price {
  display: grid;
  min-width: 0;
  gap: var(--tub-space-4);
}
/* Eyebrow i rangs a l'esquerra, variació del període a la dreta */
.price__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--tub-space-3) var(--tub-space-5);
}
.price__controls {
  display: grid;
  gap: var(--tub-space-2);
}
.price__controls .eyebrow {
  color: var(--tub-text-muted);
}
.price__change {
  font-size: var(--tub-text-md);
  font-weight: 700;
}
.price__change--up {
  color: var(--tub-green-dark);
}
.price__change--down {
  color: var(--tub-danger-text);
}
.price__change--flat {
  color: var(--tub-text-muted);
}
/* Mateixa alçada que el gràfic, perquè la targeta no salti en canviar de rang */
.price__panel {
  display: grid;
  min-width: 0;
  min-height: 18rem;
}
.price__muted {
  align-self: center;
  justify-self: center;
  color: var(--tub-text-muted);
  font-size: var(--tub-text-sm);
}

@media (max-width: 900px) {
  .price__panel {
    min-height: 13rem;
  }
}
</style>
