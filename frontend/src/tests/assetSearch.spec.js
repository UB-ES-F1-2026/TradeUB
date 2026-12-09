import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, config, RouterLinkStub } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

// Els destacats (US5.5) són els actius d'aquests fitxers, en aquest ordre: així, amb el cercador buit, la llista
// mostra els actius de cada test
vi.mock('../utils/assets', async (importOriginal) => ({
  ...(await importOriginal()),
  FEATURED_TICKERS: ['AAPL', 'IWDA', 'BTC', 'TEF'],
}))

import { apiGet, ApiError } from '../services/api'
import AssetSearch from '../components/AssetSearch.vue'
import { SEARCH_DELAY_MS } from '../utils/assets'

// Cada fila enllaça a la fitxa (US10.1): aquí no cal un router, només saber on porta l'enllaç
config.global.stubs = { RouterLink: RouterLinkStub }

// Cotització de GET /assets (#192). 11:37:05 UTC són les 12:37:05 a Madrid
const AT = '2026-11-30T11:37:05+00:00'
const APPLE = { id: 7, name: 'Apple Inc.', ticker: 'AAPL', type: 'accio', price: 212.4, price_at: AT, daily_change_pct: 0.85, market_open: true }
const MSCI = { id: 9, name: 'iShares Core MSCI World', ticker: 'IWDA', type: 'etf', price: 98.75, price_at: AT, daily_change_pct: -0.41, market_open: true }
// Les criptomonedes (US5.7) cotitzen a tota hora: market_open sempre és cert
const BTC = { id: 21, name: 'Bitcoin', ticker: 'BTC', type: 'cripto', price: 85432.1, price_at: AT, daily_change_pct: 1.2, market_open: true }
const TEF = { id: 11, name: 'Telefónica', ticker: 'TEF', type: 'accio', price: 4.31, price_at: AT, daily_change_pct: 0, market_open: true }

// Fa passar el retard de la cerca (amb rellotge fals, perquè un CI lent no el desquadri) i espera la resposta
async function typeAndWait(wrapper, text) {
  await wrapper.get('[data-test="asset-search"]').setValue(text)
  await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS)
  await flushPromises()
}

// Intl separa la xifra i el símbol (€, %) amb un espai no separable: es normalitza per comparar
const plain = (text) => text.replace(/\s+/g, ' ').trim()

// Cada resultat com a text, cel·la per cel·la: nom, ticker, tipus, preu, hora i variació
const CELLS = ['.assets__name', '.assets__ticker', '.assets__type', '[data-test="asset-price"]', '[data-test="asset-time"]', '[data-test="asset-change"]']

function results(wrapper) {
  return wrapper.findAll('[data-test="asset-result"]').map((r) => CELLS.map((cell) => plain(r.get(cell).text())).join(' '))
}

