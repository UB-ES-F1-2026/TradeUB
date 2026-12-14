import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

import { apiGet } from '../services/api'
import PortfolioHistoryChart from '../components/PortfolioHistoryChart.vue'
import { PORTFOLIO_HISTORY_ERROR, livePortfolioQuote, toHistoryPoints } from '../utils/portfolioHistory'

// El gràfic (Chart.js) té els seus tests: aquí només importa què rep
const PriceChartStub = {
  name: 'PriceChart',
  props: ['points', 'label', 'formatTitle', 'formatValue'],
  template: '<div data-test="price-chart-stub" />',
}

const plain = (text) => text.replace(/\s/g, ' ')

// 11:37 UTC són les 12:37 a Madrid
const AT_36 = '2026-12-14T11:36:00+00:00'
const AT_37 = '2026-12-14T11:37:00+00:00'
const DAY = [{ at: AT_36, value: '1300.00' }, { at: AT_37, value: '1310.50' }]
const WEEK = [{ at: '2026-12-10T10:00:00+00:00', value: '900.00' }, { at: AT_37, value: '1310.50' }]

// Apple (borsa) i Bitcoin. Valor: 3 × 140 + 0,01 × 50.000 = 920 €
const position = (extra) => ({ units: 3, avg_price: '150', price: '140.00', market_open: false, price_at: AT_36, ...extra })
const BITCOIN = position({ units: '0.01', avg_price: '40000', price: '50000.00' })
const CLOSED = [position(), BITCOIN]
const liveAt = (price_at, price = '50000.00') => [position(), { ...BITCOIN, price, price_at, market_open: true }]

function mockHistory(series = { '1D': DAY, '1S': WEEK }) {
  apiGet.mockImplementation(async (path) => {
    if (series instanceof Error) throw series
    return { points: series[new URL(path, 'http://x').searchParams.get('range')] ?? [] }
  })
}

async function mountChart(positions = CLOSED) {
  const wrapper = mount(PortfolioHistoryChart, {
    props: { positions },
    global: { stubs: { PriceChart: PriceChartStub } },
  })
  await flushPromises()
  return wrapper
}

const chart = (wrapper) => wrapper.getComponent(PriceChartStub)
const tab = (wrapper, label) => wrapper.findAll('[role="tab"]').find((t) => t.text() === label)

describe('utils/portfolioHistory (US8.6)', () => {
  it('passa els valors a punts del gràfic i descarta els buits', () => {
    expect(toHistoryPoints([...DAY, { at: AT_37, value: null }])).toEqual([
      { at: AT_36, price: 1300 }, { at: AT_37, price: 1310.5 },
    ])
    expect(toHistoryPoints(undefined)).toEqual([])
  })

  it('el valor en directe és el "Valor total", amb l\'hora de l\'últim preu dels mercats oberts', () => {
    // La posició tancada suma, però la seva hora no compta
    const positions = [position({ price_at: '2026-12-14T12:00:00+00:00' }), { ...BITCOIN, price_at: AT_36, market_open: true },
      { ...BITCOIN, price_at: AT_37, market_open: true }]

    expect(livePortfolioQuote(positions)).toEqual({ price: 1420, price_at: AT_37, market_open: true })
  })

  it('amb tots els mercats tancats o sense cotitzacions no hi ha valor en directe', () => {
    expect(livePortfolioQuote(CLOSED)).toBeNull()
    expect(livePortfolioQuote([{ units: 1, avg_price: '1', price: '1' }])).toBeNull()
  })
})

