import { describe, expect, it } from 'vitest'
import { MAX_HEADLINES, feedItems } from '../utils/marketFeed'
import { formatNewsDate, newsCardData } from '../utils/news'

const note = (id, ticker) => ({ id, ticker, name: ticker, text: `Avís ${ticker}`, trend: 'up' })
const headline = (id, ticker = 'AAPL') => ({
  id,
  title: `Titular ${id}`,
  sector: 'tecnologia',
  image_key: 'tecnologia',
  date: '2026-12-05',
  asset: { id: 1, ticker, name: ticker },
})
const kinds = (items) => items.map((item) => item.kind)

describe('feedItems (US17.2)', () => {
  // C1: avís, titular, avís…
  it('alterna els avisos i els titulars, començant per un avís', () => {
    const items = feedItems([note(1, 'NVDA'), note(2, 'TSLA')], [headline(10), headline(11)])

    expect(kinds(items)).toEqual(['note', 'news', 'note', 'news'])
    expect(items.map((item) => item.ticker)).toEqual(['NVDA', 'AAPL', 'TSLA', 'AAPL'])
  })

  it('quan una llista s\'acaba, la resta de l\'altra va al final', () => {
    expect(kinds(feedItems([note(1, 'NVDA')], [headline(10), headline(11), headline(12)]))).toEqual([
      'note', 'news', 'news', 'news',
    ])
    expect(kinds(feedItems([note(1, 'NVDA'), note(2, 'TSLA'), note(3, 'SAN')], [headline(10)]))).toEqual([
      'note', 'news', 'note', 'note',
    ])
  })

  // C1: si l'endpoint falla, ActiusView passa una llista buida i només queden els avisos
  it('sense titulars només hi ha els avisos, i sense avisos només els titulars', () => {
    expect(kinds(feedItems([note(1, 'NVDA')], []))).toEqual(['note'])
    expect(kinds(feedItems([], [headline(10)]))).toEqual(['news'])
    expect(feedItems([], [])).toEqual([])
  })

  // Decisió del PO (5/12): només els 8 més recents, que són els primers de l'endpoint
  it(`porta com a màxim ${MAX_HEADLINES} titulars, els primers de la llista`, () => {
    const many = Array.from({ length: 12 }, (_, i) => headline(i + 1))
    const news = feedItems([], many)

    expect(news).toHaveLength(MAX_HEADLINES)
    expect(news[0].title).toBe('Titular 1')
  })

  // La cinta fa servir l'id de key: un avís i un titular amb el mateix número no poden xocar
  it('els ids no es repeteixen encara que un avís i un titular tinguin el mateix número', () => {
    const items = feedItems([note(7, 'AAPL')], [headline(7)])

    expect(items.map((item) => item.id)).toEqual(['note-7', 'news-7'])
  })

  it('deixa fora un titular sense actiu, que no es podria obrir', () => {
    expect(feedItems([], [{ ...headline(10), asset: null }, headline(11)]).map((item) => item.title)).toEqual([
      'Titular 11',
    ])
  })
})

describe('titulars', () => {
  it('newsCardData treu el que mostra la targeta', () => {
    expect(newsCardData(headline(10, 'BTC'))).toEqual({
      newsId: 10,
      ticker: 'BTC',
      name: 'BTC',
      title: 'Titular 10',
      imageKey: 'tecnologia',
      date: '2026-12-05',
    })
  })

  // Decisió del PO (5/12): el format de l'Historial, sense passar per Date (UTC)
  it('formatNewsDate fa servir el format de l\'Historial', () => {
    expect(formatNewsDate('2026-12-05')).toBe('05/12/2026')
    expect(formatNewsDate('2026-01-31')).toBe('31/01/2026')
    expect(formatNewsDate(null)).toBe('')
    expect(formatNewsDate('ahir')).toBe('')
  })
})
