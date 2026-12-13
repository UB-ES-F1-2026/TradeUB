import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

import { ApiError, apiGet } from '../services/api'
import NewsDetailDialog from '../components/NewsDetailDialog.vue'
import { NEWS_DETAIL_ERROR, newsParagraphs } from '../utils/news'

// newsCardData() de dos titulars
const CRYPTO = {
  newsId: 26, ticker: 'BTC', name: 'Bitcoin', title: 'La regulació europea dels criptoactius entra en una nova fase',
  imageKey: 'cripto', date: '2026-12-03',
}
const TECH = { ...CRYPTO, newsId: 1, ticker: 'AAPL', title: 'Els dispositius intel·ligents', imageKey: 'tecnologia' }

const mountDialog = (news = CRYPTO) => mount(NewsDetailDialog, { props: { news } })

// Una resposta que el test resol quan vol
function deferred() {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

describe('newsParagraphs (US17.4)', () => {
  it('separa el cos per les línies en blanc i descarta els paràgrafs buits', () => {
    expect(newsParagraphs('Un.\n\nDos.\n\n\n\n Tres. ')).toEqual(['Un.', 'Dos.', 'Tres.'])
    expect(newsParagraphs(null)).toEqual([])
  })
})

describe('NewsDetailDialog (US17.4)', () => {
  beforeEach(() => {
    apiGet.mockReset()
  })

  it('sense titular no s\'obre ni demana res', () => {
    const wrapper = mountDialog(null)

    expect(wrapper.find('[data-test="ui-dialog"]').exists()).toBe(false)
    expect(apiGet).not.toHaveBeenCalled()
  })

  it('mostra la il·lustració, el títol, la data, "Notícia simulada" i, en carregar-se, el cos (C1)', async () => {
    const answer = deferred()
    apiGet.mockReturnValue(answer.promise)
    const wrapper = mountDialog()
    await flushPromises()

    // El titular ja es veu mentre es carrega el cos
    expect(apiGet).toHaveBeenCalledExactlyOnceWith('/assets/news/26')
    expect(wrapper.get('h2').text()).toBe(CRYPTO.title)
    expect(wrapper.get('[data-test="news-illustration"]').attributes('data-sector')).toBe('cripto')
    expect(wrapper.get('[data-test="news-detail-date"]').text()).toBe('03/12/2026')
    expect(wrapper.get('[data-test="news-detail-simulated"]').text()).toBe('Notícia simulada')
    expect(wrapper.get('[role="status"]').text()).toBe('Carregant la notícia…')

    answer.resolve({ body: 'Primer paràgraf.\n\nSegon paràgraf.' })
    await flushPromises()

    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-test="news-detail-body"] p').map((p) => p.text())).toEqual([
      'Primer paràgraf.', 'Segon paràgraf.',
    ])
  })

  it('si el cos no es pot carregar, manté el titular i mostra l\'error', async () => {
    apiGet.mockRejectedValue(new ApiError(500, "No s'ha pogut recuperar la notícia"))
    const wrapper = mountDialog()
    await flushPromises()

    expect(wrapper.get('h2').text()).toBe(CRYPTO.title)
    expect(wrapper.get('[data-test="news-detail-error"]').text()).toBe(NEWS_DETAIL_ERROR)
    expect(wrapper.find('[data-test="news-detail-body"]').exists()).toBe(false)
  })

  it('la resposta d\'un titular anterior no trepitja la del que és obert', async () => {
    const first = deferred()
    apiGet.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ body: 'El segon.' })
    const wrapper = mountDialog(CRYPTO)
    await wrapper.setProps({ news: TECH })
    await flushPromises()
    first.resolve({ body: 'El primer.' })
    await flushPromises()

    expect(wrapper.get('[data-test="news-detail-body"]').text()).toBe('El segon.')
  })

  it('el botó de la fitxa i "×" avisen el pare, que decideix què fa (C2)', async () => {
    apiGet.mockResolvedValue({ body: 'El cos.' })
    const wrapper = mountDialog()
    await flushPromises()

    await wrapper.get('[data-test="news-detail-asset"]').trigger('click')
    expect(wrapper.emitted('show-asset')).toEqual([['BTC']])

    await wrapper.get('[data-test="ui-dialog-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
