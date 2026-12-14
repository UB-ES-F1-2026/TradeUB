import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

import { apiGet } from '../services/api'
import { LIVE_PRICES_INTERVAL_MS, useLivePrices } from '../composables/useLivePrices'

const quote = (id, price) => ({
  id,
  name: `Actiu ${id}`,
  price,
  price_at: '2026-11-30T11:37:05+00:00',
  daily_change_pct: 0.5,
  market_open: true,
})

// Munta un component que fa servir el composable i en torna el resultat
function mountWith(ids, options) {
  let live
  const wrapper = mount(
    defineComponent({
      setup() {
        live = useLivePrices(ids, options)
        return () => h('div')
      },
    }),
  )
  return { wrapper, live }
}

// Amaga o mostra la pestanya i avisa el document, com fa el navegador
function setHidden(hidden) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useLivePrices', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    setHidden(false)
  })

  afterEach(() => {
    vi.useRealTimers()
    setHidden(false)
  })

  it('en muntar-se carrega el catàleg i guarda la cotització dels actius que segueix', async () => {
    apiGet.mockResolvedValue([quote(1, 10), quote(2, 20), quote(3, 30)])
    const { wrapper, live } = mountWith([1, 3])
    await vi.advanceTimersByTimeAsync(0)

    expect(apiGet).toHaveBeenCalledWith('/assets')
    expect(live.quotes.value).toEqual({
      1: { price: 10, price_at: '2026-11-30T11:37:05+00:00', daily_change_pct: 0.5, market_open: true },
      3: { price: 30, price_at: '2026-11-30T11:37:05+00:00', daily_change_pct: 0.5, market_open: true },
    })
    wrapper.unmount()
  })

  it('torna a carregar cada segon', async () => {
    apiGet.mockResolvedValue([quote(1, 10)])
    const { wrapper, live } = mountWith([1])
    await vi.advanceTimersByTimeAsync(0)

    apiGet.mockResolvedValue([quote(1, 11)])
    await vi.advanceTimersByTimeAsync(LIVE_PRICES_INTERVAL_MS)

    expect(apiGet).toHaveBeenCalledTimes(2)
    expect(live.quotes.value[1].price).toBe(11)
    wrapper.unmount()
  })

  it('segueix els ids nous quan canvien', async () => {
    const ids = ref([1])
    apiGet.mockResolvedValue([quote(1, 10), quote(2, 20)])
    const { wrapper, live } = mountWith(ids)
    await vi.advanceTimersByTimeAsync(0)

    ids.value = [2]
    await vi.advanceTimersByTimeAsync(LIVE_PRICES_INTERVAL_MS)

    expect(Object.keys(live.quotes.value)).toEqual(['2'])
    wrapper.unmount()
  })

  it('sense cap actiu per seguir no demana res', async () => {
    const { wrapper } = mountWith([])
    await vi.advanceTimersByTimeAsync(3 * LIVE_PRICES_INTERVAL_MS)

    expect(apiGet).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('no encavalca peticions: si l\'anterior no ha tornat, aquell segon se salta', async () => {
    let resolveSlow
    apiGet.mockReturnValueOnce(new Promise((resolve) => { resolveSlow = resolve }))
    const { wrapper, live } = mountWith([1])

    await vi.advanceTimersByTimeAsync(3 * LIVE_PRICES_INTERVAL_MS)
    expect(apiGet).toHaveBeenCalledTimes(1)

    resolveSlow([quote(1, 10)])
    apiGet.mockResolvedValue([quote(1, 12)])
    await vi.advanceTimersByTimeAsync(LIVE_PRICES_INTERVAL_MS)

    expect(apiGet).toHaveBeenCalledTimes(2)
    expect(live.quotes.value[1].price).toBe(12)
    wrapper.unmount()
  })

  it('amb la pestanya amagada no demana res, i en tornar-hi carrega de seguida', async () => {
    apiGet.mockResolvedValue([quote(1, 10)])
    const { wrapper, live } = mountWith([1])
    await vi.advanceTimersByTimeAsync(0)
    apiGet.mockClear()

    setHidden(true)
    await vi.advanceTimersByTimeAsync(5 * LIVE_PRICES_INTERVAL_MS)
    expect(apiGet).not.toHaveBeenCalled()

    apiGet.mockResolvedValue([quote(1, 15)])
    setHidden(false)
    await vi.advanceTimersByTimeAsync(0)

    expect(apiGet).toHaveBeenCalledTimes(1)
    expect(live.quotes.value[1].price).toBe(15)
    wrapper.unmount()
  })

  it('descarta la resposta que arriba després d\'amagar la pestanya', async () => {
    apiGet.mockResolvedValue([quote(1, 10)])
    const { wrapper, live } = mountWith([1])
    await vi.advanceTimersByTimeAsync(0)

    let resolveOld
    apiGet.mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve }))
    await vi.advanceTimersByTimeAsync(LIVE_PRICES_INTERVAL_MS)
    setHidden(true)
    resolveOld([quote(1, 99)])
    await vi.advanceTimersByTimeAsync(0)

    expect(live.quotes.value[1].price).toBe(10)
    wrapper.unmount()
  })

  it('si una petició falla, es queden els últims preus i es torna a provar', async () => {
    apiGet.mockResolvedValue([quote(1, 10)])
    const { wrapper, live } = mountWith([1])
    await vi.advanceTimersByTimeAsync(0)

    apiGet.mockRejectedValueOnce(new Error('xarxa'))
    await vi.advanceTimersByTimeAsync(LIVE_PRICES_INTERVAL_MS)
    expect(live.quotes.value[1].price).toBe(10)

    apiGet.mockResolvedValue([quote(1, 11)])
    await vi.advanceTimersByTimeAsync(LIVE_PRICES_INTERVAL_MS)
    expect(live.quotes.value[1].price).toBe(11)
    wrapper.unmount()
  })

  it('en desmuntar-se deixa de demanar preus', async () => {
    apiGet.mockResolvedValue([quote(1, 10)])
    const { wrapper } = mountWith([1])
    await vi.advanceTimersByTimeAsync(0)
    wrapper.unmount()
    apiGet.mockClear()

    await vi.advanceTimersByTimeAsync(3 * LIVE_PRICES_INTERVAL_MS)

    expect(apiGet).not.toHaveBeenCalled()
  })
})