describe('PortfolioHistoryChart (US8.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('per defecte demana 1D i dibuixa el valor de la cartera (C1)', async () => {
    mockHistory()
    const wrapper = await mountChart()

    expect(apiGet).toHaveBeenCalledExactlyOnceWith('/account/portfolio-history?range=1D')
    expect(wrapper.findAll('[role="tab"]').map((t) => t.text())).toEqual(['1D', '1S', '1M', '1A'])
    expect(tab(wrapper, '1D').attributes('aria-selected')).toBe('true')
    expect(chart(wrapper).props('points')).toEqual([{ at: AT_36, price: 1300 }, { at: AT_37, price: 1310.5 }])
    expect(chart(wrapper).props('label')).toBe('Valor de la cartera · 1 dia')
  })

  it('en canviar de rang demana l\'historial del rang nou (C1)', async () => {
    mockHistory()
    const wrapper = await mountChart()
    await tab(wrapper, '1S').trigger('click')
    await flushPromises()

    expect(apiGet).toHaveBeenLastCalledWith('/account/portfolio-history?range=1S')
    expect(chart(wrapper).props('points').map((p) => p.price)).toEqual([900, 1310.5])
  })

  it('la resposta d\'un rang anterior no trepitja la del rang triat', async () => {
    let answerDay
    apiGet.mockImplementationOnce(() => new Promise((resolve) => { answerDay = resolve }))
      .mockResolvedValueOnce({ points: WEEK })
    const wrapper = await mountChart()
    await tab(wrapper, '1S').trigger('click')
    await flushPromises()
    answerDay({ points: DAY })
    await flushPromises()

    expect(chart(wrapper).props('points')[0].price).toBe(900)
  })

  it('cada punt mostra la data, l\'hora de Madrid i el valor en euros, també a 1A (C3)', async () => {
    mockHistory({ '1D': DAY, '1A': DAY })
    const wrapper = await mountChart()
    await tab(wrapper, '1A').trigger('click')
    await flushPromises()

    const { formatTitle, formatValue } = chart(wrapper).props()
    expect(formatTitle(AT_37)).toBe('14/12/2026 · 12:37')
    expect(plain(formatValue(1310.5))).toBe('1.310,50 €')
  })

  describe('valor en directe (C2)', () => {
    const values = (wrapper) => chart(wrapper).props('points').map((p) => p.price)

    it('amb un mercat obert hi entra el valor total sense tornar a demanar l\'historial', async () => {
      mockHistory()
      const wrapper = await mountChart()

      // El mateix minut que l'últim punt: el substitueix
      await wrapper.setProps({ positions: liveAt('2026-12-14T11:37:30+00:00') })
      expect(values(wrapper)).toEqual([1300, 920])
      // Un minut nou: hi afegeix un punt. 420 + 0,01 × 51.000
      await wrapper.setProps({ positions: liveAt('2026-12-14T11:38:01+00:00', '51000.00') })
      expect(values(wrapper)).toEqual([1300, 920, 930])
      expect(apiGet).toHaveBeenCalledOnce()
    })

    it('amb els mercats tancats o en un altre rang el gràfic no es mou', async () => {
      mockHistory()
      const wrapper = await mountChart()
      await wrapper.setProps({ positions: [position({ price_at: '2026-12-14T11:40:00+00:00' })] })
      expect(values(wrapper)).toEqual([1300, 1310.5])

      await tab(wrapper, '1S').trigger('click')
      await flushPromises()
      await wrapper.setProps({ positions: liveAt('2026-12-14T11:40:00+00:00') })
      expect(values(wrapper)).toEqual([900, 1310.5])
    })
  })

  it('sense cap punt no es mostra, ni quan arriba un preu en directe (C4)', async () => {
    mockHistory({})
    const wrapper = await mountChart()
    expect(wrapper.find('[data-test="portfolio-history"]').exists()).toBe(false)

    await wrapper.setProps({ positions: liveAt(AT_37) })
    expect(wrapper.find('[data-test="portfolio-history"]').exists()).toBe(false)
  })

  it('si falla mostra l\'error i es pot tornar a provar amb un altre rang', async () => {
    mockHistory(new Error('xarxa'))
    const wrapper = await mountChart()
    expect(wrapper.get('[data-test="history-error"]').text()).toBe(PORTFOLIO_HISTORY_ERROR)

    mockHistory()
    await tab(wrapper, '1S').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="history-error"]').exists()).toBe(false)
    expect(chart(wrapper).props('points')).toHaveLength(2)
  })
})
