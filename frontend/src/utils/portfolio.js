// Càlculs de la Cartera (US8.2) a partir de GET /account/positions. Els reutilitzen el resum (US8.1), la distribució
// (US8.7) i la fitxa (US10.1). Els imports arriben com a text; aquí es passen a número només per mostrar-los

// Arrodoneix al cèntim. El + 0 converteix -0 en 0
const toCents = (amount) => Math.round(amount * 100) / 100 + 0

export const marketValue = (position) => Number(position.units) * Number(position.price)

export const costBasis = (position) => Number(position.units) * Number(position.avg_price)

export const gainLoss = (position) => marketValue(position) - costBasis(position)

// Guany o pèrdua en % sobre el que va costar la posició (preu mitjà × unitats)
export function gainLossPct(position) {
  const cost = costBasis(position)
  return cost ? (gainLoss(position) / cost) * 100 : 0
}

// Signe i color es decideixen amb l'import ja arrodonit: 0,004 € és neutre, mai "−0,00 €"
export function gainLossTrend(amount) {
  const cents = toCents(amount)
  if (cents > 0) return 'up'
  if (cents < 0) return 'down'
  return 'flat'
}

// Signe menys (−) i no el guionet d'Intl, com formatDailyChange
const SIGN = { up: '+', down: '−', flat: '' }

// Guany o pèrdua en euros: 12.5 → "+12,50 €", -3 → "−3,00 €", 0.001 → "0,00 €"
export function formatGainLoss(amount) {
  const value = new Intl.NumberFormat('ca-ES', { style: 'currency', currency: 'EUR' }).format(Math.abs(toCents(amount)))
  return SIGN[gainLossTrend(amount)] + value
}

// Percentatge amb el signe de l'import en euros, perquè els dos no es contradiguin: "+4,17 %"
export function formatGainLossPct(pct, amount) {
  const value = new Intl.NumberFormat('ca-ES', {
    style: 'percent',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(pct) / 100)
  return SIGN[gainLossTrend(amount)] + value
}

// De més valor de mercat a menys, sense tocar la llista original
export const sortByMarketValue = (positions) => [...positions].sort((a, b) => marketValue(b) - marketValue(a))

// Resum de la Cartera (US8.1). Cada total suma els imports de les posicions ja arrodonits al cèntim, perquè quadri amb
// la llista; el % es calcula sobre aquests totals
export function portfolioSummary(positions) {
  const total = (amountOf) => toCents(positions.reduce((sum, position) => sum + toCents(amountOf(position)), 0))
  const invested = total(costBasis)
  const amount = total(gainLoss)
  return { value: total(marketValue), invested, amount, pct: invested ? (amount / invested) * 100 : 0 }
}
