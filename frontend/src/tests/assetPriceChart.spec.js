import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

import { apiGet } from '../services/api'
import AssetPriceChart from '../components/AssetPriceChart.vue'
import { PRICES_LOAD_ERROR } from '../utils/priceChart'

// El gràfic (Chart.js) té els seus tests: aquí només importa què rep
const PriceChartStub = {
  name: 'PriceChart',
  props: ['points', 'referencePrice', 'trend', 'label', 'formatTitle', 'formatValue'],
  template: '<div data-test="price-chart-stub" />',
}

// L'actiu amb el preu en directe, com el passa la fitxa. 11:37:05 UTC són les 12:37:05 a Madrid
const APPLE = {
  id: 7, name: 'Apple Inc.', ticker: 'AAPL', price: '212.00', price_at: '2026-12-04T11:37:05+00:00', market_open: true,
}

// GET /assets/AAPL/prices?range=… (#206)
const SERIES = {
  '1D': {
    range: '1D', market_open: true, reference_price: '200.00',
    points: [
      { at: '2026-12-04T11:36:00+00:00', price: '210.00' },
      { at: '2026-12-04T11:37:00+00:00', price: '212.00' },
    ],
  },
  '1S': {
    range: '1S', market_open: true, reference_price: '220.00',
    points: [
      { at: '2026-11-27T11:30:00+00:00', price: '220.00' },
      { at: '2026-12-04T11:30:00+00:00', price: '209.00' },
    ],
  },
}

const plain = (text) => text.replace(/\s/g, ' ')

function mockPrices(series = SERIES) {
  apiGet.mockImplementation(async (path) => {
    const range = new URL(path, 'http://x').searchParams.get('range')
    if (series instanceof Error) throw series
    return series[range]
  })
}

async function mountChart(asset = APPLE) {
  const wrapper = mount(AssetPriceChart, {
    props: { asset },
    global: { stubs: { PriceChart: PriceChartStub } },
  })
  await flushPromises()
  return wrapper
}

const chart = (wrapper) => wrapper.getComponent(PriceChartStub)

describe('AssetPriceChart', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('per defecte demana 1D i dibuixa els punts amb el preu de referència', async () => {
    mockPrices()
    const wrapper = await mountChart()

    expect(apiGet).toHaveBeenCalledWith('/assets/AAPL/prices?range=1D')
    expect(wrapper.text()).toContain('Preu')
    const tabs = wrapper.findAll('[role="tab"]')
    expect(tabs.map((tab) => tab.text())).toEqual(['1D', '1S', '1M', '1A'])
    expect(tabs[0].attributes('aria-selected')).toBe('true')
    expect(chart(wrapper).props('points')).toEqual([
      { at: '2026-12-04T11:36:00+00:00', price: 210 },
      { at: '2026-12-04T11:37:00+00:00', price: 212 },
    ])
    expect(chart(wrapper).props('referencePrice')).toBe('200.00')
    expect(chart(wrapper).props('formatTitle')('2026-12-04T11:37:00+00:00')).toBe('04/12/2026 · 12:37')
  })

  it('mostra la variació del període al costat dels rangs, en verd si puja', async () => {
    mockPrices()
    const wrapper = await mountChart()

    // 212,00 − 200,00 = +12,00 € (+6,00 %)
    const change = wrapper.get('[data-test="price-period-change"]')
    expect(plain(change.text())).toBe('+12,00 € (+6,00 %)')
    expect(change.classes()).toContain('price__change--up')
    expect(chart(wrapper).props('trend')).toBe('up')
    expect(plain(chart(wrapper).props('label'))).toBe('Preu de Apple Inc. · 1 dia, variació +12,00 € (+6,00 %)')
  })

  it('en canviar de rang demana el nou i recalcula la variació', async () => {
    mockPrices()
    const wrapper = await mountChart()

    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    await flushPromises()

    expect(apiGet).toHaveBeenLastCalledWith('/assets/AAPL/prices?range=1S')
    // 209,00 − 220,00 = −11,00 € (−5,00 %)
    const change = wrapper.get('[data-test="price-period-change"]')
    expect(plain(change.text())).toBe('−11,00 € (−5,00 %)')
    expect(change.classes()).toContain('price__change--down')
    expect(chart(wrapper).props('trend')).toBe('down')
    expect(chart(wrapper).props('formatTitle')('2026-12-04T11:30:00+00:00')).toBe('04/12/2026 · 12:30')
  })

  it('a 1D amb el mercat obert, cada preu nou en directe entra al gràfic i a la variació', async () => {
    mockPrices()
    const wrapper = await mountChart()

    // Un minut nou: afegeix un punt
    await wrapper.setProps({ asset: { ...APPLE, price: '215.00', price_at: '2026-12-04T11:38:02+00:00' } })

    const points = chart(wrapper).props('points')
    expect(points).toHaveLength(3)
    expect(points.at(-1)).toEqual({ at: '2026-12-04T11:38:02+00:00', price: 215 })
    expect(plain(wrapper.get('[data-test="price-period-change"]').text())).toBe('+15,00 € (+7,50 %)')
  })

  it('amb el mercat tancat el gràfic no es mou', async () => {
    mockPrices()
    const wrapper = await mountChart({ ...APPLE, market_open: false })

    await wrapper.setProps({
      asset: { ...APPLE, market_open: false, price: '215.00', price_at: '2026-12-04T11:38:02+00:00' },
    })

    expect(chart(wrapper).props('points')).toHaveLength(2)
  })

  it('als altres rangs el preu en directe no hi entra', async () => {
    mockPrices()
    const wrapper = await mountChart()
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    await flushPromises()

    await wrapper.setProps({ asset: { ...APPLE, price: '215.00', price_at: '2026-12-04T11:38:02+00:00' } })

    expect(chart(wrapper).props('points')).toHaveLength(2)
  })

  it('si l\'històric no es pot carregar mostra l\'error i cap gràfic', async () => {
    mockPrices(new Error('xarxa'))
    const wrapper = await mountChart()

    expect(wrapper.get('[data-test="price-chart-error"]').text()).toBe(PRICES_LOAD_ERROR)
    expect(wrapper.findComponent(PriceChartStub).exists()).toBe(false)
    expect(wrapper.find('[data-test="price-period-change"]').exists()).toBe(false)
  })

  it('sense punts avisa que no hi ha preus', async () => {
    mockPrices({ '1D': { range: '1D', market_open: false, reference_price: null, points: [] } })
    const wrapper = await mountChart()

    expect(wrapper.get('[data-test="price-chart-empty"]').text()).toBe('No hi ha preus per a aquest període.')
    expect(wrapper.find('[data-test="price-period-change"]').exists()).toBe(false)
  })
})
