import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

// jsdom no dibuixa en un canvas: es substitueix Chart per un doble que guarda la configuració i les crides
const charts = vi.hoisted(() => [])
vi.mock('chart.js', () => {
  class Chart {
    static register = vi.fn()
    constructor(canvas, config) {
      this.canvas = canvas
      this.data = config.data
      this.options = config.options
      this.update = vi.fn()
      this.destroy = vi.fn()
      charts.push(this)
    }
  }
  const module = () => ({})
  return {
    Chart,
    CategoryScale: module(),
    Filler: module(),
    LinearScale: module(),
    LineController: module(),
    LineElement: module(),
    PointElement: module(),
    Tooltip: module(),
  }
})

import PriceChart from '../components/PriceChart.vue'

const POINTS = [
  { at: '2026-12-04T11:36:00+00:00', price: 210 },
  { at: '2026-12-04T11:37:00+00:00', price: 212 },
]

function mountChart(props = {}) {
  return mount(PriceChart, { props: { points: POINTS, label: 'Gràfic del preu', ...props } })
}

describe('PriceChart', () => {
  beforeEach(() => {
    charts.length = 0
    const root = document.documentElement.style
    root.setProperty('--tub-green', 'green-token')
    root.setProperty('--tub-danger', 'danger-token')
    root.setProperty('--tub-border-strong', 'reference-token')
  })

  it('dibuixa la línia dels punts i la referència discontínua, amb colors dels tokens', () => {
    mountChart({ referencePrice: '200.00', trend: 'up' })
    const [chart] = charts
    const [line, reference] = chart.data.datasets

    expect(chart.data.labels).toEqual(POINTS.map((point) => point.at))
    expect(line.data).toEqual([210, 212])
    expect(line.borderColor).toBe('green-token')
    expect(line.pointRadius).toBe(0)
    expect(reference.data).toEqual([200, 200])
    expect(reference.borderColor).toBe('reference-token')
    expect(reference.borderDash).toEqual([4, 4])
    expect(chart.options.animation).toBe(false)
  })

  it('sense referència no dibuixa la línia discontínua', () => {
    mountChart()

    expect(charts[0].data.datasets[1].data).toEqual([])
  })

  describe('amb la font encara carregant-se', () => {
    let fontsReady
    beforeEach(() => {
      const ready = new Promise((resolve) => { fontsReady = resolve })
      Object.defineProperty(document, 'fonts', { value: { status: 'loading', ready }, configurable: true })
    })
    afterEach(() => {
      delete document.fonts
    })

    it('el torna a crear quan la font ja hi és, perquè les etiquetes no quedin tallades', async () => {
      mountChart()
      expect(charts).toHaveLength(1)
      fontsReady()
      await flushPromises()

      expect(charts[0].destroy).toHaveBeenCalledOnce()
      expect(charts).toHaveLength(2)
      expect(charts[1].data.datasets[0].data).toEqual([210, 212])
    })

    it('si el gràfic ja no hi és, no en crea cap més', async () => {
      mountChart().unmount()
      fontsReady()
      await flushPromises()

      expect(charts).toHaveLength(1)
    })
  })

  it('amb un sol punt, que no fa cap línia, dibuixa el punt (US8.6)', () => {
    mountChart({ points: [POINTS[0]] })

    expect(charts[0].data.datasets[0].pointRadius).toBe(4)
  })

  it('el canvas té el nom accessible', () => {
    const wrapper = mountChart({ label: 'Preu de Apple Inc. · 1 dia' })

    expect(wrapper.get('canvas').attributes('role')).toBe('img')
    expect(wrapper.get('canvas').attributes('aria-label')).toBe('Preu de Apple Inc. · 1 dia')
  })

  it('el tooltip mostra la data del punt i el preu, només de la línia del preu', () => {
    mountChart({ formatTitle: (at) => `data ${at}`, formatValue: (price) => `${price} €` })
    const { filter, callbacks } = charts[0].options.plugins.tooltip

    expect(callbacks.title([{ dataIndex: 1 }])).toBe(`data ${POINTS[1].at}`)
    expect(callbacks.label({ parsed: { y: 212 } })).toBe('212 €')
    expect(filter({ datasetIndex: 0 })).toBe(true)
    expect(filter({ datasetIndex: 1 })).toBe(false)
  })

  it('un punt nou actualitza les dades sense animació i canvia el color si el preu baixa', async () => {
    const wrapper = mountChart({ referencePrice: 200, trend: 'up' })
    const [chart] = charts

    await wrapper.setProps({ points: [...POINTS, { at: '2026-12-04T11:38:00+00:00', price: 190 }], trend: 'down' })

    expect(charts).toHaveLength(1)
    expect(chart.update).toHaveBeenCalledWith('none')
    expect(chart.data.datasets[0].data).toEqual([210, 212, 190])
    expect(chart.data.datasets[0].borderColor).toBe('danger-token')
  })

  it('en desmuntar-se destrueix el gràfic', () => {
    const wrapper = mountChart()
    wrapper.unmount()

    expect(charts[0].destroy).toHaveBeenCalled()
  })
})
