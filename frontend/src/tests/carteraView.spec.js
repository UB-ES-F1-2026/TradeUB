import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

// Preus en directe simulats: cada test hi posa el preu que vol, com si arribés del composable
const live = vi.hoisted(() => ({ quotes: null, ids: null }))
vi.mock('../composables/useLivePrices', async () => {
  const { shallowRef } = await import('vue')
  live.quotes = shallowRef({})
  return {
    useLivePrices: (ids) => {
      live.ids = ids
      return { quotes: live.quotes }
    },
  }
})

// jsdom no dibuixa en un canvas: el gràfic circular (US8.7) té els seus tests i aquí només importa la llegenda
vi.mock('chart.js', () => {
  class Chart {
    static register() {}
    constructor(canvas, config) {
      this.data = config.data
    }
    update() {}
    destroy() {}
  }
  return {
    Chart, ArcElement: {}, DoughnutController: {}, Tooltip: {}, // distribució (US8.7)
    CategoryScale: {}, Filler: {}, LinearScale: {}, LineController: {}, LineElement: {}, PointElement: {}, // evolució (US8.6)
  }
})

import { ApiError, apiGet } from '../services/api'
import { PORTFOLIO_LOAD_ERROR } from '../stores/portfolio'
import CarteraView from '../views/CarteraView.vue'

const VERIFIED = { verificacio: { estat: 'verificat', termes_acceptats: true } }
const PENDING = { verificacio: { estat: 'pendent', termes_acceptats: false } }

const apple = {
  asset_id: 7, units: 3, avg_price: '150.000000', name: 'Apple Inc.', ticker: 'AAPL', type: 'accio', price: '140.00',
}
const world = {
  asset_id: 12, units: 10, avg_price: '90.000000', name: 'iShares Core MSCI World', ticker: 'IWDA', type: 'etf',
  price: '95.10',
}

const NO_SALES = { realized_pnl: '0.00', sales: 0 }

// /users/me dona l'estat de verificació; /account/positions, les posicions, i /account/realized-pnl, el resultat de
// les vendes (US8.8). Un Error es llança en lloc de retornar-lo. L'historial (US8.6) són els punts del gràfic
function mockApi(user, positions, realized = NO_SALES, history = []) {
  apiGet.mockImplementation(async (path) => {
    if (path === '/users/me') return user
    if (path.startsWith('/account/portfolio-history')) return { points: history }
    const response = path === '/account/realized-pnl' ? realized : positions
    if (response instanceof Error) throw response
    return response
  })
}

const positionCalls = () => apiGet.mock.calls.filter(([path]) => path === '/account/positions')

