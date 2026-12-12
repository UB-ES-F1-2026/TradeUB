// Titulars simulats de l'actualitat del mercat (US17.2)

// Il·lustracions que té el frontend, una per sector (image_key de GET /assets/news). Són les mateixes que admet el
// check de la taula asset_news (supabase/migrations/20261202130000_asset_news.sql)
export const NEWS_ILLUSTRATIONS = [
  'tecnologia',
  'semiconductors',
  'consum',
  'banca',
  'energia',
  'telecomunicacions',
  'indexats',
  'cripto',
]

// Si arribés una clau desconeguda, la targeta no queda sense imatge: es fa servir la del mercat en general
export const DEFAULT_ILLUSTRATION = 'indexats'

export function newsIllustration(imageKey) {
  return NEWS_ILLUSTRATIONS.includes(imageKey) ? imageKey : DEFAULT_ILLUSTRATION
}

// Dades d'un titular de GET /assets/news per a la targeta (NewsCard): l'actiu relacionat, el títol, la il·lustració i
// la data. US17.3 farà servir la mateixa targeta a la fitxa
export function newsCardData(headline) {
  return {
    ticker: headline.asset?.ticker,
    name: headline.asset?.name,
    title: headline.title,
    imageKey: headline.image_key,
    date: headline.date,
  }
}

// Titulars d'un actiu per a la seva fitxa (US17.3, C1): els de GET /assets/news amb aquest actiu, del més recent al
// més antic. L'API ja els envia en aquest ordre; s'ordenen igualment per la data (AAAA-MM-DD, que s'ordena com a text),
// i els del mateix dia mantenen l'ordre de l'API
export function assetHeadlines(headlines, assetId) {
  return (Array.isArray(headlines) ? headlines : [])
    .filter((headline) => headline.asset?.id === assetId)
    .sort((a, b) => (a.date < b.date) - (a.date > b.date))
}

// Data del titular amb el mateix format que l'Historial (decisió del PO, 5/12): "2026-12-05" → "05/12/2026". La data
// arriba sense hora: es reordena el text en lloc de passar per Date, que la llegiria en UTC i, a l'oest de Greenwich,
// mostraria el dia anterior
export function formatNewsDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '')
  return match ? `${match[3]}/${match[2]}/${match[1]}` : ''
}
