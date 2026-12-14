import { describe, expect, it } from 'vitest'
import {
  allocationByType,
  costBasis,
  formatAllocationPct,
  formatGainLoss,
  formatGainLossPct,
  gainLoss,
  gainLossPct,
  gainLossTrend,
  largestRemainderPct,
  marketValue,
  portfolioSummary,
  POSITION_SORT_OPTIONS,
  sortPositions,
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

  describe('ordre de les posicions (US8.3)', () => {
    // Valor: 100, 900 i 90 €. Guany: +20, −100 i 0 €
    const list = [
      { name: 'Banco Santander', units: '10', avg_price: '8', price: '10' },
      { name: 'Àmbit Energia', units: '9', avg_price: '111.111111', price: '100' },
      { name: 'Zeta', units: '1', avg_price: '90', price: '90' },
    ]
    const names = (criterion, direction) => sortPositions(list, criterion, direction).map((p) => p.name)

    it.each([
      ['value', 'desc', ['Àmbit Energia', 'Banco Santander', 'Zeta']],
      ['value', 'asc', ['Zeta', 'Banco Santander', 'Àmbit Energia']],
      ['result', 'desc', ['Banco Santander', 'Zeta', 'Àmbit Energia']],
      ['result', 'asc', ['Àmbit Energia', 'Zeta', 'Banco Santander']],
      // En català la "À" s'ordena com una "A", i no després de la "Z"
      ['name', 'asc', ['Àmbit Energia', 'Banco Santander', 'Zeta']],
      ['name', 'desc', ['Zeta', 'Banco Santander', 'Àmbit Energia']],
    ])('ordena per %s en sentit %s', (criterion, direction, expected) => {
      expect(names(criterion, direction)).toEqual(expected)
    })

    it('no toca la llista original', () => {
      sortPositions(list, 'name', 'asc')
      expect(list.map((p) => p.name)).toEqual(['Banco Santander', 'Àmbit Energia', 'Zeta'])
    })

    it('el selector ofereix els tres criteris en els dos sentits', () => {
      expect(POSITION_SORT_OPTIONS.map((option) => option.value).sort()).toEqual([
        'name-asc', 'name-desc', 'result-asc', 'result-desc', 'value-asc', 'value-desc',
      ])
    })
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

describe('distribució per tipus (US8.7)', () => {
  const position = (type, units, price) => ({ type, units, avg_price: '1', price })

  it('agrupa el valor de mercat per tipus, en l\'ordre Accions, ETF i Cripto', () => {
    const allocation = allocationByType([
      position('cripto', 1, '250.00'),
      position('accio', 3, '150.00'),
      position('etf', 2, '50.00'),
      position('accio', 1, '50.00'),
    ])

    // Accions 500 €, ETF 100 €, Cripto 250 € → 850 €
    expect(allocation).toEqual([
      { type: 'accio', label: 'Accions', value: 500, pct: 58.8 },
      { type: 'etf', label: 'ETF', value: 100, pct: 11.8 },
      { type: 'cripto', label: 'Cripto', value: 250, pct: 29.4 },
    ])
  })

  it('amb un sol tipus és el 100 % i els tipus sense posicions no hi surten', () => {
    expect(allocationByType([position('etf', 2, '95.10'), position('etf', 1, '10')])).toEqual([
      { type: 'etf', label: 'ETF', value: 200.2, pct: 100 },
    ])
  })

  it('sense posicions no hi ha distribució', () => {
    expect(allocationByType([])).toEqual([])
  })

  it('suma el valor de cada posició ja arrodonit al cèntim, com la llista', () => {
    // 10,006 € es mostra com 10,01 € a la llista: el tipus en val 20,02 €
    const [stocks] = allocationByType([position('accio', 1, '10.006'), position('accio', 1, '10.006')])
    expect(stocks.value).toBe(20.02)
  })

  it('tres tipus iguals sumen 100,0 % i no 99,9 %', () => {
    // 33,333… cadascun: tallats donen 99,9 i la dècima que falta va al primer amb el residu més gran
    expect(largestRemainderPct([1, 1, 1])).toEqual([33.4, 33.3, 33.3])
  })

  it('reparteix les dècimes que falten als residus més grans', () => {
    // 1/7, 2/7 i 4/7: 14,285… 28,571… 57,142… → tallats sumen 99,8 i les dues dècimes van als residus més grans
    const pcts = largestRemainderPct([1, 2, 4])
    expect(pcts).toEqual([14.3, 28.6, 57.1])
    expect(pcts.reduce((sum, pct) => sum + pct, 0)).toBeCloseTo(100, 10)
  })

  it('sense valor total tots els percentatges són 0', () => {
    expect(largestRemainderPct([0, 0])).toEqual([0, 0])
  })

  it('mostra el percentatge amb un decimal', () => {
    expect(plain(formatAllocationPct(58.8))).toBe('58,8 %')
    expect(plain(formatAllocationPct(100))).toBe('100,0 %')
  })
})
