import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

import { apiGet } from '../services/api'
import ActiusView from '../views/ActiusView.vue'

// El cercador té els seus propis tests (assetSearch.spec.js). La fitxa (US10.1) és una ruta: aquí només importa
// que s'hi vagi
let router
async function mountActius() {
  const blank = { render: () => null }
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/actius', name: 'actius', component: blank },
      { path: '/actius/:ticker', name: 'actiu', component: blank },
    ],
  })
  router.push('/actius')
  await router.isReady()
  const wrapper = mount(ActiusView, { global: { plugins: [router], stubs: { AssetSearch: true } } })
  await flushPromises()
  return wrapper
}

describe('ActiusView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it('mostra el cercador', async () => {
    const wrapper = await mountActius()

    expect(wrapper.get('h1').text()).toBe('Actius')
    expect(wrapper.findComponent({ name: 'AssetSearch' }).exists()).toBe(true)
  })

  // Technical Debt 4: la insígnia surt de la targeta del cercador i va a la dreta de la capçalera
  it('indica a la capçalera que els preus són simulats', async () => {
    const wrapper = await mountActius()

    expect(wrapper.get('.ui-page__actions [data-test="simulated-prices"]').text()).toBe('Preus simulats')
  })

  // US10.1: es compra i es ven des de la fitxa. Actius ja no obre cap targeta ni necessita l'estat del compte
  it('no obre cap targeta per operar ni llegeix la verificació ni les posicions', async () => {
    const wrapper = await mountActius()

    expect(wrapper.findComponent({ name: 'BuyCard' }).exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'SellCard' }).exists()).toBe(false)
    expect(apiGet).not.toHaveBeenCalledWith('/users/me')
    expect(apiGet).not.toHaveBeenCalledWith('/account/positions')
  })

  it("ja no mostra el saldo ni l'avís de verificació", async () => {
    const wrapper = await mountActius()

    expect(wrapper.findComponent({ name: 'BalanceCard' }).exists()).toBe(false)
    expect(wrapper.find('[data-test="verification-required"]').exists()).toBe(false)
  })

  describe('actualitat del mercat (US17.1)', () => {
    const NVIDIA = { id: 5, name: 'NVIDIA', ticker: 'NVDA', type: 'accio', daily_change_pct: '2.47' }
    const TESLA = { id: 6, name: 'Tesla', ticker: 'TSLA', type: 'accio', daily_change_pct: '-3.12' }
    const APPLE_FLAT = { id: 7, name: 'Apple', ticker: 'AAPL', type: 'accio', daily_change_pct: '0.00' }

    // Catàleg de GET /assets; la resta de crides, com un usuari sense verificar
    function mockCatalog(...catalogs) {
      apiGet.mockImplementation(async (path) => {
        if (path === '/assets') return catalogs.length > 1 ? catalogs.shift() : catalogs[0]
        return { verificacio: { estat: 'pendent', termes_acceptats: false } }
      })
    }

    const noteTexts = (wrapper) => wrapper.findAll('[data-test="market-note"] strong').map((n) => n.text().replace(/\s/g, ' '))

    // C1: la secció surt a dalt d'Actius, entre la capçalera i el cercador, amb els avisos del catàleg sencer
    it('mostra els avisos del catàleg entre la capçalera i el cercador', async () => {
      mockCatalog([NVIDIA, TESLA, APPLE_FLAT])
      const wrapper = await mountActius()

      expect(apiGet).toHaveBeenCalledWith('/assets')
      expect(wrapper.get('[data-test="market-feed"]').text()).toContain('Actualitat del mercat')
      expect(noteTexts(wrapper)).toEqual([
        'NVIDIA és el valor que més puja: +2,47 %',
        'Tesla és el valor que més baixa: −3,12 %',
      ])
      const html = wrapper.html()
      expect(html.indexOf('market-feed')).toBeLessThan(html.indexOf('asset-search-stub'))
    })

    // US17.2: la variació va en gran a dalt de la targeta, amb el color de la tendència, com la il·lustració d'un titular
    it('mostra la variació de cada avís a dalt de la targeta', async () => {
      mockCatalog([NVIDIA, TESLA, APPLE_FLAT])
      const wrapper = await mountActius()

      const [up, down] = wrapper.findAll('[data-test="market-note-change"]')
      expect(up.text().replace(/\s+/g, '')).toBe('↑+2,47%')
      expect(up.classes()).toContain('note__panel--up')
      expect(down.text().replace(/\s+/g, '')).toBe('↓−3,12%')
      expect(down.classes()).toContain('note__panel--down')
    })

    // C2: si cap actiu no es mou prou, la secció ho diu
    it('sense moviments mostra "No hi ha moviments destacats"', async () => {
      mockCatalog([APPLE_FLAT])
      const wrapper = await mountActius()

      expect(wrapper.get('[data-test="market-feed"]').text()).toContain('No hi ha moviments destacats')
      expect(wrapper.findAll('[data-test="market-note"]')).toHaveLength(0)
    })

    // Si no es pot carregar el catàleg, la secció no surt
    it('si el catàleg no es pot carregar, no mostra la secció', async () => {
      apiGet.mockImplementation(async (path) => {
        if (path === '/assets') throw new Error('xarxa')
        return { verificacio: { estat: 'pendent', termes_acceptats: false } }
      })
      const wrapper = await mountActius()

      expect(wrapper.find('[data-test="market-feed"]').exists()).toBe(false)
    })

    // C3: els avisos es tornen a calcular quan la cinta comença una volta, amb la variació d'aquell moment
    it('en començar una volta torna a calcular els avisos', async () => {
      mockCatalog([NVIDIA, TESLA], [{ ...NVIDIA, daily_change_pct: '1.10' }, TESLA])
      const wrapper = await mountActius()

      wrapper.findComponent({ name: 'MarketFeed' }).vm.$emit('loop')
      await flushPromises()

      expect(noteTexts(wrapper)[0]).toBe('NVIDIA és el valor que més puja: +1,10 %')
    })

    // US10.1 (C7): en prémer un avís s'obre la fitxa de l'actiu
    it("en prémer un avís obre la fitxa de l'actiu", async () => {
      mockCatalog([NVIDIA, TESLA])
      const wrapper = await mountActius()

      await wrapper.findAll('[data-test="market-note"]')[1].trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.fullPath).toBe('/actius/TSLA')
    })
  })

  describe('titulars simulats (US17.2)', () => {
    const NVIDIA = { id: 5, name: 'NVIDIA', ticker: 'NVDA', type: 'accio', daily_change_pct: '2.47' }
    const TESLA = { id: 6, name: 'Tesla', ticker: 'TSLA', type: 'accio', daily_change_pct: '-3.12' }
    const HEADLINES = [
      {
        id: 1,
        title: 'La demanda de dispositius intel·ligents marca el ritme del sector tecnològic',
        sector: 'tecnologia',
        image_key: 'tecnologia',
        date: '2026-12-05',
        asset: { id: 7, ticker: 'AAPL', name: 'Apple' },
      },
      {
        id: 26,
        title: 'La regulació europea dels criptoactius entra en una nova fase',
        sector: 'cripto',
        image_key: 'cripto',
        date: '2026-12-02',
        asset: { id: 21, ticker: 'BTC', name: 'Bitcoin' },
      },
    ]

    // GET /assets, GET /assets/news i GET /assets/news/{id}; news i detail poden ser un error
    function mockFeed(news, detail = { body: 'Primer paràgraf.\n\nSegon paràgraf.' }) {
      apiGet.mockImplementation(async (path) => {
        if (path === '/assets') return [NVIDIA, TESLA]
        if (path === '/assets/news') {
          if (news instanceof Error) throw news
          return news
        }
        if (path.startsWith('/assets/news/')) {
          if (detail instanceof Error) throw detail
          return detail
        }
        return { verificacio: { estat: 'pendent', termes_acceptats: false } }
      })
    }

    // Les targetes de la primera còpia de la cinta (la segona és només per fer la volta)
    const cards = (wrapper) =>
      wrapper.findAll('[data-test="market-note"], [data-test="market-news"]').map((card) => card.attributes('data-test'))

    // C1: avís, titular, avís, titular
    it('alterna els avisos de preu amb els titulars', async () => {
      mockFeed(HEADLINES)
      const wrapper = await mountActius()

      expect(apiGet).toHaveBeenCalledWith('/assets/news')
      expect(cards(wrapper).slice(0, 4)).toEqual(['market-note', 'market-news', 'market-note', 'market-news'])
      expect(wrapper.get('[data-test="market-news"]').text()).toContain('Notícia simulada')
    })

    // C1: si l'endpoint falla, només surten els avisos
    it('si els titulars no es poden carregar, només mostra els avisos', async () => {
      mockFeed(new Error('xarxa'))
      const wrapper = await mountActius()

      expect(wrapper.find('[data-test="market-feed"]').exists()).toBe(true)
      expect(wrapper.findAll('[data-test="market-news"]')).toHaveLength(0)
      expect(wrapper.findAll('[data-test="market-note"]').length).toBeGreaterThan(0)
    })

    // US17.4 (C1, C2): en prémer un titular s'obre el detall sense canviar de pantalla, i el botó porta a la fitxa
    it("en prémer un titular obre el detall, i des d'allà la fitxa de l'actiu", async () => {
      mockFeed(HEADLINES)
      const wrapper = await mountActius()
      expect(wrapper.find('[data-test="news-detail"]').exists()).toBe(false)

      await wrapper.findAll('[data-test="market-news"]')[1].trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.fullPath).toBe('/actius')
      expect(apiGet).toHaveBeenCalledWith('/assets/news/26')
      expect(wrapper.get('[data-test="ui-dialog"] h2').text()).toBe(HEADLINES[1].title)
      expect(wrapper.get('[data-test="news-detail-body"]').text()).toContain('Primer paràgraf.')

      await wrapper.get('[data-test="news-detail-asset"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/actius/BTC')
    })

    it('"×" tanca el detall i es queda a Actius', async () => {
      mockFeed(HEADLINES)
      const wrapper = await mountActius()
      await wrapper.get('[data-test="market-news"]').trigger('click')
      await wrapper.get('[data-test="ui-dialog-close"]').trigger('click')

      expect(wrapper.find('[data-test="news-detail"]').exists()).toBe(false)
      expect(router.currentRoute.value.fullPath).toBe('/actius')
    })

    // Els titulars no canvien durant el dia: a cada volta només es tornen a calcular els avisos
    it('demana els titulars una sola vegada, encara que la cinta faci voltes', async () => {
      mockFeed(HEADLINES)
      const wrapper = await mountActius()

      wrapper.findComponent({ name: 'MarketFeed' }).vm.$emit('loop')
      await flushPromises()

      expect(apiGet.mock.calls.filter(([path]) => path === '/assets/news')).toHaveLength(1)
      expect(apiGet.mock.calls.filter(([path]) => path === '/assets')).toHaveLength(2)
    })
  })
})
