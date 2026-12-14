import { describe, it, expect } from 'vitest'
import {
  MAX_RECENT_SEARCHES,
  addRecentSearch,
  MAX_FEATURED,
  featuredAssets,
  ALL_ASSET_TYPES,
  assetTypeLabel,
  assetsSearchPath,
  dailyChangeTrend,
  formatCloseTime,
  formatPrice,
  formatDailyChange,
  filterAssetsByType,
  formatPriceTime,
} from '../utils/assets'

describe('assetsSearchPath', () => {
  it('sense text o amb menys de 2 caràcters demana tot el catàleg', () => {
    expect(assetsSearchPath('')).toBe('/assets')
    expect(assetsSearchPath('   ')).toBe('/assets')
    expect(assetsSearchPath(' a ')).toBe('/assets')
  })

  it('a partir de 2 caràcters envia el text net i codificat', () => {
    expect(assetsSearchPath(' ap ')).toBe('/assets?q=ap')
    expect(assetsSearchPath('Johnson & Johnson')).toBe('/assets?q=Johnson%20%26%20Johnson')
  })
})

describe('assetTypeLabel', () => {
  it('tradueix els tipus del catàleg', () => {
    expect(assetTypeLabel('accio')).toBe('Acció')
    expect(assetTypeLabel('etf')).toBe('ETF')
    expect(assetTypeLabel('cripto')).toBe('Cripto')
  })

  it('deixa igual un tipus desconegut', () => {
    expect(assetTypeLabel('bo')).toBe('bo')
  })
})

describe('formatDailyChange', () => {
  // Intl posa un espai no separable abans del %
  const format = (pct) => formatDailyChange(pct).replace(/\s/g, ' ')

  it('mostra el signe i dos decimals en format català', () => {
    expect(format(0.85)).toBe('+0,85 %')
    expect(format(-1.08)).toBe('−1,08 %')
    expect(format(0)).toBe('0,00 %')
  })

  it('accepta la variació com a text', () => {
    expect(format('2.47')).toBe('+2,47 %')
  })

  it('sense dada mostra "No disponible"', () => {
    expect(formatDailyChange(null)).toBe('No disponible')
  })
})

describe('formatPrice', () => {
  it('mostra el preu en euros amb dos decimals', () => {
    expect(formatPrice(212.4).replace(/\s/g, ' ')).toBe('212,40 €')
    expect(formatPrice('4.31').replace(/\s/g, ' ')).toBe('4,31 €')
  })

  it('sense dada mostra "No disponible"', () => {
    expect(formatPrice(null)).toBe('No disponible')
  })
})

describe('formatPriceTime', () => {
  it("mostra l'hora del preu a Madrid, amb els segons", () => {
    // Hivern: Madrid és UTC+1
    expect(formatPriceTime('2026-11-30T11:37:05+00:00')).toBe('12:37:05')
    // Estiu: UTC+2
    expect(formatPriceTime('2026-07-01T05:30:00Z')).toBe('07:30:00')
  })

  it('sense dada mostra "No disponible"', () => {
    expect(formatPriceTime(null)).toBe('No disponible')
    expect(formatPriceTime('no és una data')).toBe('No disponible')
  })
})

describe('formatCloseTime', () => {
  it("amb l'últim segon de la sessió (22:59:59) mostra l'hora del tancament", () => {
    expect(formatCloseTime('2026-11-27T21:59:59+00:00')).toBe('23:00')
  })

  it('sense dada mostra "No disponible"', () => {
    expect(formatCloseTime(null)).toBe('No disponible')
  })
})

describe('dailyChangeTrend', () => {
  it('diu si la variació puja, baixa o no canvia', () => {
    expect(dailyChangeTrend(0.85)).toBe('up')
    expect(dailyChangeTrend(-0.01)).toBe('down')
    expect(dailyChangeTrend(0)).toBe('flat')
    expect(dailyChangeTrend('0.00')).toBe('flat')
    expect(dailyChangeTrend(null)).toBe('flat')
  })
})

// US5.2: el filtre per tipus es combina amb la cerca, que ja ha fet el backend
describe('filterAssetsByType', () => {
  const ASSETS = [
    { ticker: 'AAPL', type: 'accio' },
    { ticker: 'IWDA', type: 'etf' },
    { ticker: 'BTC', type: 'cripto' },
    { ticker: 'TEF', type: 'accio' },
  ]

  it("\"Tots\" no filtra i manté l'ordre", () => {
    expect(filterAssetsByType(ASSETS, ALL_ASSET_TYPES)).toEqual(ASSETS)
  })

  it('deixa només els actius del tipus triat, en el mateix ordre', () => {
    expect(filterAssetsByType(ASSETS, 'accio').map((a) => a.ticker)).toEqual(['AAPL', 'TEF'])
    expect(filterAssetsByType(ASSETS, 'etf').map((a) => a.ticker)).toEqual(['IWDA'])
    expect(filterAssetsByType(ASSETS, 'cripto').map((a) => a.ticker)).toEqual(['BTC'])
  })

  it('sense cap actiu del tipus retorna una llista buida', () => {
    expect(filterAssetsByType([ASSETS[0]], 'etf')).toEqual([])
  })
})

describe('featuredAssets', () => {
  const asset = (ticker) => ({ ticker })

  it("retorna els actius de la llista de tickers, en l'ordre de la llista", () => {
    expect(featuredAssets([asset('A'), asset('B'), asset('C')], ['C', 'X', 'A'])).toEqual([asset('C'), asset('A')])
  })

  it('en retorna com a màxim 10', () => {
    const tickers = Array.from({ length: 15 }, (_, i) => `T${i}`)
    expect(featuredAssets(tickers.map(asset), tickers)).toHaveLength(MAX_FEATURED)
    expect(MAX_FEATURED).toBe(10)
  })
})

describe('addRecentSearch', () => {
  it('afegeix la cerca al principi, sense els espais dels extrems', () => {
    expect(addRecentSearch(['btc'], '  apple ')).toEqual(['apple', 'btc'])
  })

  it('amb menys de 2 caràcters no desa res', () => {
    expect(addRecentSearch(['btc'], ' a ')).toEqual(['btc'])
    expect(addRecentSearch(['btc'], '')).toEqual(['btc'])
  })

  it('no repeteix una cerca, encara que canviïn les majúscules: la puja al principi', () => {
    expect(addRecentSearch(['btc', 'Apple', 'eth'], 'APPLE ')).toEqual(['APPLE', 'btc', 'eth'])
  })

  it('en guarda com a màxim 10 i descarta la més antiga', () => {
    const searches = Array.from({ length: MAX_RECENT_SEARCHES }, (_, i) => `cerca ${i}`)
    const next = addRecentSearch(searches, 'nova')
    expect(next).toHaveLength(10)
    expect(next[0]).toBe('nova')
    expect(next).not.toContain('cerca 9')
  })
})
