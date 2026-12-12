import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'

// jsdom no dibuixa en un canvas: es substitueix Chart per un doble que guarda la configuració i les crides
const charts = vi.hoisted(() => [])
vi.mock('chart.js', () => {
  class Chart {
    static register = vi.fn()
    constructor(canvas, config) {
      this.type = config.type
      this.data = config.data
      this.options = config.options
      this.update = vi.fn()
      this.destroy = vi.fn()
      charts.push(this)
    }
  }
  return { Chart, ArcElement: {}, DoughnutController: {}, Tooltip: {} }
})

import AllocationChart from '../components/AllocationChart.vue'

// Intl separa la xifra i el símbol amb un espai no separable: es normalitza per comparar
const plain = (text) => text.replace(/\s+/g, ' ').trim()

// Accions 500 €, ETF 100 € i Cripto 250 €: 58,8 %, 11,8 % i 29,4 %
const POSITIONS = [
  { asset_id: 7, type: 'accio', units: '5', avg_price: '90', price: '100.00' },
  { asset_id: 12, type: 'etf', units: '2', avg_price: '40', price: '50.00' },
  { asset_id: 30, type: 'cripto', units: '0.5', avg_price: '400', price: '500.00' },
]

// Cada fila de la llegenda: tipus, percentatge i valor
const items = (wrapper) =>
  wrapper.findAll('[data-test="allocation-item"]').map((item) => plain(item.findAll('span').map((span) => span.text()).filter(Boolean).join(' ')))

describe('AllocationChart', () => {
  beforeEach(() => {
    charts.length = 0
    const root = document.documentElement.style
    root.setProperty('--tub-chart-1', 'chart-1-token')
    root.setProperty('--tub-chart-2', 'chart-2-token')
    root.setProperty('--tub-chart-3', 'chart-3-token')
  })

  it('la llegenda mostra cada tipus amb el percentatge i el valor en €', () => {
    const wrapper = mount(AllocationChart, { props: { positions: POSITIONS } })

    expect(items(wrapper)).toEqual(['Accions 58,8 % 500,00 €', 'ETF 11,8 % 100,00 €', 'Cripto 29,4 % 250,00 €'])
  })

  it('dibuixa un circular amb el valor de cada tipus i els colors dels tokens', () => {
    mount(AllocationChart, { props: { positions: POSITIONS } })
    const [chart] = charts
    const [dataset] = chart.data.datasets

    expect(chart.type).toBe('doughnut')
    expect(chart.data.labels).toEqual(['Accions', 'ETF', 'Cripto'])
    expect(dataset.data).toEqual([500, 100, 250])
    expect(dataset.backgroundColor).toEqual(['chart-1-token', 'chart-2-token', 'chart-3-token'])
    expect(chart.options.animation).toBe(false)
  })

  it('els tipus sense posicions no hi surten', () => {
    const wrapper = mount(AllocationChart, { props: { positions: [POSITIONS[1]] } })

    expect(items(wrapper)).toEqual(['ETF 100,0 % 100,00 €'])
    expect(charts[0].data.datasets[0].backgroundColor).toEqual(['chart-2-token'])
  })

  it('el tooltip mostra el tipus, el percentatge i el valor', () => {
    mount(AllocationChart, { props: { positions: POSITIONS } })
    const { callbacks } = charts[0].options.plugins.tooltip

    expect(callbacks.title([{ dataIndex: 2 }])).toBe('Cripto')
    expect(plain(callbacks.label({ dataIndex: 2 }))).toBe('29,4 % · 250,00 €')
  })

  it('el canvas descriu la distribució per al lector de pantalla', () => {
    const wrapper = mount(AllocationChart, { props: { positions: POSITIONS } })
    const canvas = wrapper.get('canvas')

    expect(canvas.attributes('role')).toBe('img')
    expect(plain(canvas.attributes('aria-label'))).toBe(
      "Distribució per tipus d'actiu. Accions: 58,8 % · 500,00 €; ETF: 11,8 % · 100,00 €; Cripto: 29,4 % · 250,00 €",
    )
  })

  it('un preu nou recalcula la distribució sense animació ni crear un gràfic nou', async () => {
    const wrapper = mount(AllocationChart, { props: { positions: POSITIONS } })
    const [chart] = charts

    // La cripto passa de 500,00 € a 1.300,00 €: val 650,00 € de 1.250,00 €
    await wrapper.setProps({ positions: [POSITIONS[0], POSITIONS[1], { ...POSITIONS[2], price: '1300.00' }] })

    expect(charts).toHaveLength(1)
    expect(chart.update).toHaveBeenCalledWith('none')
    expect(chart.data.datasets[0].data).toEqual([500, 100, 650])
    expect(items(wrapper)).toEqual(['Accions 40,0 % 500,00 €', 'ETF 8,0 % 100,00 €', 'Cripto 52,0 % 650,00 €'])
  })

  it('en desmuntar-se destrueix el gràfic', () => {
    const wrapper = mount(AllocationChart, { props: { positions: POSITIONS } })
    wrapper.unmount()

    expect(charts[0].destroy).toHaveBeenCalled()
  })
})
