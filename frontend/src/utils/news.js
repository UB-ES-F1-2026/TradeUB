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
