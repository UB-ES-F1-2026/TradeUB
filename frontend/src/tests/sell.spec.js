import { describe, it, expect } from 'vitest'
import { AMOUNT_DECIMALS_ERROR, MIN_AMOUNT_ERROR, UNITS_DECIMALS_ERROR, UNITS_FORMAT_ERROR } from '../utils/buy'
import {
  SELL_AMOUNT_REQUIRED_ERROR,
  SELL_INSUFFICIENT_UNITS_ERROR,
  SELL_NET_ERROR,
  SELL_UNITS_REQUIRED_ERROR,
  sellAmountError,
  sellQuote,
  sellQuoteError,
  sellQuoteForAmount,
  sellUnitsError,
} from '../utils/sell'

// Unitats en enter escalat (10^-8): 3 unitats són 300000000n
const u = (units) => BigInt(Math.round(units * 1e8))

describe('sellUnitsError', () => {
  it('demana les unitats si el camp és buit', () => {
    expect(sellUnitsError('', u(3))).toBe(SELL_UNITS_REQUIRED_ERROR)
    expect(sellUnitsError('  ', u(3))).toBe(SELL_UNITS_REQUIRED_ERROR)
  })

  it('admet fins a 8 decimals positius', () => {
    for (const text of ['0', '-2', 'abc']) {
      expect(sellUnitsError(text, u(3))).toBe(UNITS_FORMAT_ERROR)
    }
    expect(sellUnitsError('0,000000001', u(3))).toBe(UNITS_DECIMALS_ERROR)
  })

  it('no deixa vendre més unitats de les lliures', () => {
    expect(sellUnitsError('4', u(3))).toBe(SELL_INSUFFICIENT_UNITS_ERROR)
    expect(sellUnitsError('0,01250001', u(0.0125))).toBe(SELL_INSUFFICIENT_UNITS_ERROR)
    expect(sellUnitsError('1', 0n)).toBe(SELL_INSUFFICIENT_UNITS_ERROR)
  })

  it('accepta fins a totes les unitats lliures', () => {
    expect(sellUnitsError('1,5', u(3))).toBe('')
    expect(sellUnitsError('0,0125', u(0.0125))).toBe('')
  })
})

describe('sellAmountError', () => {
  it("demana l'import i en comprova el mínim i els decimals", () => {
    expect(sellAmountError('')).toBe(SELL_AMOUNT_REQUIRED_ERROR)
    expect(sellAmountError('0,5')).toBe(MIN_AMOUNT_ERROR)
    expect(sellAmountError('10,123')).toBe(AMOUNT_DECIMALS_ERROR)
    expect(sellAmountError('25')).toBe('')
  })
})

describe('sellQuote', () => {
  it("descompta la comissió de l'1%, arrodonida a l'alça, de l'import", () => {
    expect(sellQuote(u(3), 10.1)).toEqual({ units: u(3), amount: 30.3, commission: 0.31, net: 29.99 })
  })

  it('la comissió és com a màxim 1 €', () => {
    expect(sellQuote(u(1), '212.40')).toEqual({ units: u(1), amount: 212.4, commission: 1, net: 211.4 })
  })

  it('calcula en enters, sense errors de coma flotant', () => {
    expect(sellQuote(u(3), '0.10')).toEqual({ units: u(3), amount: 0.3, commission: 0.01, net: 0.29 })
  })

  it('0,0125 BTC a 81.245,30 €: 1.015,57 € − 1,00 € = 1.014,57 € (mock del PO)', () => {
    expect(sellQuote(u(0.0125), '81245.30')).toEqual({ units: u(0.0125), amount: 1015.57, commission: 1, net: 1014.57 })
  })
})

describe('sellQuoteForAmount', () => {
  it("ven trunc(import / preu, 8) unitats i en descompta la comissió (decisió del PO)", () => {
    const quote = sellQuoteForAmount(10000, '81245.30')

    expect(quote.units).toBe(123_084n) // 0,00123084 BTC
    expect(quote.amount).toBe(100) // 99,99996… €
    expect(quote.commission).toBe(1)
    expect(quote.net).toBe(99)
  })
})

describe('sellQuoteError', () => {
  it("no deixa vendre més de les lliures", () => {
    expect(sellQuoteError(sellQuote(u(2), '10'), u(1))).toBe(SELL_INSUFFICIENT_UNITS_ERROR)
  })

  it("amb menys d'1 €, només es pot vendre tot el que hi ha lliure", () => {
    expect(sellQuoteError(sellQuote(u(0.05), '10'), u(1))).toBe(MIN_AMOUNT_ERROR) // 0,50 €
    expect(sellQuoteError(sellQuote(u(0.05), '10'), u(0.05))).toBe('') // "Ven-ho tot"
  })

  it("l'import net ha de ser positiu, també amb \"Ven-ho tot\"", () => {
    expect(sellQuoteError(sellQuote(u(0.001), '10'), u(0.001))).toBe(SELL_NET_ERROR) // 0,01 € − 0,01 €
    expect(sellQuoteError(sellQuote(u(0.002), '10'), u(0.002))).toBe('') // 0,02 € − 0,01 €
  })
})
