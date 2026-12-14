import { newsCardData } from './news'

// Elements de la cinta de l'actualitat del mercat (MarketFeed): els avisos de preu (US17.1) i els titulars simulats
// (US17.2)

// Titulars que entren a la cinta, els més recents (decisió del PO, 5/12). Amb els 30 del catàleg, una volta duraria
// més de tres minuts
export const MAX_HEADLINES = 8

// L'id d'un avís és el de l'actiu i el d'un titular, el de la taula asset_news: es podrien repetir, i la cinta els fa
// servir de key. Per això porten el tipus davant
const noteItem = (note) => ({ ...note, kind: 'note', id: `note-${note.id}` })
const newsItem = (headline) => ({ ...newsCardData(headline), kind: 'news', id: `news-${headline.id}` })

// Avisos i titulars alternats (C1): avís, titular, avís… Quan una de les dues llistes s'acaba, la resta de l'altra va
// al final. Els titulars arriben del més recent al més antic; un titular sense actiu no es pot obrir i no hi entra
export function feedItems(notes, headlines) {
  const noteItems = (notes ?? []).map(noteItem)
  const newsItems = (headlines ?? [])
    .filter((headline) => headline.asset?.ticker)
    .slice(0, MAX_HEADLINES)
    .map(newsItem)

  const items = []
  for (let i = 0; i < Math.max(noteItems.length, newsItems.length); i += 1) {
    if (i < noteItems.length) items.push(noteItems[i])
    if (i < newsItems.length) items.push(newsItems[i])
  }
  return items
}
