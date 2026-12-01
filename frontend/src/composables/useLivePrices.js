import { onBeforeUnmount, onMounted, shallowRef, toValue } from 'vue'
import { apiGet } from '../services/api'

// Preus en directe (US5.6). Mentre el component està muntat, demana la cotització cada segon i en guarda, per a cada
// actiu que se segueix, price, price_at, daily_change_pct i market_open. Ho fan servir Actius, la Cartera (US8.2), la
// fitxa (US10.1) i els gràfics (US10.2), així que no sap res de qui el crida: només rep els ids que ha de seguir.
// - Amb la pestanya amagada no demana res; en tornar-hi, carrega de seguida.
// - No encavalca peticions: si l'anterior encara no ha tornat, aquell segon se salta.
// - Una resposta que arriba després d'aturar-se (pestanya amagada o component desmuntat) es descarta.
// - Si una petició falla, es queden els últims preus i es torna a provar al segon següent.
export const LIVE_PRICES_INTERVAL_MS = 1000

// GET /assets sense text retorna la cotització de tot el catàleg, amb una sola consulta (#192)
const loadCatalog = () => apiGet('/assets')

const QUOTE_FIELDS = ['price', 'price_at', 'daily_change_pct', 'market_open']

function pickQuote(asset) {
  return Object.fromEntries(QUOTE_FIELDS.map((field) => [field, asset[field] ?? null]))
}

// ids: array, ref o getter amb els asset_id que cal seguir. load: funció que torna una llista d'actius amb els camps
// de la cotització (per defecte, el catàleg sencer)
export function useLivePrices(ids, { load = loadCatalog, intervalMs = LIVE_PRICES_INTERVAL_MS } = {}) {
  // { [asset_id]: { price, price_at, daily_change_pct, market_open } }. Cada resposta el substitueix sencer
  const quotes = shallowRef({})

  let timer = null
  let inFlight = false
  // Cada aturada l'incrementa: les respostes d'abans ja no s'apliquen
  let generation = 0

  async function refresh() {
    const followed = new Set(toValue(ids) ?? [])
    if (inFlight || !followed.size) return
    inFlight = true
    const current = generation
    try {
      const assets = await load()
      if (current !== generation || !Array.isArray(assets)) return
      const next = {}
      for (const asset of assets) {
        if (followed.has(asset.id)) next[asset.id] = pickQuote(asset)
      }
      quotes.value = next
    } catch {
      // Es mantenen els últims preus
    } finally {
      // Si s'ha aturat mentre esperava, la petició nova (en tornar a la pestanya) no ha d'esperar aquesta
      if (current === generation) inFlight = false
    }
  }

  function stop() {
    clearInterval(timer)
    timer = null
    generation += 1
    inFlight = false
  }

  function start() {
    stop()
    refresh()
    timer = setInterval(refresh, intervalMs)
  }

  function onVisibilityChange() {
    if (document.hidden) stop()
    else start()
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibilityChange)
    if (!document.hidden) start()
  })

  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    stop()
  })

  return { quotes, refresh }
}
