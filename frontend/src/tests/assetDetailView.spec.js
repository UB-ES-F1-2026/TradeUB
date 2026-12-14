import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createWebHistory } from 'vue-router'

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
import { ASSET_LOAD_ERROR } from '../utils/assets'
import AssetDetailView from '../views/AssetDetailView.vue'

// GET /assets/{ticker} (#198). 11:37:05 UTC són les 12:37:05 a Madrid
const APPLE = {
  id: 7, name: 'Apple Inc.', ticker: 'AAPL', isin: 'US0378331005', type: 'accio', price: '212.86',
  price_at: '2026-11-30T11:37:05+00:00', daily_change_pct: 1.07, market_open: true,
}
const BITCOIN = { ...APPLE, id: 30, name: 'Bitcoin', ticker: 'BTC', isin: null, type: 'cripto', daily_change_pct: -2.5 }

// Intl separa la xifra i el símbol (€) amb un espai no separable: es normalitza per comparar
const plain = (text) => text.replace(/\s+/g, ' ').trim()

// /users/me dona l'estat de verificació (per defecte, sense verificar); /account/positions, les posicions
const VERIFIED = { verificacio: { estat: 'verificat', termes_acceptats: true } }
const PENDING = { verificacio: { estat: 'pendent', termes_acceptats: false } }
// 3 AAPL comprades a 200 €: a 212,86 € valen 638,58 € i guanyen 38,58 € (+6,43 %)
const APPLE_POSITION = { asset_id: 7, units: '3.00000000', avg_price: '200.000000', price: '210.00' }

// GET /assets/news (#220): els titulars de la secció de notícies (US17.3)
const APPLE_NEWS = {
  id: 1, title: 'La demanda de dispositius intel·ligents marca el ritme del sector tecnològic', sector: 'tecnologia',
  image_key: 'tecnologia', date: '2026-12-12', asset: { id: 7, ticker: 'AAPL', name: 'Apple Inc.' },
}

function mockAsset(asset, { user = PENDING, positions = [], news = [], alerts = [] } = {}) {
  apiGet.mockImplementation(async (path) => {
    if (path === '/users/me') return user
    if (path === '/account/positions') return positions
    if (path === '/assets/news') return news
    if (path.startsWith('/alerts?')) return { alerts }
    if (asset instanceof Error) throw asset
    if (path === `/assets/${asset.ticker}`) return asset
    throw new ApiError(404, "No s'ha trobat l'actiu.")
  })
}

// `from`: pantalla de l'app des d'on s'obre la fitxa. Sense, s'obre l'adreça directament
async function mountDetail(ticker = 'AAPL', { from } = {}) {
  const blank = { render: () => null }
  const router = createRouter({
    history: createWebHistory(),
    routes: [
      { path: '/actius', name: 'actius', component: blank },
      { path: '/actius/:ticker', name: 'actiu', component: AssetDetailView },
      { path: '/cartera', component: blank },
    ],
  })
  if (from) {
    router.push(from)
    await router.isReady()
  }
  await router.push(`/actius/${ticker}`)
  await router.isReady()
  // Les targetes de compra i venda i el gràfic tenen els seus tests: aquí només importa quan surten i què reben
  const wrapper = mount(
    { template: '<RouterView />' },
    { global: { plugins: [router], stubs: { BuyCard: true, SellCard: true, AssetPriceChart: true } } },
  )
  await flushPromises()
  return { wrapper, router }
}

// Una fitxa que continués muntada reactivaria el seu store i el test següent n'heretaria l'usuari verificat
enableAutoUnmount(afterEach)

