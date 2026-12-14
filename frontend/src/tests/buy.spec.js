import { describe, it, expect } from 'vitest'
import {
  AMOUNT_DECIMALS_ERROR,
  AMOUNT_FORMAT_ERROR,
  AMOUNT_REQUIRED_ERROR,
  MIN_AMOUNT_ERROR,
  UNITS_DECIMALS_ERROR,
  UNITS_FORMAT_ERROR,
  UNITS_REQUIRED_ERROR,
  amountError,
  amountText,
  buyQuote,
  buyQuoteForAmount,
  commissionCents,
  parseAmountCents,
  parseUnits,
  unitsAmountCents,
  unitsError,
  unitsForAmount,
} from '../utils/buy'

// Unitats en enter escalat (10^-8): 3 unitats són 300000000n
const u = (units) => BigInt(Math.round(units * 1e8))

describe('parseUnits', () => {
  it('accepta enters i fins a 8 decimals, amb coma o punt i espais als extrems', () => {
    expect(parseUnits('3')).toBe(300_000_000n)
    expect(parseUnits(' 12 ')).toBe(1_200_000_000n)
    expect(parseUnits('0,0125')).toBe(1_250_000n)
    expect(parseUnits('2.5')).toBe(250_000_000n)
    expect(parseUnits('0,00000001')).toBe(1n)
  })

  it('rebutja més de 8 decimals, zero, negatius i text', () => {
    for (const text of ['0,000000001', '0', '0,00', '-2', 'abc', '1,', ',5', '1.2.3', '', null, undefined]) {
      expect(parseUnits(text)).toBeNull()
    }
  })

  it('no perd precisió amb quantitats grans', () => {
    expect(parseUnits('99999999999,99999999')).toBe(9_999_999_999_999_999_999n)
  })
})

describe('unitsError', () => {
  it('demana les unitats si el camp és buit', () => {
    expect(unitsError('')).toBe(UNITS_REQUIRED_ERROR)
    expect(unitsError('   ')).toBe(UNITS_REQUIRED_ERROR)
  })

  it('avisa dels decimals de més amb el text del backend', () => {
    expect(unitsError('0,123456789')).toBe(UNITS_DECIMALS_ERROR)
    expect(UNITS_DECIMALS_ERROR).toBe('Les unitats admeten 8 decimals com a màxim.')
  })

  it('avisa del format si no és un nombre positiu', () => {
    expect(unitsError('0')).toBe(UNITS_FORMAT_ERROR)
    expect(unitsError('-1')).toBe(UNITS_FORMAT_ERROR)
    expect(unitsError('abc')).toBe(UNITS_FORMAT_ERROR)
  })

  it('no retorna cap error amb unitats vàlides', () => {
    expect(unitsError('4')).toBe('')
    expect(unitsError('0,0125')).toBe('')
  })
})

describe('parseAmountCents i amountError', () => {
  it("passa l'import a cèntims, amb coma o punt", () => {
    expect(parseAmountCents('50')).toBe(5000)
    expect(parseAmountCents('50,5')).toBe(5050)
    expect(parseAmountCents('0.99')).toBe(99)
    expect(parseAmountCents('1,234')).toBeNull()
    expect(parseAmountCents('0')).toBeNull()
  })

  it("demana l'import, en comprova el format i els decimals", () => {
    expect(amountError('')).toBe(AMOUNT_REQUIRED_ERROR)
    expect(amountError('abc')).toBe(AMOUNT_FORMAT_ERROR)
    expect(amountError('0')).toBe(AMOUNT_FORMAT_ERROR)
    expect(amountError('10,555')).toBe(AMOUNT_DECIMALS_ERROR)
  })

  it("l'import mínim és d'1 €", () => {
    expect(amountError('0,50')).toBe(MIN_AMOUNT_ERROR)
    expect(amountError('0,99')).toBe(MIN_AMOUNT_ERROR)
    expect(amountError('1')).toBe('')
    expect(MIN_AMOUNT_ERROR).toBe("L'import mínim és d'1 €.")
  })

  it("s'envia al backend amb punt i dos decimals", () => {
    expect(amountText(5000)).toBe('50.00')
    expect(amountText(5050)).toBe('50.50')
  })
})