describe('AssetSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    setActivePinia(createPinia())
    localStorage.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // US17.1 C6: Actius omple el cercador amb el ticker d'un avís i la llista en mostra el resultat
  it('quan el pare omple el text de la cerca, el mostra al camp i cerca', async () => {
    apiGet.mockResolvedValue([APPLE])
    const wrapper = mount(AssetSearch)
    await flushPromises()

    await wrapper.setProps({ query: 'AAPL' })
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS)
    await flushPromises()

    expect(wrapper.get('[data-test="asset-search"]').element.value).toBe('AAPL')
    expect(apiGet).toHaveBeenLastCalledWith('/assets?q=AAPL')
    expect(results(wrapper)).toHaveLength(1)
  })

  it('en obrir-se mostra els destacats amb el tipus traduït', async () => {
    apiGet.mockResolvedValue([APPLE, MSCI])
    const wrapper = mount(AssetSearch)
    await flushPromises()

    expect(apiGet).toHaveBeenCalledWith('/assets')
    expect(results(wrapper)).toEqual(['Apple Inc. AAPL Acció 212,40 € 12:37:05 +0,85 %', 'iShares Core MSCI World IWDA ETF 98,75 € 12:37:05 −0,41 %'])
  })

  it('mostra les columnes Actiu, Tipus, Preu i Variació', async () => {
    apiGet.mockResolvedValue([APPLE])
    const wrapper = mount(AssetSearch)
    await flushPromises()

    expect(wrapper.findAll('.assets__head span').map((cell) => cell.text())).toEqual(['Actiu', 'Tipus', 'Preu', 'Variació'])
  })

  it("cada resultat mostra el preu en euros, l'hora del preu i la variació diària", async () => {
    apiGet.mockResolvedValue([APPLE, MSCI, TEF])
    const wrapper = mount(AssetSearch)
    await flushPromises()

    const rows = wrapper.findAll('[data-test="asset-result"]')
    expect(rows.map((r) => plain(r.get('[data-test="asset-price"]').text()))).toEqual(['212,40 €', '98,75 €', '4,31 €'])
    expect(rows.map((r) => plain(r.get('[data-test="asset-change"]').text()))).toEqual(['+0,85 %', '−0,41 %', '0,00 %'])
    expect(rows.map((r) => r.get('[data-test="asset-time"]').text())).toEqual(['12:37:05', '12:37:05', '12:37:05'])
    expect(wrapper.find('[data-test="market-closed"]').exists()).toBe(false)
  })

  // US5.7: la cripto surt com la resta d'actius, amb el tipus "Cripto", el preu alt sencer i l'hora del preu, i mai
  // amb la lluna, ni quan les accions tenen el mercat tancat
  it('mostra les criptomonedes amb el tipus "Cripto" i sense "Mercat tancat"', async () => {
    const closed = { ...APPLE, market_open: false, price_at: '2026-11-27T21:59:59+00:00' }
    apiGet.mockResolvedValue([closed, BTC])
    const wrapper = mount(AssetSearch)
    await flushPromises()

    const [apple, btc] = wrapper.findAll('[data-test="asset-result"]')
    expect(apple.find('[data-test="market-closed"]').exists()).toBe(true)
    expect(results(wrapper)[1]).toBe('Bitcoin BTC Cripto 85.432,10 € 12:37:05 +1,20 %')
    expect(btc.find('[data-test="market-closed"]').exists()).toBe(false)
  })

  it('si falta una dada de la cotització, aquell camp mostra "No disponible"', async () => {
    apiGet.mockResolvedValue([{ ...APPLE, price: null, price_at: null, daily_change_pct: null }])
    const wrapper = mount(AssetSearch)
    await typeAndWait(wrapper, 'apple')

    expect(wrapper.get('[data-test="asset-price"]').text()).toBe('No disponible')
    expect(wrapper.get('[data-test="asset-change"]').text()).toBe('No disponible')
    expect(wrapper.get('[data-test="asset-change"]').classes()).toContain('assets__change--flat')
    expect(wrapper.get('[data-test="asset-time"]').text()).toBe('No disponible')
  })

  it("amb el mercat tancat mostra la lluna i l'hora del tancament en lloc de l'hora del preu", async () => {
    // 21:59:59 UTC són les 22:59:59 a Madrid, l'últim segon de la sessió
    apiGet.mockResolvedValue([{ ...APPLE, price_at: '2026-11-27T21:59:59+00:00', market_open: false }])
    const wrapper = mount(AssetSearch)
    await flushPromises()

    const time = wrapper.get('[data-test="asset-time"]')
    expect(time.find('[data-test="market-closed"] svg').exists()).toBe(true)
    expect(plain(time.text())).toBe('Mercat tancat · 23:00')
    expect(plain(wrapper.get('[data-test="asset-price"]').text())).toBe('212,40 €')
  })

  it('pinta la variació en verd si puja, en vermell si baixa i en gris si no canvia', async () => {
    apiGet.mockResolvedValue([APPLE, MSCI, TEF])
    const wrapper = mount(AssetSearch)
    await flushPromises()

    const changes = wrapper.findAll('[data-test="asset-change"]')
    expect(changes[0].classes()).toContain('assets__change--up')
    expect(changes[1].classes()).toContain('assets__change--down')
    expect(changes[2].classes()).toContain('assets__change--flat')
  })

  it('cerca el text escrit quan l\'usuari para d\'escriure', async () => {
    apiGet.mockResolvedValue([APPLE, MSCI])
    const wrapper = mount(AssetSearch)
    await flushPromises()
    apiGet.mockResolvedValue([APPLE])

    await typeAndWait(wrapper, 'aapl')

    expect(apiGet).toHaveBeenLastCalledWith('/assets?q=aapl')
    expect(results(wrapper)).toEqual(['Apple Inc. AAPL Acció 212,40 € 12:37:05 +0,85 %'])
  })

  it('fa una sola petició encara que s\'escrigui de pressa', async () => {
    apiGet.mockResolvedValue([])
    const wrapper = mount(AssetSearch)
    await flushPromises()
    apiGet.mockClear()

    const input = wrapper.get('[data-test="asset-search"]')
    await input.setValue('a')
    await input.setValue('ap')
    await typeAndWait(wrapper, 'app')

    expect(apiGet).toHaveBeenCalledTimes(1)
    expect(apiGet).toHaveBeenCalledWith('/assets?q=app')
  })

  describe('pestanyes per tipus (US5.2)', () => {
    const BTC = { name: 'Bitcoin', ticker: 'BTC', type: 'cripto', close_price_eur: 80000, daily_change_pct: 1.2, price_date: '2026-11-13' }
    const tab = (wrapper, label) => wrapper.findAll('[role="tab"]').find((t) => t.text() === label)

    it('mostra Tots, Accions, ETF i Cripto sota el camp, amb Tots triada', async () => {
      apiGet.mockResolvedValue([APPLE, MSCI])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      expect(wrapper.findAll('[role="tab"]').map((t) => t.text())).toEqual(['Tots', 'Accions', 'ETF', 'Cripto'])
      expect(tab(wrapper, 'Tots').attributes('aria-selected')).toBe('true')
      expect(results(wrapper)).toHaveLength(2)
    })

    it('filtra els resultats pel tipus sense tornar a demanar el catàleg', async () => {
      apiGet.mockResolvedValue([APPLE, MSCI, TEF, BTC])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      await tab(wrapper, 'Accions').trigger('click')
      expect(wrapper.findAll('[data-test="asset-result"]').map((r) => r.text())).toEqual([
        expect.stringContaining('AAPL'),
        expect.stringContaining('TEF'),
      ])

      await tab(wrapper, 'Cripto').trigger('click')
      expect(results(wrapper)).toEqual([expect.stringContaining('BTC')])
      expect(apiGet).toHaveBeenCalledTimes(1)
    })

    it('es combina amb la cerca: el filtre es manté en cercar', async () => {
      apiGet.mockResolvedValue([APPLE, MSCI, TEF])
      const wrapper = mount(AssetSearch)
      await flushPromises()
      await tab(wrapper, 'ETF').trigger('click')
      apiGet.mockResolvedValue([MSCI, TEF])

      await typeAndWait(wrapper, 'i')
      await typeAndWait(wrapper, 'ms')

      expect(results(wrapper)).toEqual([expect.stringContaining('IWDA')])
    })

    it('si cap actiu compleix la cerca i el filtre, mostra el missatge del criteri', async () => {
      apiGet.mockResolvedValue([APPLE, TEF])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      await tab(wrapper, 'ETF').trigger('click')

      expect(wrapper.find('[data-test="asset-result"]').exists()).toBe(false)
      expect(wrapper.get('[data-test="no-results"]').text()).toBe("No s'han trobat actius")
    })
  })

  it('sense resultats mostra el missatge del criteri', async () => {
    apiGet.mockResolvedValue([APPLE])
    const wrapper = mount(AssetSearch)
    await flushPromises()
    apiGet.mockResolvedValue([])

    await typeAndWait(wrapper, 'zzz')

    expect(wrapper.get('[data-test="no-results"]').text()).toBe("No s'han trobat actius")
  })

  it('si el backend falla mostra un error', async () => {
    apiGet.mockRejectedValue(new ApiError(500, "No s'ha pogut recuperar el catàleg d'actius"))
    const wrapper = mount(AssetSearch)
    await flushPromises()

    expect(wrapper.text()).toContain("No s'ha pogut carregar el catàleg d'actius. Torna-ho a provar.")
    expect(results(wrapper)).toEqual([])
  })

  it('una resposta antiga no substitueix la de la cerca més nova', async () => {
    apiGet.mockResolvedValue([])
    const wrapper = mount(AssetSearch)
    await flushPromises()

    let resolveOld
    apiGet.mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve }))
    await typeAndWait(wrapper, 'ms')
    apiGet.mockResolvedValueOnce([APPLE])
    await typeAndWait(wrapper, 'apple')

    resolveOld([MSCI])
    await flushPromises()

    expect(results(wrapper)).toEqual(['Apple Inc. AAPL Acció 212,40 € 12:37:05 +0,85 %'])
  })

  // Fitxa (US10.1): les files ja no tenen "Compra" ni "Ven"; tota la fila obre la fitxa
  it('cada resultat enllaça a la fitxa de l\'actiu, amb el "›" i sense botons per operar', async () => {
    apiGet.mockResolvedValue([APPLE, MSCI])
    const wrapper = mount(AssetSearch)
    await flushPromises()

    const links = wrapper.findAllComponents(RouterLinkStub)
    expect(links.map((link) => link.props('to'))).toEqual([
      { name: 'actiu', params: { ticker: 'AAPL' } },
      { name: 'actiu', params: { ticker: MSCI.ticker } },
    ])
    expect(links[0].text()).toBe('Apple Inc.')
    expect(wrapper.findAll('.assets__chevron')).toHaveLength(2)
    expect(wrapper.findAll('[data-test="asset-result"] button')).toHaveLength(0)
  })

  // Preus en directe (US5.6)
  describe('preus en directe', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    const LATER = '2026-11-30T11:37:06+00:00'

    it('cada segon actualitza el preu, l\'hora i la variació, i marca si ha pujat o baixat', async () => {
      apiGet.mockResolvedValue([APPLE, MSCI])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      apiGet.mockResolvedValue([
        { ...APPLE, price: 212.86, price_at: LATER, daily_change_pct: 1.07 },
        { ...MSCI, price: 98.5, price_at: LATER },
      ])
      await vi.advanceTimersByTimeAsync(1000)
      // La primera resposta del directe és la base; a la segona es veu si el preu ha pujat o baixat
      apiGet.mockResolvedValue([
        { ...APPLE, price: 213, price_at: LATER, daily_change_pct: 1.2 },
        { ...MSCI, price: 98.1, price_at: LATER },
      ])
      await vi.advanceTimersByTimeAsync(1000)

      expect(apiGet).toHaveBeenLastCalledWith('/assets')
      const rows = wrapper.findAll('[data-test="asset-result"]')
      expect(rows.map((r) => plain(r.get('[data-test="asset-price"]').text()))).toEqual(['↑ 213,00 €', '↓ 98,10 €'])
      expect(rows[0].get('[data-test="asset-time"]').text()).toBe('12:37:06')
      expect(plain(rows[0].get('[data-test="asset-change"]').text())).toBe('+1,20 %')
      expect(rows[0].get('.assets__quote').classes()).toContain('assets__quote--up')
      expect(rows[1].get('.assets__quote').classes()).toContain('assets__quote--down')
      wrapper.unmount()
    })

    it('en desmuntar-se deixa de demanar preus', async () => {
      apiGet.mockResolvedValue([APPLE])
      const wrapper = mount(AssetSearch)
      await flushPromises()
      wrapper.unmount()
      apiGet.mockClear()

      await vi.advanceTimersByTimeAsync(3000)

      expect(apiGet).not.toHaveBeenCalled()
    })
  })

  describe('destacats amb el cercador buit (US5.5)', () => {
    const ETH = { id: 22, name: 'Ethereum', ticker: 'ETH', type: 'cripto', price: 3000, price_at: AT, daily_change_pct: 0.5, market_open: true }
    const tab = (wrapper, label) => wrapper.findAll('[role="tab"]').find((t) => t.text() === label)
    const tickers = (wrapper) => wrapper.findAll('.assets__ticker').map((t) => t.text())

    it("mostra només els destacats, en l'ordre de la configuració", async () => {
      apiGet.mockResolvedValue([TEF, ETH, BTC, APPLE])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      expect(wrapper.find('[data-test="featured-title"]').text()).toBe('Destacats')
      expect(tickers(wrapper)).toEqual(['AAPL', 'BTC', 'TEF'])
    })

    it('a cada pestanya mostra els destacats del tipus', async () => {
      apiGet.mockResolvedValue([APPLE, MSCI, BTC, TEF])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      await tab(wrapper, 'Accions').trigger('click')
      expect(tickers(wrapper)).toEqual(['AAPL', 'TEF'])
      await tab(wrapper, 'Cripto').trigger('click')
      expect(tickers(wrapper)).toEqual(['BTC'])
    })

    it('si falta la cotització mostra "Preu no disponible"', async () => {
      apiGet.mockResolvedValue([{ ...APPLE, price: null, price_at: null, daily_change_pct: null }])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      expect(wrapper.get('[data-test="asset-price"]').text()).toBe('Preu no disponible')
    })

    it('cada destacat obre la fitxa', async () => {
      apiGet.mockResolvedValue([APPLE])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({ name: 'actiu', params: { ticker: 'AAPL' } })
    })

    it('en escriure, els destacats deixen pas als resultats', async () => {
      apiGet.mockResolvedValue([APPLE, BTC])
      const wrapper = mount(AssetSearch)
      await flushPromises()
      apiGet.mockResolvedValue([ETH])

      await typeAndWait(wrapper, 'eth')

      expect(wrapper.find('[data-test="featured-title"]').exists()).toBe(false)
      expect(tickers(wrapper)).toEqual(['ETH'])
    })
  })

  describe('cerques recents (US5.4)', () => {
    const recent = (wrapper) => wrapper.findAll('[data-test="recent-search"]').map((b) => b.text())

    async function confirm(wrapper, text) {
      await typeAndWait(wrapper, text)
      await wrapper.get('[data-test="asset-search"]').trigger('keydown', { key: 'Enter' })
    }

    it('sense cap cerca desada no mostra la secció', async () => {
      apiGet.mockResolvedValue([APPLE])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      expect(wrapper.find('[data-test="recent-searches"]').exists()).toBe(false)
    })

    it('desa les cerques confirmades i les mostra amb el camp buit, a sobre dels destacats', async () => {
      apiGet.mockResolvedValue([APPLE])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      await confirm(wrapper, 'apple')
      // Escriure sense confirmar no desa res
      await typeAndWait(wrapper, 'tesla')
      expect(wrapper.find('[data-test="recent-searches"]').exists()).toBe(false)
      await typeAndWait(wrapper, '')

      expect(recent(wrapper)).toEqual(['apple'])
      expect(wrapper.find('[data-test="featured-title"]').exists()).toBe(true)
      expect(JSON.parse(localStorage.getItem('tradeub.recentSearches'))).toEqual(['apple'])
    })

    it("en obrir-se recupera l'historial del dispositiu", async () => {
      localStorage.setItem('tradeub.recentSearches', JSON.stringify(['btc', 'apple']))
      apiGet.mockResolvedValue([])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      expect(recent(wrapper)).toEqual(['btc', 'apple'])
    })

    it('si el que hi ha desat no és una llista, no mostra cap historial', async () => {
      localStorage.setItem('tradeub.recentSearches', '{malmès')
      apiGet.mockResolvedValue([])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      expect(wrapper.find('[data-test="recent-searches"]').exists()).toBe(false)
    })

    it('en clicar-ne una repeteix la cerca a la pestanya activa i la puja al principi', async () => {
      localStorage.setItem('tradeub.recentSearches', JSON.stringify(['btc', 'apple']))
      apiGet.mockResolvedValue([APPLE, BTC])
      const wrapper = mount(AssetSearch)
      await flushPromises()
      await wrapper.findAll('[role="tab"]').find((t) => t.text() === 'Accions').trigger('click')

      await wrapper.findAll('[data-test="recent-search"]')[1].trigger('click')
      await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS)
      await flushPromises()

      expect(wrapper.get('[data-test="asset-search"]').element.value).toBe('apple')
      expect(apiGet).toHaveBeenLastCalledWith('/assets?q=apple')
      expect(wrapper.findAll('.assets__ticker').map((t) => t.text())).toEqual(['AAPL'])
      expect(JSON.parse(localStorage.getItem('tradeub.recentSearches'))).toEqual(['apple', 'btc'])
    })

    it("«Esborra l'historial» les elimina totes", async () => {
      localStorage.setItem('tradeub.recentSearches', JSON.stringify(['btc', 'apple']))
      apiGet.mockResolvedValue([])
      const wrapper = mount(AssetSearch)
      await flushPromises()

      await wrapper.get('[data-test="clear-recent-searches"]').trigger('click')

      expect(wrapper.find('[data-test="recent-searches"]').exists()).toBe(false)
      expect(localStorage.getItem('tradeub.recentSearches')).toBeNull()
    })
  })
})
