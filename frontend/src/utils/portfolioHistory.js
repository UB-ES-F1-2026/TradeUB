import { portfolioSummary } from './portfolio'
import { toChartPoints } from './priceChart'

// Evolució del valor de la cartera (US8.6). Les dades surten de GET /account/portfolio-history?range= (#223):
// { points: [{ at, value }] }, del punt més antic al més nou, sense l'efectiu

export const PORTFOLIO_HISTORY_ERROR = "No s'ha pogut carregar l'evolució de la cartera. Torna-ho a provar."

export const portfolioHistoryPath = (range) => `/account/portfolio-history?range=${encodeURIComponent(range)}`

// PriceChart dibuixa punts { at, price }: el valor de la cartera hi va com a preu
export const toHistoryPoints = (points) => toChartPoints((points ?? []).map(({ at, value }) => ({ at, price: value })))

// "Valor total" de la cartera (US8.1) com a cotització en directe, per afegir-lo al gràfic amb appendLivePoint. L'hora
// és la de l'últim preu dels mercats oberts; si són tots tancats, el valor no es mou i no hi ha cotització (null)
export function livePortfolioQuote(positions) {
  const times = positions.filter((p) => p.market_open === true && p.price_at).map((p) => p.price_at)
  if (!times.length) return null
  const priceAt = times.reduce((last, at) => (Date.parse(at) > Date.parse(last) ? at : last))
  return { price: portfolioSummary(positions).value, price_at: priceAt, market_open: true }
}
