import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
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

function mockAsset(asset) {
  apiGet.mockImplementation(async (path) => {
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
  const wrapper = mount({ template: '<RouterView />' }, { global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

describe('AssetDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    live.quotes.value = {}
    // Cada test comença sense historial de l'app
    window.history.replaceState(null, '', '/')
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
