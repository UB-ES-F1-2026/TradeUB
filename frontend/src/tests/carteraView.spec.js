import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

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

  it('sense posicions convida a explorar actius', async () => {
    mockApi(VERIFIED, [])
    const { wrapper, router } = await mountCartera()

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
