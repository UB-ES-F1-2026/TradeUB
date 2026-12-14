import { describe, it, expect } from 'vitest'
import {
  appendLivePoint,
  assetPricesPath,
  formatPeriodChange,
  formatPointDate,
  periodChange,
  toChartPoints,
} from '../utils/priceChart'

// Intl separa la xifra i el símbol amb un espai no separable: es normalitza per comparar
const plain = (text) => text.replace(/\s/g, ' ')

// 11:37 UTC són les 12:37 a Madrid
const SERIES = [
  { at: '2026-12-04T11:36:00+00:00', price: 210 },
  { at: '2026-12-04T11:37:00+00:00', price: 212 },
]
const OPEN = { price: '213.50', price_at: '2026-12-04T11:37:30+00:00', market_open: true }

describe('assetPricesPath', () => {
  it('demana el rang triat de l\'actiu', () => {
    expect(assetPricesPath('AAPL', '1S')).toBe('/assets/AAPL/prices?range=1S')
  })
})

describe('toChartPoints', () => {
  it('passa els preus a número i descarta els punts sense preu o sense hora', () => {
    const points = toChartPoints([
      { at: '2026-12-04T11:36:00+00:00', price: '210.50' },
      { at: '2026-12-04T11:37:00+00:00', price: null },
      { at: null, price: '1' },
    ])

    expect(points).toEqual([{ at: '2026-12-04T11:36:00+00:00', price: 210.5 }])
  })

  it('sense punts torna una llista buida', () => {
    expect(toChartPoints(undefined)).toEqual([])
  })
})

describe('periodChange', () => {
  it('és l\'últim preu menys la referència, en € i en %', () => {
    const change = periodChange(SERIES, '200.00')

    expect(change.amount).toBe(12)
    expect(change.pct).toBeCloseTo(6)
    expect(change.trend).toBe('up')
  })

  it('si el preu ha baixat, la variació és negativa i vermella', () => {
    const change = periodChange(SERIES, 220)

    expect(change.amount).toBe(-8)
    expect(change.trend).toBe('down')
  })

  it('sense canvi és neutra', () => {
    expect(periodChange(SERIES, 212).trend).toBe('flat')
  })

  it('sense punts o sense referència no hi ha variació', () => {
    expect(periodChange([], 200)).toBeNull()
    expect(periodChange(SERIES, null)).toBeNull()
  })
})

describe('formatPeriodChange', () => {
  it('mostra l\'import i el % amb el mateix signe', () => {
    expect(plain(formatPeriodChange(periodChange(SERIES, 200)))).toBe('+12,00 € (+6,00 %)')
    expect(plain(formatPeriodChange(periodChange(SERIES, 220)))).toBe('−8,00 € (−3,64 %)')
    expect(plain(formatPeriodChange(periodChange(SERIES, 212)))).toBe('0,00 € (0,00 %)')
  })

  it('sense variació no mostra res', () => {
    expect(formatPeriodChange(null)).toBe('')
  })
})

describe('appendLivePoint', () => {
  it('un preu del mateix minut que l\'últim punt el substitueix', () => {
    const points = appendLivePoint(SERIES, OPEN, '1D')

    expect(points).toEqual([SERIES[0], { at: OPEN.price_at, price: 213.5 }])
  })

  it('un preu d\'un minut nou hi afegeix un punt', () => {
    const next = { ...OPEN, price_at: '2026-12-04T11:38:01+00:00' }
    const points = appendLivePoint(SERIES, next, '1D')

    expect(points).toHaveLength(3)
    expect(points.at(-1)).toEqual({ at: next.price_at, price: 213.5 })
  })

  it('amb el mercat tancat no hi afegeix res', () => {
    expect(appendLivePoint(SERIES, { ...OPEN, market_open: false }, '1D')).toBe(SERIES)
  })

  it('als rangs que no són 1D no hi afegeix res', () => {
    expect(appendLivePoint(SERIES, OPEN, '1S')).toBe(SERIES)
  })

  it('un preu igual o més antic que l\'últim punt no hi fa res', () => {
    expect(appendLivePoint(SERIES, { ...OPEN, price_at: SERIES[1].at }, '1D')).toBe(SERIES)
    expect(appendLivePoint(SERIES, { ...OPEN, price_at: '2026-12-04T11:30:00+00:00' }, '1D')).toBe(SERIES)
  })

  it('sense preu no hi afegeix res i sense punts comença la sèrie', () => {
    expect(appendLivePoint(SERIES, { ...OPEN, price: null }, '1D')).toBe(SERIES)
    expect(appendLivePoint([], OPEN, '1D')).toEqual([{ at: OPEN.price_at, price: 213.5 }])
  })
})

describe('formatPointDate', () => {
  it('mostra la data i l\'hora de Madrid', () => {
    expect(formatPointDate('2026-12-04T11:37:00+00:00', '1D')).toBe('04/12/2026 · 12:37')
  })

  it('a 1A només mostra la data', () => {
    expect(formatPointDate('2026-12-04T21:59:59+00:00', '1A')).toBe('04/12/2026')
  })
})
