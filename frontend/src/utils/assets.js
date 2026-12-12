import { formatCurrency } from './currency'

// Cerca d'actius del catàleg simulat (US5.1). Les dades surten de GET /assets
export const MIN_QUERY_LENGTH = 2
export const SEARCH_DELAY_MS = 300

export const ASSETS_LOAD_ERROR = "No s'ha pogut carregar el catàleg d'actius. Torna-ho a provar."
// Text literal del criteri d'acceptació de la US5.1
export const NO_ASSETS_FOUND = "No s'han trobat actius"

// Fitxa d'un actiu (US10.1): GET /assets/{ticker}. El 404 porta el text literal del criteri
export const ASSET_NOT_FOUND = "No s'ha trobat l'actiu."
export const ASSET_LOAD_ERROR = "No s'ha pogut carregar l'actiu. Torna-ho a provar."

// El backend desa el tipus com a 'accio', 'etf' o 'cripto' (US5.7); el text visible el posa el frontend
const ASSET_TYPE_LABELS = { accio: 'Acció', etf: 'ETF', cripto: 'Cripto' }

export function assetTypeLabel(type) {
  return ASSET_TYPE_LABELS[type] ?? type
}

// Pestanyes per tipus d'actiu (US5.2). "Tots" és la de per defecte i no filtra
export const ALL_ASSET_TYPES = 'tots'
export const ASSET_TYPE_TABS = [
  { value: ALL_ASSET_TYPES, label: 'Tots' },
  { value: 'accio', label: 'Accions' },
  { value: 'etf', label: 'ETF' },
  { value: 'cripto', label: 'Cripto' },
]

// El filtre per tipus es fa aquí i no al backend: el catàleg és petit, i així es combina amb la cerca (que sí fa el
// backend) sense tornar a demanar res en canviar de pestanya
export function filterAssetsByType(assets, type) {
  return type === ALL_ASSET_TYPES ? assets : assets.filter((asset) => asset.type === type)
}

// Text literal del criteri de la US5.3 quan falta una dada de la cotització
export const QUOTE_UNAVAILABLE = 'No disponible'

const isMissing = (value) => value === null || value === undefined || value === ''

// Preu de l'actiu en euros, amb dos decimals (US5.3, US5.6): 212.4 → "212,40 €". Els destacats (US5.5) diuen
// "Preu no disponible" quan falta
export function formatPrice(price, unavailable = QUOTE_UNAVAILABLE) {
  return isMissing(price) ? unavailable : formatCurrency(Number(price))
}

// Les hores dels preus són les del mercat (hora de Madrid), sigui on sigui l'usuari
const MARKET_TIME_ZONE = 'Europe/Madrid'

function formatTime(date, withSeconds) {
  return new Intl.DateTimeFormat('ca-ES', {
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
    hourCycle: 'h23',
    timeZone: MARKET_TIME_ZONE,
  }).format(date)
}

// Hora de l'última actualització del preu (US5.6), de price_at: "12:37:05"
export function formatPriceTime(priceAt) {
  const date = new Date(priceAt)
  return isMissing(priceAt) || Number.isNaN(date.getTime()) ? QUOTE_UNAVAILABLE : formatTime(date, true)
}

// Hora de tancament per a "Mercat tancat · 23:00". Amb el mercat tancat, price_at és l'últim segon de la sessió
// (22:59:59): el segon següent és l'hora en què ha tancat
export function formatCloseTime(priceAt) {
  const date = new Date(priceAt)
  if (isMissing(priceAt) || Number.isNaN(date.getTime())) return QUOTE_UNAVAILABLE
  return formatTime(new Date(date.getTime() + 1000), false)
}

// Variació diària (US5.3), que arriba en punts percentuals: 0.85 → "+0,85 %", -1.08 → "−1,08 %", 0 → "0,00 %".
// Intl posa un guionet com a signe negatiu; el criteri demana el signe menys (−)
export function formatDailyChange(pct) {
  if (isMissing(pct)) return QUOTE_UNAVAILABLE
  return new Intl.NumberFormat('ca-ES', {
    style: 'percent',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: 'exceptZero',
  }).format(Number(pct) / 100).replace('-', '−')
}

// Sentit de la variació per triar el color: puja en verd, baixa en vermell i sense canvis (o sense dada) en neutre
export function dailyChangeTrend(pct) {
  if (isMissing(pct)) return 'flat'
  const value = Number(pct)
  if (value > 0) return 'up'
  if (value < 0) return 'down'
  return 'flat'
}

// Ruta de la cerca. Amb menys de 2 caràcters el backend retorna tot el catàleg, així que no s'envia el text
export function assetsSearchPath(text) {
  const query = (text ?? '').trim()
  return query.length >= MIN_QUERY_LENGTH ? `/assets?q=${encodeURIComponent(query)}` : '/assets'
}

// Actius destacats amb el cercador buit (US5.5). La selecció i l'ordre són d'aquesta llista; els actius surten del
// catàleg de GET /assets. N'hi ha més de 10 perquè cada pestanya de tipus en tingui
export const FEATURED_TICKERS = ['AAPL', 'NVDA', 'BTC', 'MSFT', 'EUNL', 'TSLA', 'ETH', 'SXR8', 'ITX', 'SAN', 'AMZN', 'VWRL', 'SOL', 'SXRV', 'IBE']
export const MAX_FEATURED = 10
// Text literal del criteri de la US5.5
export const FEATURED_PRICE_UNAVAILABLE = 'Preu no disponible'

// Els destacats que hi ha a la llista d'actius, en l'ordre de tickers i com a màxim 10
export function featuredAssets(assets, tickers) {
  const byTicker = new Map(assets.map((asset) => [asset.ticker, asset]))
  return tickers.flatMap((ticker) => byTicker.get(ticker) ?? []).slice(0, MAX_FEATURED)
}

// Cerques recents (US5.4): els últims 10 textos confirmats, del més recent al més antic
export const MAX_RECENT_SEARCHES = 10

// Afegeix una cerca confirmada al principi. Amb menys de 2 caràcters no es desa; si ja hi era (sense comptar
// majúscules ni espais dels extrems), es puja al principi en lloc de repetir-la
export function addRecentSearch(searches, text) {
  const query = (text ?? '').trim()
  if (query.length < MIN_QUERY_LENGTH) return searches
  const key = query.toLowerCase()
  return [query, ...searches.filter((search) => search.toLowerCase() !== key)].slice(0, MAX_RECENT_SEARCHES)
}
