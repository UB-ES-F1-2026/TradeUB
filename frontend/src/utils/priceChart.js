import { formatGainLoss, formatGainLossPct, gainLossTrend } from './portfolio'

// Gràfic del preu d'un actiu (US10.2). Les dades surten de GET /assets/{ticker}/prices?range= (#206):
// { range, market_open, reference_price, points: [{ at, price }] }, del punt més antic al més nou

export const PRICES_LOAD_ERROR = "No s'ha pogut carregar l'històric de preus. Torna-ho a provar."
export const NO_PRICES = 'No hi ha preus per a aquest període.'

// Rangs del gràfic. 1D és el de per defecte
export const DEFAULT_PRICE_RANGE = '1D'
export const PRICE_RANGE_TABS = [
  { value: '1D', label: '1D' },
  { value: '1S', label: '1S' },
  { value: '1M', label: '1M' },
  { value: '1A', label: '1A' },
]

// Nom llarg de cada rang per al lector de pantalla
export const PRICE_RANGE_NAMES = { '1D': '1 dia', '1S': '1 setmana', '1M': '1 mes', '1A': '1 any' }

export function assetPricesPath(ticker, range) {
  return `/assets/${encodeURIComponent(ticker)}/prices?range=${encodeURIComponent(range)}`
}

const isMissing = (value) => value === null || value === undefined || value === ''

// Els preus poden arribar com a text (numeric de Postgres): aquí es passen a número i es descarten els punts buits
export function toChartPoints(points) {
  return (points ?? [])
    .filter((point) => !isMissing(point?.at) && !isMissing(point?.price) && Number.isFinite(Number(point.price)))
    .map((point) => ({ at: point.at, price: Number(point.price) }))
}

// Variació del període: últim preu − preu de referència, en € i en % sobre la referència. Sense punts o sense
// referència no n'hi ha (null)
export function periodChange(points, referencePrice) {
  const reference = Number(referencePrice)
  if (!points?.length || isMissing(referencePrice) || !Number.isFinite(reference)) return null
  const amount = points.at(-1).price - reference
  return { amount, pct: reference ? (amount / reference) * 100 : 0, trend: gainLossTrend(amount) }
}

// "+1,23 € (+0,58 %)" o "−4,10 € (−1,90 %)", amb el signe menys (−) i el mateix signe als dos imports
export function formatPeriodChange(change) {
  if (!change) return ''
  return `${formatGainLoss(change.amount)} (${formatGainLossPct(change.pct, change.amount)})`
}

const minuteOf = (at) => Math.floor(Date.parse(at) / 60000)

// Preu en directe (US5.6) dins del gràfic. Només a 1D i amb el mercat obert; els altres rangs no es mouen.
// La sèrie de 1D té un punt per minut: un preu del mateix minut que l'últim punt el substitueix (la línia acaba
// sempre al preu actual) i un preu d'un minut nou hi afegeix un punt. Un preu igual o més antic que l'últim no hi
// fa res. Torna una llista nova, o la mateixa si no hi ha canvis
export function appendLivePoint(points, quote, range) {
  if (range !== '1D' || quote?.market_open !== true) return points
  if (isMissing(quote.price) || isMissing(quote.price_at)) return points
  const price = Number(quote.price)
  const at = Date.parse(quote.price_at)
  if (!Number.isFinite(price) || Number.isNaN(at)) return points

  const point = { at: quote.price_at, price }
  const last = points.at(-1)
  if (!last) return [point]
  if (at <= Date.parse(last.at)) return points
  return minuteOf(quote.price_at) === minuteOf(last.at) ? [...points.slice(0, -1), point] : [...points, point]
}

// Les hores dels preus són les del mercat (hora de Madrid), com a la resta de l'app
const MARKET_TIME_ZONE = 'Europe/Madrid'

// Títol del tooltip: data i hora del punt ("05/12/2026 · 14:32"). A 1A hi ha un punt per dia, al tancament, i
// només es mostra la data
export function formatPointDate(at, range) {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('ca-ES', {
      timeZone: MARKET_TIME_ZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map(({ type, value }) => [type, value]),
  )
  const day = `${parts.day}/${parts.month}/${parts.year}`
  return range === '1A' ? day : `${day} · ${parts.hour}:${parts.minute}`
}
