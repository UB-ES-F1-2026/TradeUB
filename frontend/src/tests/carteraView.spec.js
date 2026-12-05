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

// /users/me dona l'estat de verificació; /account/positions, les posicions (o l'error)
function mockApi(user, positions) {
  apiGet.mockImplementation(async (path) => {
    if (path === '/users/me') return user
    if (positions instanceof Error) throw positions
    return positions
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

  it('sense posicions convida a explorar actius i no mostra el resum', async () => {
    mockApi(VERIFIED, [])
    const { wrapper, router } = await mountCartera()

    expect(wrapper.find('[data-test="portfolio-summary"]').exists()).toBe(false)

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

  it('sense verificar mostra l\'avís i no demana les posicions', async () => {
    mockApi(PENDING, [apple])
    const { wrapper } = await mountCartera()

    expect(wrapper.find('[data-test="verification-required"]').exists()).toBe(true)
    expect(positionCalls()).toHaveLength(0)
  })
})
