import { describe, expect, it } from 'vitest'
import {
  costBasis,
  formatGainLoss,
  formatGainLossPct,
  gainLoss,
  gainLossPct,
  gainLossTrend,
  marketValue,
  portfolioSummary,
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

  it('el resum suma els imports de cada posició i calcula el % sobre l\'import invertit', () => {
    const world = { asset_id: 12, units: 10, avg_price: '90.000000', price: '95.10' }
    // Valor 547,20 + 951,00; invertit 450,00 + 900,00; guany 97,20 + 51,00 = 148,20 (10,98 % de 1.350,00)
    const summary = portfolioSummary([apple, world])
    expect(summary).toMatchObject({ value: 1498.2, invested: 1350, amount: 148.2 })
    expect(summary.pct).toBeCloseTo(10.9778)
  })

  it('el resum suma els imports ja arrodonits al cèntim, com la llista', () => {
    // Cada posició val 10,006 → 10,01 € a la llista; el total és 20,02 €, no 20,01 €
    const position = { units: 1, avg_price: '10.004', price: '10.006' }
    const summary = portfolioSummary([position, { ...position }])
    expect(summary.value).toBe(20.02)
    expect(summary.invested).toBe(20)
    // El guany de cada fila (0,002 €) es mostra com 0,00 €: el total també és 0,00 € i neutre
    expect(summary.amount).toBe(0)
    expect(summary.pct).toBe(0)
    expect(gainLossTrend(summary.amount)).toBe('flat')
    expect(plain(formatGainLoss(summary.amount))).toBe('0,00 €')
  })

  it('el resum sense posicions és 0', () => {
    expect(portfolioSummary([])).toEqual({ value: 0, invested: 0, amount: 0, pct: 0 })
  })
})