async function mountCartera() {
  const blank = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/cartera', component: CarteraView },
      { path: '/actius', component: blank },
      { path: '/actius/:ticker', name: 'actiu', component: blank },
      { path: '/onboarding', name: 'onboarding', component: blank },
    ],
  })
  router.push('/cartera')
  await router.isReady()
  const wrapper = mount(CarteraView, { global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

const plain = (text) => text.replace(/\s/g, ' ')

describe('CarteraView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    live.quotes.value = {}
  })

  it('mostra les posicions ordenades per valor de mercat, amb el guany o la pèrdua', async () => {
    mockApi(VERIFIED, [apple, world])
    const { wrapper } = await mountCartera()

    expect(wrapper.get('[data-test="simulated-prices"]').text()).toBe('Preus simulats')
    const rows = wrapper.findAll('[data-test="position-row"]')
    expect(rows).toHaveLength(2)

    // IWDA: 951,00 € > AAPL: 420,00 €
    expect(rows[0].text()).toContain('iShares Core MSCI World')
    expect(rows[0].text()).toContain('IWDA · ETF')
    expect(plain(rows[0].get('[data-test="position-value"]').text())).toBe('951,00 €')
    const gain = rows[0].get('[data-test="position-result"]')
    expect(plain(gain.text())).toContain('+51,00 €')
    expect(plain(gain.text())).toContain('+5,67 %')
    expect(gain.classes()).toContain('positions__result--up')

    expect(rows[1].text()).toContain('AAPL · Acció')
    expect(rows[1].get('[data-test="position-units"]').text()).toContain('3')
    expect(plain(rows[1].get('[data-test="position-avg-price"]').text())).toContain('150,00 €')
    expect(plain(rows[1].get('[data-test="position-price"]').text())).toContain('140,00 €')
    const loss = rows[1].get('[data-test="position-result"]')
    expect(plain(loss.text())).toContain('−30,00 €')
    expect(plain(loss.text())).toContain('−6,67 %')
    expect(loss.classes()).toContain('positions__result--down')
  })

  it('mostra les unitats amb decimals sense zeros de més i amb coma (US14.1)', async () => {
    mockApi(VERIFIED, [{ ...apple, units: '0.01250000' }])
    const { wrapper } = await mountCartera()

    expect(plain(wrapper.get('[data-test="position-units"]').text())).toBe('Unitats 0,0125')
  })

  it('mostra el resum amb el valor total, l\'import invertit i el guany o la pèrdua', async () => {
    mockApi(VERIFIED, [apple, world])
    const { wrapper } = await mountCartera()

    // Valor 420,00 + 951,00; invertit 450,00 + 900,00; guany −30,00 + 51,00 = +21,00 (1,56 %)
    expect(plain(wrapper.get('[data-test="summary-value"]').text())).toBe('1.371,00 €')
    expect(plain(wrapper.get('[data-test="summary-invested"]').text())).toBe('1.350,00 €')
    const result = wrapper.get('[data-test="summary-result"]')
    expect(plain(result.text())).toBe('+21,00 € +1,56 %')
    expect(result.classes()).toContain('summary__result--up')
  })

  it('un preu nou en directe actualitza la fila i el resum sense canviar l\'ordre', async () => {
    mockApi(VERIFIED, [apple, world])
    const { wrapper } = await mountCartera()
    expect(live.ids()).toEqual([7, 12])

    // AAPL passa de 140,00 € a 400,00 €: val 1200,00 €, més que IWDA, però segueix a la segona fila
    live.quotes.value = { 7: { price: '400.00', market_open: true } }
    await flushPromises()

    const rows = wrapper.findAll('[data-test="position-row"]')
    expect(rows[0].text()).toContain('IWDA')
    expect(plain(rows[1].get('[data-test="position-price"]').text())).toContain('400,00 €')
    expect(plain(rows[1].get('[data-test="position-value"]').text())).toBe('1.200,00 €')
    expect(plain(rows[1].get('[data-test="position-result"]').text())).toContain('+750,00 €')

    // Valor 1200,00 + 951,00; guany 750,00 + 51,00 = +801,00 (59,33 % de 1350,00)
    expect(plain(wrapper.get('[data-test="summary-value"]').text())).toBe('2.151,00 €')
    expect(plain(wrapper.get('[data-test="summary-invested"]').text())).toBe('1.350,00 €')
    expect(plain(wrapper.get('[data-test="summary-result"]').text())).toBe('+801,00 € +59,33 %')
  })

  describe('evolució de la cartera (US8.6)', () => {
    const HISTORY = [
      { at: '2026-12-14T11:36:00+00:00', value: '1360.00' },
      { at: '2026-12-14T11:37:00+00:00', value: '1371.00' },
    ]

    it('va entre el resum i la taula de posicions, i segueix el valor total en directe', async () => {
      mockApi(VERIFIED, [apple, world], NO_SALES, HISTORY)
      const { wrapper } = await mountCartera()

      const html = wrapper.html()
      const order = ['data-test="allocation-chart"', 'data-test="portfolio-history"', 'data-test="positions-sort"']
        .map((mark) => html.indexOf(mark))
      expect(order).not.toContain(-1)
      expect(order).toEqual([...order].sort((a, b) => a - b))

      // AAPL a 400,00 €: el valor total passa a 2.151,00 €
      live.quotes.value = { 7: { price: '400.00', price_at: '2026-12-14T11:38:05+00:00', market_open: true } }
      await flushPromises()
      expect(plain(wrapper.get('[data-test="summary-value"]').text())).toBe('2.151,00 €')
      expect(wrapper.getComponent({ name: 'PriceChart' }).props('points').map((point) => point.price))
        .toEqual([1360, 1371, 2151])
    })

    it('sense historial o sense posicions no surt', async () => {
      mockApi(VERIFIED, [apple])
      const withPosition = await mountCartera()
      expect(withPosition.wrapper.find('[data-test="portfolio-history"]').exists()).toBe(false)

      mockApi(VERIFIED, [], NO_SALES, HISTORY)
      setActivePinia(createPinia())
      const empty = await mountCartera()
      expect(empty.wrapper.find('[data-test="portfolio-history"]').exists()).toBe(false)
    })
  })

  describe('selector «Ordena per» (US8.3)', () => {
    // Valor: 420,00, 951,00 i 500,00 €. Guany: −30,00, +51,00 i +100,00 €
    const bitcoin = {
      asset_id: 20, units: '0.01', avg_price: '40000.000000', name: 'Bitcoin', ticker: 'BTC', type: 'cripto',
      price: '50000.00',
    }
    const sortSelect = (wrapper) => wrapper.get('[data-test="positions-sort"]')
    const order = (wrapper) =>
      wrapper.findAll('[data-test="position-link"]').map((link) => link.attributes('href').split('/').pop())

    it('per defecte ordena per valor de mercat, de més a menys', async () => {
      mockApi(VERIFIED, [apple, world, bitcoin])
      const { wrapper } = await mountCartera()

      const select = sortSelect(wrapper)
      expect(wrapper.get(`label[for="${select.attributes('id')}"]`).text()).toBe('Ordena per')
      expect(select.element.value).toBe('value-desc')
      expect(order(wrapper)).toEqual(['IWDA', 'BTC', 'AAPL'])
    })

    it.each([
      ['value-asc', ['AAPL', 'BTC', 'IWDA']],
      ['result-desc', ['BTC', 'IWDA', 'AAPL']],
      ['result-asc', ['AAPL', 'IWDA', 'BTC']],
      ['name-asc', ['AAPL', 'BTC', 'IWDA']],
      ['name-desc', ['IWDA', 'BTC', 'AAPL']],
    ])('en triar %s reordena les files', async (value, expected) => {
      mockApi(VERIFIED, [apple, world, bitcoin])
      const { wrapper } = await mountCartera()
      await sortSelect(wrapper).setValue(value)

      expect(order(wrapper)).toEqual(expected)
    })

    it('un preu nou no mou les files; en canviar el selector s\'ordena amb els preus que es veuen', async () => {
      mockApi(VERIFIED, [apple, world, bitcoin])
      const { wrapper } = await mountCartera()
      await sortSelect(wrapper).setValue('result-desc')

      // AAPL a 400,00 €: el guany passa a +750,00 €, el més gran, però segueix a l'última fila
      live.quotes.value = { 7: { price: '400.00', market_open: true } }
      await flushPromises()
      expect(order(wrapper)).toEqual(['BTC', 'IWDA', 'AAPL'])

      // AAPL val 1.200,00 €, més que IWDA (951,00 €)
      await sortSelect(wrapper).setValue('value-desc')
      expect(order(wrapper)).toEqual(['AAPL', 'IWDA', 'BTC'])
    })

    it('no es recorda en tornar a entrar', async () => {
      mockApi(VERIFIED, [apple, world, bitcoin])
      const first = await mountCartera()
      await sortSelect(first.wrapper).setValue('name-asc')
      first.wrapper.unmount()

      const { wrapper } = await mountCartera()
      expect(sortSelect(wrapper).element.value).toBe('value-desc')
      expect(order(wrapper)).toEqual(['IWDA', 'BTC', 'AAPL'])
    })
  })

  // US10.1: tota la fila obre la fitxa de l'actiu, i el nom n'és l'enllaç
  it('en prémer una posició obre la fitxa de l\'actiu', async () => {
    mockApi(VERIFIED, [apple, world])
    const { wrapper, router } = await mountCartera()

    expect(wrapper.findAll('[data-test="position-link"]').map((link) => link.attributes('href')))
      .toEqual(['/actius/IWDA', '/actius/AAPL'])
    await wrapper.findAll('[data-test="position-row"]')[1].trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/actius/AAPL')
  })

  describe('distribució per tipus (US8.7)', () => {
    const legend = (wrapper) =>
      wrapper.findAll('[data-test="allocation-item"]').map((item) => plain(item.findAll('span').map((span) => span.text()).filter(Boolean).join(' ')))

    it('al costat del resum mostra el pes de cada tipus amb el percentatge i el valor', async () => {
      mockApi(VERIFIED, [apple, world])
      const { wrapper } = await mountCartera()

      // Accions 420,00 € i ETF 951,00 € de 1.371,00 €: 30,6 % i 69,4 %, sense cripto
      expect(legend(wrapper)).toEqual(['Accions 30,6 % 420,00 €', 'ETF 69,4 % 951,00 €'])
    })

    it('segueix el preu en directe', async () => {
      mockApi(VERIFIED, [apple, world])
      const { wrapper } = await mountCartera()

      // AAPL a 400,00 €: Accions 1.200,00 € i ETF 951,00 € de 2.151,00 €
      live.quotes.value = { 7: { price: '400.00', market_open: true } }
      await flushPromises()

      expect(legend(wrapper)).toEqual(['Accions 55,8 % 1.200,00 €', 'ETF 44,2 % 951,00 €'])
    })
  })

  it('sense posicions convida a explorar actius i no mostra el resum', async () => {
    mockApi(VERIFIED, [])
    const { wrapper, router } = await mountCartera()

    expect(wrapper.find('[data-test="portfolio-summary"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="allocation-chart"]').exists()).toBe(false)

    expect(wrapper.find('[data-test="positions-sort"]').exists()).toBe(false)
    const empty = wrapper.get('[data-test="positions-empty"]')
    expect(empty.text()).toContain('Encara no tens cap inversió.')
    await empty.get('button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/actius')
  })

  it('si falla la càrrega mostra l\'error i cap fila', async () => {
    mockApi(VERIFIED, new ApiError(500, 'Error intern'))
    const { wrapper } = await mountCartera()

    expect(wrapper.get('[data-test="positions-error"]').text()).toBe(PORTFOLIO_LOAD_ERROR)
    expect(wrapper.findAll('[data-test="position-row"]')).toHaveLength(0)
  })

  describe('guany o pèrdua realitzat (US8.8)', () => {
    const realizedOf = (wrapper) => wrapper.get('[data-test="summary-realized"]')

    it('mostra el guany de les vendes al resum, separat del no realitzat', async () => {
      mockApi(VERIFIED, [apple, world], { realized_pnl: '6.93', sales: 2 })
      const { wrapper } = await mountCartera()

      expect(plain(realizedOf(wrapper).text())).toBe('+6,93 €')
      expect(realizedOf(wrapper).classes()).toContain('summary__result--up')
      expect(plain(wrapper.get('[data-test="summary-result"]').text())).toBe('+21,00 € +1,56 %')
    })

    it('una pèrdua surt amb el signe menys i en vermell', async () => {
      mockApi(VERIFIED, [apple], { realized_pnl: '-12.50', sales: 1 })
      const { wrapper } = await mountCartera()

      expect(plain(realizedOf(wrapper).text())).toBe('−12,50 €')
      expect(realizedOf(wrapper).classes()).toContain('summary__result--down')
    })

    it('un resultat de 0,00 € no porta signe ni color', async () => {
      mockApi(VERIFIED, [apple], { realized_pnl: '0.00', sales: 1 })
      const { wrapper } = await mountCartera()

      expect(plain(realizedOf(wrapper).text())).toBe('0,00 €')
      expect(realizedOf(wrapper).classes()).toContain('summary__result--flat')
    })

    it('es veu encara que no quedin posicions, al costat de l\'avís', async () => {
      mockApi(VERIFIED, [], { realized_pnl: '6.93', sales: 2 })
      const { wrapper } = await mountCartera()

      expect(plain(realizedOf(wrapper).text())).toBe('+6,93 €')
      expect(wrapper.get('[data-test="positions-empty"]').text()).toContain('Encara no tens cap inversió.')
    })

    it('sense cap venda no es mostra', async () => {
      mockApi(VERIFIED, [apple])
      const { wrapper } = await mountCartera()

      expect(wrapper.find('[data-test="portfolio-summary"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="summary-realized"]').exists()).toBe(false)
    })

    it('si falla la càrrega del resultat les posicions es continuen veient', async () => {
      mockApi(VERIFIED, [apple, world], new ApiError(500, 'Error intern'))
      const { wrapper } = await mountCartera()

      expect(wrapper.findAll('[data-test="position-row"]')).toHaveLength(2)
      expect(wrapper.find('[data-test="positions-error"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="summary-realized"]').exists()).toBe(false)
    })
  })

  it('sense verificar mostra l\'avís i no demana les posicions', async () => {
    mockApi(PENDING, [apple])
    const { wrapper } = await mountCartera()

    expect(wrapper.find('[data-test="verification-required"]').exists()).toBe(true)
    expect(positionCalls()).toHaveLength(0)
  })
})