describe('AssetDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    live.quotes.value = {}
    // Cada test comença sense historial de l'app
    window.history.replaceState(null, '', '/')
  })

  describe('notícies de l\'actiu (US17.3)', () => {
    it('mostra els titulars de l\'actiu a tota l\'amplada, sota el gràfic', async () => {
      mockAsset(APPLE, { news: [APPLE_NEWS, { ...APPLE_NEWS, id: 26, title: 'Un altre actiu', asset: { id: 21 } }] })
      const { wrapper } = await mountDetail()

      const news = wrapper.get('[data-test="asset-news"]')
      expect(news.findAll('[data-test="news-title"]').map((title) => title.text())).toEqual([APPLE_NEWS.title])
      // Fora de les columnes del gràfic i de la posició, i després
      expect(wrapper.get('.asset__columns').find('[data-test="asset-news"]').exists()).toBe(false)
      const html = wrapper.html()
      expect(html.indexOf('asset-price-chart-stub')).toBeLessThan(html.indexOf('data-test="asset-news"'))
    })

    it('sense titulars de l\'actiu, la fitxa es mostra sense la secció', async () => {
      mockAsset(APPLE)
      const { wrapper } = await mountDetail()

      expect(wrapper.find('[data-test="asset-name"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="asset-news"]').exists()).toBe(false)
    })
  })

  describe('alertes de preu (US15.1)', () => {
    const alert = { id: 'a1', ticker: 'AAPL', target_price: '250.00', direction: 'puja', created_at: '2026-12-13T10:00:00+00:00' }

    it('un usuari verificat veu les seves alertes de l\'actiu, entre el gràfic i les notícies', async () => {
      mockAsset(APPLE, { user: VERIFIED, news: [APPLE_NEWS], alerts: [alert] })
      const { wrapper } = await mountDetail()

      expect(apiGet).toHaveBeenCalledWith('/alerts?ticker=AAPL')
      expect(wrapper.findAll('[data-test="alert-item"]')).toHaveLength(1)
      const html = wrapper.html()
      expect(html.indexOf('asset-price-chart-stub')).toBeLessThan(html.indexOf('data-test="price-alerts"'))
      expect(html.indexOf('data-test="price-alerts"')).toBeLessThan(html.indexOf('data-test="asset-news"'))
    })

    it('un usuari sense verificar no veu la secció ni es demanen les alertes', async () => {
      mockAsset(APPLE)
      const { wrapper } = await mountDetail()

      expect(wrapper.find('[data-test="price-alerts"]').exists()).toBe(false)
      expect(apiGet.mock.calls.some(([path]) => path.startsWith('/alerts'))).toBe(false)
    })
  })

  describe('dades de l\'actiu (C2)', () => {
    it('mostra el nom, el ticker, l\'ISIN, el tipus, el preu amb l\'hora, la variació i "Preus simulats"', async () => {
      mockAsset(APPLE)
      const { wrapper } = await mountDetail()

      expect(apiGet).toHaveBeenCalledWith('/assets/AAPL')
      expect(wrapper.get('[data-test="asset-name"]').text()).toBe('Apple Inc.')
      expect(wrapper.get('[data-test="asset-meta"]').text()).toBe('AAPL · ISIN US0378331005 · Acció')
      expect(plain(wrapper.get('[data-test="asset-price"]').text())).toBe('212,86 €')
      expect(wrapper.get('[data-test="asset-time"]').text()).toBe('12:37:05')
      expect(plain(wrapper.get('[data-test="asset-change"]').text())).toBe('+1,07 %')
      expect(wrapper.get('[data-test="asset-change"]').classes()).toContain('hero__change--up')
      expect(wrapper.get('[data-test="simulated-prices"]').text()).toBe('Preus simulats')
    })

    it('a les criptomonedes l\'ISIN és "—" i la variació negativa surt en vermell', async () => {
      mockAsset(BITCOIN)
      const { wrapper } = await mountDetail('BTC')

      expect(wrapper.get('[data-test="asset-meta"]').text()).toBe('BTC · ISIN — · Cripto')
      expect(wrapper.get('[data-test="asset-change"]').classes()).toContain('hero__change--down')
    })

    it('amb el mercat tancat mostra la lluna en lloc de l\'hora', async () => {
      mockAsset({ ...APPLE, market_open: false })
      const { wrapper } = await mountDetail()

      expect(wrapper.find('[data-test="market-closed"]').exists()).toBe(true)
    })

    it('segueix el preu de l\'actiu i el substitueix quan n\'arriba un de nou', async () => {
      mockAsset(APPLE)
      const { wrapper } = await mountDetail()
      expect(live.ids()).toEqual([7])

      live.quotes.value = { 7: { price: '213.10', price_at: '2026-11-30T11:37:06+00:00', daily_change_pct: -0.5 } }
      await flushPromises()

      expect(plain(wrapper.get('[data-test="asset-price"]').text())).toBe('213,10 €')
      expect(wrapper.get('[data-test="asset-time"]').text()).toBe('12:37:06')
      expect(plain(wrapper.get('[data-test="asset-change"]').text())).toBe('−0,50 %')
    })

    it('mostra el gràfic del preu amb l\'actiu i el preu en directe (US10.2)', async () => {
      mockAsset(APPLE)
      const { wrapper } = await mountDetail()

      live.quotes.value = { 7: { price: '213.10', price_at: '2026-11-30T11:37:06+00:00', market_open: true } }
      await flushPromises()

      const chart = wrapper.getComponent({ name: 'AssetPriceChart' })
      expect(chart.props('asset')).toMatchObject({ id: 7, ticker: 'AAPL', price: '213.10', market_open: true })
    })
  })

  describe('"La teva posició" (C3)', () => {
    it("l'usuari verificat amb unitats veu les unitats, el preu mitjà, el valor i el guany amb el preu en directe", async () => {
      mockAsset(APPLE, { user: VERIFIED, positions: [APPLE_POSITION] })
      const { wrapper } = await mountDetail()

      const position = wrapper.get('[data-test="asset-position"]')
      expect(position.get('[data-test="position-units"]').text()).toContain('3')
      expect(plain(position.get('[data-test="position-avg-price"]').text())).toContain('200,00 €')
      expect(plain(position.get('[data-test="position-value"]').text())).toContain('638,58 €')
      expect(plain(position.get('[data-test="position-result"]').text())).toContain('+38,58 € · +6,43 %')
    })

    it('el preu nou recalcula el valor i el guany', async () => {
      mockAsset(APPLE, { user: VERIFIED, positions: [APPLE_POSITION] })
      const { wrapper } = await mountDetail()

      live.quotes.value = { 7: { price: '190.00', price_at: '2026-11-30T11:37:06+00:00' } }
      await flushPromises()

      expect(plain(wrapper.get('[data-test="position-value"]').text())).toContain('570,00 €')
      expect(plain(wrapper.get('[data-test="position-result"]').text())).toContain('−30,00 € · −5,00 %')
    })

    it("sense unitats de l'actiu no surt la secció", async () => {
      mockAsset(APPLE, { user: VERIFIED, positions: [{ ...APPLE_POSITION, asset_id: 9 }] })
      const { wrapper } = await mountDetail()

      expect(apiGet).toHaveBeenCalledWith('/account/positions')
      expect(wrapper.find('[data-test="asset-position"]').exists()).toBe(false)
    })

    it('un usuari no verificat no veu la posició ni es demanen les posicions', async () => {
      mockAsset(APPLE, { positions: [APPLE_POSITION] })
      const { wrapper } = await mountDetail()

      expect(apiGet).not.toHaveBeenCalledWith('/account/positions')
      expect(wrapper.find('[data-test="asset-position"]').exists()).toBe(false)
    })
  })

  describe('operar (C4)', () => {
    const positionCalls = () => apiGet.mock.calls.filter(([path]) => path === '/account/positions')

    it('l\'usuari verificat amb unitats té "Compra" i "Ven"', async () => {
      mockAsset(APPLE, { user: VERIFIED, positions: [APPLE_POSITION] })
      const { wrapper } = await mountDetail()

      expect(wrapper.get('[data-test="asset-buy"]').text()).toBe('Compra')
      expect(wrapper.get('[data-test="asset-sell"]').text()).toBe('Ven')
    })

    it('sense unitats només té "Compra"', async () => {
      mockAsset(APPLE, { user: VERIFIED })
      const { wrapper } = await mountDetail()

      expect(wrapper.find('[data-test="asset-buy"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="asset-sell"]').exists()).toBe(false)
    })

    it('un usuari no verificat veu la fitxa sense botons per operar', async () => {
      mockAsset(APPLE, { positions: [APPLE_POSITION] })
      const { wrapper } = await mountDetail()

      expect(wrapper.find('[data-test="asset-header"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="asset-buy"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="asset-sell"]').exists()).toBe(false)
    })

    it('"Compra" i "Ven" obren la seva targeta, una sola alhora, amb l\'actiu i el preu en directe', async () => {
      mockAsset(APPLE, { user: VERIFIED, positions: [APPLE_POSITION] })
      const { wrapper } = await mountDetail()
      live.quotes.value = { 7: { price: '213.10' } }

      await wrapper.get('[data-test="asset-buy"]').trigger('click')
      const buy = wrapper.findComponent({ name: 'BuyCard' })
      expect(buy.props('asset')).toMatchObject({ id: 7, ticker: 'AAPL', price: '213.10' })

      await wrapper.get('[data-test="asset-sell"]').trigger('click')
      expect(wrapper.findComponent({ name: 'BuyCard' }).exists()).toBe(false)
      expect(wrapper.findComponent({ name: 'SellCard' }).props('asset')).toMatchObject({ id: 7 })
    })

    it('en tancar la targeta es tornen a llegir les posicions', async () => {
      mockAsset(APPLE, { user: VERIFIED, positions: [APPLE_POSITION] })
      const { wrapper } = await mountDetail()
      await wrapper.get('[data-test="asset-buy"]').trigger('click')
      const before = positionCalls().length

      wrapper.findComponent({ name: 'BuyCard' }).vm.$emit('close')
      await flushPromises()

      expect(wrapper.findComponent({ name: 'BuyCard' }).exists()).toBe(false)
      expect(positionCalls().length).toBe(before + 1)
    })
  })

  describe('"Torna" (C5)', () => {
    it("si s'ha vingut d'una pantalla de l'app, hi torna", async () => {
      mockAsset(APPLE)
      const { wrapper, router } = await mountDetail('AAPL', { from: '/cartera' })
      const back = vi.spyOn(router, 'back')

      await wrapper.get('[data-test="asset-back"]').trigger('click')

      expect(back).toHaveBeenCalled()
    })

    it("si s'ha obert l'adreça directament, porta a Actius", async () => {
      mockAsset(APPLE)
      const { wrapper, router } = await mountDetail()
      const back = vi.spyOn(router, 'back')

      await wrapper.get('[data-test="asset-back"]').trigger('click')
      await flushPromises()

      expect(back).not.toHaveBeenCalled()
      expect(router.currentRoute.value.name).toBe('actius')
    })
  })

  describe('errors', () => {
    it('si l\'actiu no existeix mostra "No s\'ha trobat l\'actiu." amb un enllaç a Actius (C6)', async () => {
      mockAsset(APPLE)
      const { wrapper } = await mountDetail('ZZZZ')

      expect(wrapper.get('[data-test="asset-not-found"]').text()).toContain("No s'ha trobat l'actiu.")
      expect(wrapper.get('[data-test="asset-not-found-link"]').attributes('href')).toBe('/actius')
      expect(wrapper.find('[data-test="asset-header"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="asset-back"]').exists()).toBe(false)
    })

    it('qualsevol altre error mostra el missatge genèric i deixa tornar', async () => {
      mockAsset(new ApiError(500, 'Error intern'))
      const { wrapper } = await mountDetail()

      expect(wrapper.get('[data-test="asset-error"]').text()).toBe(ASSET_LOAD_ERROR)
      expect(wrapper.find('[data-test="asset-back"]').exists()).toBe(true)
    })
  })
})
