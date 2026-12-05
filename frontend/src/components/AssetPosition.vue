<script setup>
import { computed } from 'vue'
import { UiCard } from './ui'
import { formatCurrency } from '../utils/currency'
import { formatUnits } from '../utils/orders'
import {
  formatGainLoss,
  formatGainLossPct,
  gainLoss,
  gainLossPct,
  gainLossTrend,
  marketValue,
} from '../utils/portfolio'

// "La teva posició" a la fitxa d'un actiu (US10.1): unitats, preu mitjà, valor de mercat i guany o pèrdua, amb els
// mateixos càlculs i formats que la Cartera (US8.2). Rep la posició de GET /account/positions amb el preu en directe
const props = defineProps({
  position: { type: Object, required: true },
})

const amount = computed(() => gainLoss(props.position))
const trend = computed(() => gainLossTrend(amount.value))
const rows = computed(() => [
  { key: 'units', label: 'Unitats', value: formatUnits(props.position.units) },
  { key: 'avg-price', label: 'Preu mitjà', value: formatCurrency(Number(props.position.avg_price)) },
  { key: 'value', label: 'Valor de mercat', value: formatCurrency(marketValue(props.position)) },
  {
    key: 'result',
    label: 'Guany o pèrdua',
    value: `${formatGainLoss(amount.value)} · ${formatGainLossPct(gainLossPct(props.position), amount.value)}`,
  },
])
</script>

<template>
  <UiCard
    padding="md"
    class="position"
    data-test="asset-position"
  >
    <h2 class="eyebrow">
      La teva posició
    </h2>
    <dl class="position__data">
      <div
        v-for="row in rows"
        :key="row.key"
        class="position__row"
        :data-test="`position-${row.key}`"
      >
        <dt class="position__label">
          {{ row.label }}
        </dt>
        <dd
          class="position__value tabular"
          :class="row.key === 'result' && `position__value--${trend}`"
        >
          {{ row.value }}
        </dd>
      </div>
    </dl>
  </UiCard>
</template>

<style scoped>
.position {
  display: grid;
  gap: var(--tub-space-3);
}
.position h2 {
  margin: 0;
}
.position__data {
  display: grid;
  margin: 0;
}
.position__row {
  display: flex;
  justify-content: space-between;
  gap: var(--tub-space-4);
  padding: var(--tub-space-3) 0;
  border-bottom: 1px solid var(--tub-border);
}
.position__row:last-child {
  border-bottom: 0;
}
.position__label {
  color: var(--tub-text-muted);
}
.position__value {
  margin: 0;
  text-align: right;
  color: var(--tub-text);
}
.position__value--up {
  color: var(--tub-green-dark);
}
.position__value--down {
  color: var(--tub-danger-text);
}
</style>
