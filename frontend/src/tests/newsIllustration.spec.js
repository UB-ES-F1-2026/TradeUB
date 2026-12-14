import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import NewsIllustration from '../components/NewsIllustration.vue'
import { DEFAULT_ILLUSTRATION, NEWS_ILLUSTRATIONS, newsIllustration } from '../utils/news'

describe('newsIllustration', () => {
  it('fa servir la il·lustració de cada sector del catàleg', () => {
    for (const sector of NEWS_ILLUSTRATIONS) expect(newsIllustration(sector)).toBe(sector)
  })

  it('amb una clau desconeguda fa servir la del mercat en general', () => {
    expect(newsIllustration('aviacio')).toBe(DEFAULT_ILLUSTRATION)
    expect(newsIllustration(undefined)).toBe(DEFAULT_ILLUSTRATION)
  })
})

describe('NewsIllustration', () => {
  // US17.2, C2: una il·lustració pròpia per sector, sense imatges externes
  it('dibuixa un SVG en línia diferent per a cada sector', () => {
    const drawings = NEWS_ILLUSTRATIONS.map((sector) => {
      const wrapper = mount(NewsIllustration, { props: { sector } })
      const art = wrapper.get('[data-test="news-illustration"]')
      expect(art.attributes('data-sector')).toBe(sector)
      expect(art.find('svg').exists()).toBe(true)
      expect(art.find('img').exists()).toBe(false)
      return art.find('svg').html()
    })

    expect(new Set(drawings).size).toBe(NEWS_ILLUSTRATIONS.length)
  })

  it('és decorativa: el lector de pantalla no la llegeix', () => {
    const wrapper = mount(NewsIllustration, { props: { sector: 'banca' } })

    expect(wrapper.get('[data-test="news-illustration"]').attributes('aria-hidden')).toBe('true')
  })

  it('amb una clau desconeguda dibuixa la del mercat en general', () => {
    const wrapper = mount(NewsIllustration, { props: { sector: 'aviacio' } })

    expect(wrapper.get('[data-test="news-illustration"]').attributes('data-sector')).toBe(DEFAULT_ILLUSTRATION)
  })
})
