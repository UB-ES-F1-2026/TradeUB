import { describe, expect, it } from 'vitest'
import {
  costBasis,
  formatGainLoss,
  formatGainLossPct,
  gainLoss,
  gainLossPct,
  gainLossTrend,
  marketValue,
  sortByMarketValue,
} from '../utils/portfolio'

// Els imports arriben del backend com a text
const apple = { asset_id: 7, units: 3, avg_price: '150.000000', price: '182.40' }

// Intl posa un espai dur abans del símbol de l'euro
const plain = (text) => text.replace(/\s/g, ' ')

describe('utils/portfolio', () => {
  it('calcula el valor de mercat, el cost i el guany a partir dels imports en text', () => {
    expect(marketValue(apple)).toBeCloseTo(547.2)
    expect(costBasis(apple)).toBeCloseTo(450)
    expect(gainLoss(apple)).toBeCloseTo(97.2)
    expect(gainLossPct(apple)).toBeCloseTo(21.6)
  })

  it('ordena de més valor de mercat a menys sense tocar la llista original', () => {
    const small = { asset_id: 1, units: 1, avg_price: '10', price: '10' }
    const big = { asset_id: 2, units: 10, avg_price: '10', price: '10' }
    const list = [small, apple, big]

    expect(sortByMarketValue(list).map((p) => p.asset_id)).toEqual([7, 2, 1])
    expect(list.map((p) => p.asset_id)).toEqual([1, 7, 2])
  })

  it('posa + per al guany i − (signe menys) per a la pèrdua', () => {
    expect(plain(formatGainLoss(97.2))).toBe('+97,20 €')
    expect(plain(formatGainLoss(-3))).toBe('−3,00 €')
    expect(plain(formatGainLossPct(21.6, 97.2))).toBe('+21,60 %')
    expect(plain(formatGainLossPct(-2, -3))).toBe('−2,00 %')
  })

  it('decideix el signe amb l\'import arrodonit al cèntim: mai "−0,00 €"', () => {
    expect(gainLossTrend(-0.004)).toBe('flat')
    expect(plain(formatGainLoss(-0.004))).toBe('0,00 €')
    expect(plain(formatGainLossPct(-0.0001, -0.004))).toBe('0,00 %')
    expect(gainLossTrend(0.005)).toBe('up')
    expect(gainLossTrend(-0.006)).toBe('down')
  })

  it('una posició sense cost dona 0 %', () => {
    expect(gainLossPct({ units: 0, avg_price: '10', price: '12' })).toBe(0)
  })
})