// Mateixa regla que buy_asset: least(ceil(cost) / 100, 1.00), amb el cost en euros
describe('commissionCents', () => {
  it("és l'1% del cost arrodonit a l'alça al cèntim", () => {
    expect(commissionCents(1000)).toBe(10) // 10 € -> 0,10 €
    expect(commissionCents(1050)).toBe(11) // 10,50 € -> 0,105 € -> 0,11 €
    expect(commissionCents(1)).toBe(1) // 0,01 € -> 0,0001 € -> 0,01 €
  })

  it('com a màxim és 1 €', () => {
    expect(commissionCents(10000)).toBe(100) // 100 € -> 1 € just
    expect(commissionCents(10001)).toBe(100)
    expect(commissionCents(500000)).toBe(100)
  })
})

describe('unitsAmountCents i unitsForAmount', () => {
  it("l'import és round(unitats × preu, 2), com el numeric(14, 2) del backend", () => {
    expect(unitsAmountCents(u(0.0125), '81245.30')).toBe(101557) // 1.015,56625 € -> 1.015,57 €
    expect(unitsAmountCents(u(3), '10.10')).toBe(3030)
    expect(unitsAmountCents(u(0.23489617), '212.86')).toBe(5000) // 49,99999875 € -> 50,00 €
  })

  it('les unitats són trunc(import / preu, 8)', () => {
    expect(unitsForAmount(5000, '212.86')).toBe(23_489_617n) // 0,234896176… -> 0,23489617
    expect(unitsForAmount(100, '81245.30')).toBe(1230n) // 0,0000123085… -> 0,0000123
    expect(unitsForAmount(1000, '10')).toBe(100_000_000n)
  })
})

describe('buyQuote', () => {
  it('calcula el cost, la comissió, el total i el saldo restant', () => {
    expect(buyQuote(u(3), 10.1, 100)).toEqual({
      units: u(3),
      cost: 30.3,
      commission: 0.31,
      total: 30.61,
      remaining: 69.39,
      enough: true,
      missing: null,
      belowMinimum: false,
    })
  })

  it('accepta el preu i el saldo com a text (numeric de PostgREST)', () => {
    const quote = buyQuote(u(2), '150.25', '500.00')

    expect(quote.cost).toBe(300.5)
    expect(quote.commission).toBe(1)
    expect(quote.total).toBe(301.5)
    expect(quote.remaining).toBe(198.5)
  })

  it('amb el saldo just, hi ha prou i el restant és 0', () => {
    const quote = buyQuote(u(1), 10, 10.1)

    expect(quote.remaining).toBe(0)
    expect(quote.enough).toBe(true)
    expect(quote.missing).toBeNull()
  })

  it('sense saldo suficient diu quant falta', () => {
    const quote = buyQuote(u(1), 10, 5)

    expect(quote.enough).toBe(false)
    expect(quote.missing).toBe(5.1)
  })

  it('amb el saldo desconegut no bloqueja: ho decideix el backend', () => {
    const quote = buyQuote(u(1), 10)

    expect(quote.remaining).toBeNull()
    expect(quote.enough).toBe(true)
    expect(quote.missing).toBeNull()
  })

  it("avisa si l'import no arriba a 1 €", () => {
    expect(buyQuote(u(0.001), '212.86').belowMinimum).toBe(true) // 0,21 €
    expect(buyQuote(u(0.01), '100').belowMinimum).toBe(false) // 1,00 € just
  })
})

describe('buyQuoteForAmount', () => {
  it('50 € d\'AAPL a 212,86 €: 0,23489617 unitats, 50 € + 0,50 € de comissió (mock del PO)', () => {
    expect(buyQuoteForAmount(5000, '212.86', 1250)).toEqual({
      units: 23_489_617n,
      cost: 50,
      commission: 0.5,
      total: 50.5,
      remaining: 1199.5,
      enough: true,
      missing: null,
      belowMinimum: false,
    })
  })

  it("pel truncament, l'import pot quedar un cèntim per sota del demanat", () => {
    // 10 € a 3 €: 3,33333333 unitats valen 9,99999999 € -> 10,00 €
    expect(buyQuoteForAmount(1000, '3').cost).toBe(10)
    // 1 € a 700.000 €: 0,00000142 unitats valen 0,994 € -> 0,99 €, per sota del mínim
    const quote = buyQuoteForAmount(100, '700000')
    expect(quote.units).toBe(142n)
    expect(quote.cost).toBe(0.99)
    expect(quote.belowMinimum).toBe(true)
  })
})
