<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArcElement, Chart, DoughnutController, Tooltip } from 'chart.js'
import { formatCurrency } from '../utils/currency'
import { allocationByType, formatAllocationPct } from '../utils/portfolio'
import { UiCard } from './ui'

// Distribució de la Cartera per tipus d'actiu (US8.7): gràfic circular amb el pes de les Accions, els ETF i les Cripto
// sobre el valor de mercat de les posicions, sense l'efectiu. Rep les posicions amb el preu en directe, així que es
// recalcula amb cada preu nou. Fa servir Chart.js (US10.2) amb només els mòduls del circular i sense animació
Chart.register(DoughnutController, ArcElement, Tooltip)

const props = defineProps({
  positions: { type: Array, required: true },
})

// Color de cada tipus, dels tokens. El verd es reserva per als guanys
const TYPE_TOKENS = { accio: '--tub-chart-1', etf: '--tub-chart-2', cripto: '--tub-chart-3' }

const allocation = computed(() => allocationByType(props.positions))
const describe = (group) => `${group.label}: ${formatAllocationPct(group.pct)} · ${formatCurrency(group.value)}`
const summary = computed(() => `Distribució per tipus d'actiu. ${allocation.value.map(describe).join('; ')}`)

const canvas = ref(null)
let chart = null

function tokens() {
  const style = getComputedStyle(document.documentElement)
  const token = (name) => style.getPropertyValue(name).trim()
  return {
    types: Object.fromEntries(Object.entries(TYPE_TOKENS).map(([type, name]) => [type, token(name)])),
    surface: token('--tub-surface'),
    border: token('--tub-border'),
    muted: token('--tub-text-muted'),
    text: token('--tub-text'),
    font: token('--tub-font'),
  }
}

function data(colors) {
  return {
    labels: allocation.value.map((group) => group.label),
    datasets: [
      {
        data: allocation.value.map((group) => group.value),
        backgroundColor: allocation.value.map((group) => colors.types[group.type]),
        // La vora del color de la targeta separa els sectors
        borderColor: colors.surface,
        borderWidth: 2,
        hoverOffset: 4,
      },
    ],
  }
}

function options(colors) {
  const font = { family: colors.font }
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    cutout: '68%',
    plugins: {
      legend: { display: false },
      tooltip: {
        displayColors: false,
        backgroundColor: colors.surface,
        borderColor: colors.border,
        borderWidth: 1,
        titleColor: colors.muted,
        bodyColor: colors.text,
        titleFont: font,
        bodyFont: { ...font, weight: 'bold' },
        callbacks: {
          title: (items) => (items.length ? allocation.value[items[0].dataIndex]?.label ?? '' : ''),
          label: (item) => {
            const group = allocation.value[item.dataIndex]
            return group ? `${formatAllocationPct(group.pct)} · ${formatCurrency(group.value)}` : ''
          },
        },
      },
    },
  }
}

onMounted(() => {
  const colors = tokens()
  chart = new Chart(canvas.value, { type: 'doughnut', data: data(colors), options: options(colors) })
})

// Amb un preu nou es canvien les dades i es redibuixa sense animació ('none'), sense crear el gràfic
watch(allocation, () => {
  if (!chart) return
  chart.data = data(tokens())
  chart.update('none')
})

onBeforeUnmount(() => {
  chart?.destroy()
  chart = null
})
</script>

<template>
  <UiCard
    padding="md"
    class="allocation"
    data-test="allocation-chart"
  >
    <p class="eyebrow allocation__title">
      Distribució
    </p>
    <div class="allocation__body">
      <div class="allocation__chart">
        <canvas
          ref="canvas"
          role="img"
          :aria-label="summary"
        />
      </div>
      <ul class="allocation__legend">
        <li
          v-for="group in allocation"
          :key="group.type"
          class="allocation__item"
          data-test="allocation-item"
        >
          <span
            class="allocation__swatch"
            :class="`allocation__swatch--${group.type}`"
            aria-hidden="true"
          />
          <span class="allocation__label">{{ group.label }}</span>
          <span
            class="allocation__pct tabular"
            data-test="allocation-pct"
          >{{ formatAllocationPct(group.pct) }}</span>
          <span
            class="allocation__value tabular"
            data-test="allocation-value"
          >{{ formatCurrency(group.value) }}</span>
        </li>
      </ul>
    </div>
  </UiCard>
</template>

<style scoped>
.allocation {
  display: grid;
  align-content: start;
  gap: var(--tub-space-3);
}
.allocation__title {
  color: var(--tub-text-muted);
}
/* Donut a l'esquerra i llegenda a la dreta, també a l'1/3 de la fila del resum */
.allocation__body {
  display: grid;
  grid-template-columns: 7.5rem minmax(0, 1fr);
  align-items: center;
  gap: var(--tub-space-4);
}
.allocation__chart {
  position: relative;
  width: 7.5rem;
  height: 7.5rem;
}
.allocation__legend {
  display: grid;
  gap: var(--tub-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.allocation__item {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas:
    'swatch label pct'
    '. value value';
  align-items: center;
  column-gap: var(--tub-space-2);
  font-size: var(--tub-text-sm);
}
.allocation__swatch {
  grid-area: swatch;
  width: 0.65rem;
  height: 0.65rem;
  border-radius: var(--tub-radius-pill);
}
.allocation__swatch--accio {
  background: var(--tub-chart-1);
}
.allocation__swatch--etf {
  background: var(--tub-chart-2);
}
.allocation__swatch--cripto {
  background: var(--tub-chart-3);
}
.allocation__label {
  grid-area: label;
  color: var(--tub-text);
  font-weight: 600;
}
.allocation__pct {
  grid-area: pct;
  color: var(--tub-text);
  font-weight: 700;
}
.allocation__value {
  grid-area: value;
  color: var(--tub-text-muted);
  font-size: var(--tub-text-xs);
}
</style>
