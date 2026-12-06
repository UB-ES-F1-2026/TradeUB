import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import NewsCard from '../components/NewsCard.vue'

const NEWS = {
  ticker: 'BTC',
  title: 'La regulació europea dels criptoactius entra en una nova fase',
  imageKey: 'cripto',
  date: '2026-12-03',
}

describe('NewsCard (US17.2)', () => {
  // C2: la il·lustració a dalt i, a sota, el ticker, "Notícia simulada", la data i el títol
  it('mostra la il·lustració, el ticker, "Notícia simulada", la data i el títol, en aquest ordre', () => {
    const wrapper = mount(NewsCard, { props: { news: NEWS } })
    const html = wrapper.html()

    expect(wrapper.get('[data-test="news-illustration"]').attributes('data-sector')).toBe('cripto')
    expect(wrapper.text()).toContain('BTC')
    expect(wrapper.get('[data-test="news-simulated"]').text()).toBe('Notícia simulada')
    expect(wrapper.get('[data-test="news-date"]').text()).toBe('03/12/2026')
    expect(wrapper.get('[data-test="news-title"]').text()).toBe(NEWS.title)
    const order = ['news-illustration', 'BTC', 'news-simulated', 'news-date', 'news-title'].map((mark) => html.indexOf(mark))
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  // Pot anar dins d'un botó, que només admet contingut en línia
  it('no fa servir elements de bloc', () => {
    const wrapper = mount(NewsCard, { props: { news: NEWS } })

    expect(wrapper.find('div').exists()).toBe(false)
  })
})
