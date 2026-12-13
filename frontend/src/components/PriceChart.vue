<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { CategoryScale, Chart, Filler, LinearScale, LineController, LineElement, PointElement, Tooltip } from 'chart.js'
import { formatPrice } from '../utils/assets'

// Gràfic de línia d'un preu (US10.2), reutilitzable: la fitxa d'un actiu el fa servir per al preu i la Cartera el
// farà servir per a l'evolució (US8.6). No demana dades: rep els punts, el preu de referència i els formats del
// tooltip. Fa servir Chart.js amb només els mòduls d'una línia, sense adaptador de dates (l'eix X és la llista de
// punts) i sense animació ni punts visibles, perquè els preus en directe hi arriben cada segon
Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Filler)

const props = defineProps({
  // [{ at, price }] del més antic al més nou, amb el preu com a número
  points: { type: Array, required: true },
  // Línia discontínua de referència (el tancament anterior a 1D). Sense, no es dibuixa
  referencePrice: { type: [Number, String], default: null },
  // Color de la línia: 'up' (verd), 'down' (vermell) o 'flat' (neutre)
  trend: { type: String, default: 'flat' },
  // Nom accessible del gràfic (el canvas no té text)
  label: { type: String, required: true },
  // Títol i valor del tooltip de cada punt
  formatTitle: { type: Function, default: (at) => new Date(at).toLocaleString('ca-ES') },
  formatValue: { type: Function, default: formatPrice },
})

const canvas = ref(null)
let chart = null

// Els colors surten dels tokens: el canvas no pot fer servir variables CSS directament
const LINE_TOKENS = { up: '--tub-green', down: '--tub-danger', flat: '--tub-text-muted' }
const FILL_TOKENS = { up: '--tub-green-soft', down: '--tub-danger-bg', flat: '--tub-surface-hover' }

function tokens() {
  const style = getComputedStyle(document.documentElement)
  const token = (name) => style.getPropertyValue(name).trim()
  return {
    line: token(LINE_TOKENS[props.trend] ?? LINE_TOKENS.flat),
    fill: token(FILL_TOKENS[props.trend] ?? FILL_TOKENS.flat),
    reference: token('--tub-border-strong'),
    grid: token('--tub-border'),
    muted: token('--tub-text-muted'),
    text: token('--tub-text'),
    surface: token('--tub-surface'),
    font: token('--tub-font'),
  }
}

const hasReference = () => props.referencePrice !== null && props.referencePrice !== ''

function datasets(colors) {
  const reference = Number(props.referencePrice)
  return [
    {
      data: props.points.map((point) => point.price),
      borderColor: colors.line,
      backgroundColor: colors.fill,
      borderWidth: 2,
      fill: 'start',
      // Amb un sol punt no hi ha línia: es dibuixa el punt (US8.6, el primer dia de la cartera)
      pointRadius: props.points.length === 1 ? 4 : 0,
      pointHoverRadius: 4,
      pointHoverBackgroundColor: colors.line,
      tension: 0,
    },
    {
      data: hasReference() ? props.points.map(() => reference) : [],
      borderColor: colors.reference,
      borderWidth: 1,
      borderDash: [4, 4],
      pointRadius: 0,
      pointHoverRadius: 0,
      fill: false,
    },
  ]
}

function options(colors) {
  const font = { family: colors.font }
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    // El tooltip segueix el cursor o el dit sense haver d'encertar la línia
    interaction: { mode: 'index', intersect: false },
    scales: {
      x: { display: false },
      y: {
        position: 'right',
        border: { display: false },
        grid: { color: colors.grid },
        ticks: { color: colors.muted, font, maxTicksLimit: 5, callback: (value) => props.formatValue(value) },
      },
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        // Només el preu: la referència no té tooltip
        filter: (item) => item.datasetIndex === 0,
        displayColors: false,
        backgroundColor: colors.surface,
        borderColor: colors.grid,
        borderWidth: 1,
        titleColor: colors.muted,
        bodyColor: colors.text,
        titleFont: font,
        bodyFont: { ...font, weight: 'bold' },
        callbacks: {
          title: (items) => (items.length ? props.formatTitle(props.points[items[0].dataIndex]?.at) : ''),
          label: (item) => props.formatValue(item.parsed.y),
        },
      },
    },
  }
}

function draw() {
  const colors = tokens()
  chart = new Chart(canvas.value, {
    type: 'line',
    data: { labels: props.points.map((point) => point.at), datasets: datasets(colors) },
    options: options(colors),
  })
}

onMounted(() => {
  draw()
  // Chart.js guarda l'amplada de les etiquetes de l'eix. Si la font encara s'està carregant, les mesura amb una altra i
  // queden tallades: quan ja hi és, es torna a crear. jsdom (tests) no té document.fonts
  if (document.fonts?.status !== 'loading') return
  document.fonts.ready.then(() => {
    if (!chart) return
    chart.destroy()
    draw()
  })
})

// Amb un preu nou o un altre rang es canvien les dades i es redibuixa sense animació ('none'), sense crear el gràfic
watch(
  () => [props.points, props.referencePrice, props.trend],
  () => {
    if (!chart) return
    const colors = tokens()
    chart.data.labels = props.points.map((point) => point.at)
    chart.data.datasets = datasets(colors)
    chart.update('none')
  },
)

onBeforeUnmount(() => {
  chart?.destroy()
  chart = null
})
</script>

<template>
  <div
    class="price-chart"
    data-test="price-chart"
  >
    <canvas
      ref="canvas"
      role="img"
      :aria-label="label"
    />
  </div>
</template>

<style scoped>
/* Alçada fixa: Chart.js omple el contenidor i no ha de créixer amb el contingut. min-width: 0 perquè, dins d'un grid,
   el canvas (amb l'amplada en píxels) no impedeixi que el gràfic s'encongeixi en obrir la targeta o estrènyer la finestra */
.price-chart {
  position: relative;
  min-width: 0;
  height: 18rem;
}

@media (max-width: 900px) {
  .price-chart {
    height: 13rem;
  }
}
</style>
