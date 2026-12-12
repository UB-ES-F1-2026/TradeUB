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

// --- Ordre de les posicions (US8.3) ---------------------------------------------------------------------------
// Opcions del selector «Ordena per»: cada valor és "criteri-sentit"
export const POSITION_SORT_OPTIONS = [
  { value: 'value-desc', label: 'Valor de mercat: de més a menys' },
  { value: 'value-asc', label: 'Valor de mercat: de menys a més' },
  { value: 'result-desc', label: 'Guany o pèrdua (€): de més a menys' },
  { value: 'result-asc', label: 'Guany o pèrdua (€): de menys a més' },
  { value: 'name-asc', label: 'Nom: A-Z' },
  { value: 'name-desc', label: 'Nom: Z-A' },
]
export const DEFAULT_POSITION_SORT = 'value-desc'

// Comparació de cada criteri en sentit ascendent
const COMPARE_POSITIONS = {
  value: (a, b) => marketValue(a) - marketValue(b),
  result: (a, b) => gainLoss(a) - gainLoss(b),
  name: (a, b) => a.name.localeCompare(b.name, 'ca'),
}

// Ordena per criteri ('value', 'result' o 'name') i sentit ('asc' o 'desc'), sense tocar la llista original
export function sortPositions(positions, criterion, direction) {
  const compare = COMPARE_POSITIONS[criterion]
  return [...positions].sort((a, b) => (direction === 'asc' ? compare(a, b) : compare(b, a)))
}

// Resum de la Cartera (US8.1). Cada total suma els imports de les posicions ja arrodonits al cèntim, perquè quadri amb
// la llista; el % es calcula sobre aquests totals
export function portfolioSummary(positions) {
  const total = (amountOf) => toCents(positions.reduce((sum, position) => sum + toCents(amountOf(position)), 0))
  const invested = total(costBasis)
  const amount = total(gainLoss)
  return { value: total(marketValue), invested, amount, pct: invested ? (amount / invested) * 100 : 0 }
}

// --- Distribució per tipus d'actiu (US8.7) --------------------------------------------------------------------
// Ordre fix de la llegenda i nom de cada tipus en plural
export const ALLOCATION_TYPES = ['accio', 'etf', 'cripto']
export const ALLOCATION_LABELS = { accio: 'Accions', etf: 'ETF', cripto: 'Cripto' }

// Arrodoneix els percentatges de `values` a `decimals` decimals pel mètode del residu més gran: cada valor es talla
// cap avall i les unitats que falten per arribar a 100 es reparteixen entre els residus més grans. Així sumen
// sempre 100 (C2). Amb tot a 0 no hi ha percentatges: tot és 0
export function largestRemainderPct(values, decimals = 1) {
  const total = values.reduce((sum, value) => sum + value, 0)
  if (!(total > 0)) return values.map(() => 0)
  const scale = 10 ** decimals
  const exact = values.map((value) => (value / total) * 100 * scale)
  const floors = exact.map(Math.floor)
  let missing = 100 * scale - floors.reduce((sum, value) => sum + value, 0)
  // Residus de més gran a més petit; amb empat, l'ordre original
  const order = exact.map((value, index) => ({ index, rest: value - floors[index] })).sort((a, b) => b.rest - a.rest)
  for (const { index } of order) {
    if (missing <= 0) break
    floors[index] += 1
    missing -= 1
  }
  return floors.map((value) => value / scale)
}

// Pes de cada tipus sobre el valor de mercat de les posicions, sense l'efectiu. El valor de cada tipus suma els de les
// posicions ja arrodonits al cèntim, com la llista i el resum. Els tipus sense valor no hi surten
// → [{ type, label, value, pct }] en l'ordre d'ALLOCATION_TYPES
export function allocationByType(positions) {
  const byType = new Map(ALLOCATION_TYPES.map((type) => [type, 0]))
  for (const position of positions) {
    if (!byType.has(position.type)) continue
    byType.set(position.type, byType.get(position.type) + toCents(marketValue(position)))
  }
  const groups = ALLOCATION_TYPES.map((type) => ({ type, label: ALLOCATION_LABELS[type], value: toCents(byType.get(type)) }))
    .filter((group) => group.value > 0)
  const pcts = largestRemainderPct(groups.map((group) => group.value))
  return groups.map((group, index) => ({ ...group, pct: pcts[index] }))
}

// Percentatge de la distribució, amb un decimal: 62.5 → "62,5 %"
export function formatAllocationPct(pct) {
  return new Intl.NumberFormat('ca-ES', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    pct / 100,
  )
}
