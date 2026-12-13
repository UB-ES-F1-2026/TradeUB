import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

import { ApiError, apiGet } from '../services/api'
import AssetNews from '../components/AssetNews.vue'
import { assetHeadlines } from '../utils/news'

const APPLE = { id: 7, ticker: 'AAPL', name: 'Apple' }
const BITCOIN = { id: 21, ticker: 'BTC', name: 'Bitcoin' }

// GET /assets/news (#220), en l'ordre de l'API: del més recent al més antic
const headline = (id, asset, date, title) => ({ id, title, sector: 'tecnologia', image_key: 'tecnologia', date, asset })
const NEWS = [
  headline(1, APPLE, '2026-12-12', 'La demanda de dispositius intel·ligents marca el ritme del sector tecnològic'),
  headline(26, BITCOIN, '2026-12-12', 'La regulació europea dels criptoactius entra en una nova fase'),
  headline(2, APPLE, '2026-12-09', 'Els assistents de veu i la cerca per imatge canvien com busquem a internet'),
  headline(3, APPLE, '2026-12-07', 'Europa debat noves normes de transparència per a les xarxes socials'),
]

async function mountNews(assetId = APPLE.id) {
  const wrapper = mount(AssetNews, { props: { assetId } })
  await flushPromises()
  return wrapper
}

const titles = (wrapper) => wrapper.findAll('[data-test="news-title"]').map((title) => title.text())

describe('assetHeadlines (US17.3)', () => {
  it('es queda només els titulars de l\'actiu (C1)', () => {
    expect(assetHeadlines(NEWS, BITCOIN.id).map((h) => h.id)).toEqual([26])
    expect(assetHeadlines(NEWS, 99)).toEqual([])
  })

  it('els ordena del més recent al més antic, encara que l\'API els enviï en un altre ordre', () => {
    const shuffled = [NEWS[3], NEWS[0], NEWS[2]]

    expect(assetHeadlines(shuffled, APPLE.id).map((h) => h.date)).toEqual(['2026-12-12', '2026-12-09', '2026-12-07'])
  })

  it('els del mateix dia mantenen l\'ordre de l\'API', () => {
    const sameDay = [headline(5, APPLE, '2026-12-10', 'B'), headline(4, APPLE, '2026-12-10', 'A')]

    expect(assetHeadlines(sameDay, APPLE.id).map((h) => h.id)).toEqual([5, 4])
  })

  it('una resposta que no és una llista no dona cap titular', () => {
    expect(assetHeadlines(null, APPLE.id)).toEqual([])
    expect(assetHeadlines({}, APPLE.id)).toEqual([])
  })
})

describe('AssetNews (US17.3)', () => {
  beforeEach(() => {
    apiGet.mockReset()
  })

  it('mostra la secció "Notícies" amb els titulars de l\'actiu, del més recent al més antic (C1)', async () => {
    apiGet.mockResolvedValue(NEWS)

    const wrapper = await mountNews()

    expect(apiGet).toHaveBeenCalledWith('/assets/news')
    expect(wrapper.get('[data-test="asset-news"] h2').text()).toBe('Notícies')
    expect(titles(wrapper)).toEqual([NEWS[0].title, NEWS[2].title, NEWS[3].title])
  })

  it('cada titular fa servir la targeta de la cinta, amb el ticker, la data i "Notícia simulada" (C2)', async () => {
    apiGet.mockResolvedValue(NEWS)

    const wrapper = await mountNews(BITCOIN.id)
    const card = wrapper.get('[data-test="asset-news-item"]')

    expect(card.find('[data-test="news-card"]').exists()).toBe(true)
    expect(card.text()).toContain('BTC')
    expect(card.get('[data-test="news-date"]').text()).toBe('12/12/2026')
    expect(card.get('[data-test="news-simulated"]').text()).toBe('Notícia simulada')
  })

  // US17.4: a la fitxa del mateix actiu, el botó de la fitxa només tanca el detall (C2)
  it('en prémer un titular obre el detall, i el botó de la fitxa només el tanca', async () => {
    apiGet.mockImplementation(async (path) => (path === '/assets/news' ? NEWS : { ...NEWS[2], body: 'El cos.' }))

    const wrapper = await mountNews()
    await wrapper.findAll('[data-test="asset-news-open"]')[1].trigger('click')
    await flushPromises()

    expect(apiGet).toHaveBeenCalledWith('/assets/news/2')
    expect(wrapper.get('[data-test="ui-dialog"] h2').text()).toBe(NEWS[2].title)
    expect(wrapper.get('[data-test="news-detail-body"]').text()).toBe('El cos.')

    await wrapper.get('[data-test="news-detail-asset"]').trigger('click')
    expect(wrapper.find('[data-test="news-detail"]').exists()).toBe(false)
    expect(titles(wrapper)).toHaveLength(3)
  })

  it('en canviar d\'actiu es tanca el detall', async () => {
    apiGet.mockImplementation(async (path) => (path === '/assets/news' ? NEWS : { body: 'El cos.' }))

    const wrapper = await mountNews()
    await wrapper.get('[data-test="asset-news-open"]').trigger('click')
    await wrapper.setProps({ assetId: BITCOIN.id })
    await flushPromises()

    expect(wrapper.find('[data-test="news-detail"]').exists()).toBe(false)
  })

  it('si l\'actiu no té cap titular, la secció no surt', async () => {
    apiGet.mockResolvedValue(NEWS)

    const wrapper = await mountNews(99)

    expect(wrapper.find('[data-test="asset-news"]').exists()).toBe(false)
  })

  it('si l\'API falla, la secció no surt', async () => {
    apiGet.mockRejectedValue(new ApiError(500, "No s'han pogut recuperar les notícies"))

    const wrapper = await mountNews()

    expect(wrapper.find('[data-test="asset-news"]').exists()).toBe(false)
  })

  it('en canviar d\'actiu mostra els titulars del nou, i una resposta vella no els trepitja', async () => {
    let answerFirst
    apiGet
      .mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve }))
      .mockResolvedValueOnce(NEWS)

    const wrapper = await mountNews(APPLE.id)
    await wrapper.setProps({ assetId: BITCOIN.id })
    await flushPromises()
    answerFirst(NEWS)
    await flushPromises()

    expect(titles(wrapper)).toEqual([NEWS[1].title])
  })
})
