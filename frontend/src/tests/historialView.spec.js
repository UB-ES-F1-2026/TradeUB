import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))

import { apiGet, apiPost, ApiError } from '../services/api'
import HistorialView from '../views/HistorialView.vue'

const VERIFIED = { verificacio: { estat: 'verificat', termes_acceptats: true } }
const PENDING = { verificacio: { estat: 'pendent', termes_acceptats: false } }

const withdrawal = {
  created_at: '2026-11-13T12:00:00+00:00',
  concept: 'Retirada a ES•• 1332',
  amount: '-100.00',
  type: 'retirada',
  balance_after: '1150.00',
}
const deposit = {
  created_at: '2026-11-12T12:00:00+00:00',
  concept: 'Ingrés de diners',
  amount: '250.00',
  type: 'ingres',
  balance_after: '1250.00',
}

// Actius de les ordres de l'usuari per al filtre "Actiu" (US7.2)
const ORDER_ASSETS = [
  { asset_id: 7, ticker: 'AAPL', name: 'Apple' },
  { asset_id: 12, ticker: 'MSFT', name: 'Microsoft' },
]

// /users/me dona l'estat de verificació; /orders/assets, els actius del filtre; /account/movements, la pàgina demanada
function mockApi(user, ...pages) {
  const queue = [...pages]
  apiGet.mockImplementation(async (path) => {
    if (path === '/users/me') return user
    if (path === '/orders/assets') return ORDER_ASSETS
    return queue.length > 1 ? queue.shift() : queue[0]
  })
}

const movementCalls = () => apiGet.mock.calls.map(([path]) => path).filter((p) => p.startsWith('/account/movements'))

async function mountHistorial() {
  const blank = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/historial', component: HistorialView },
      { path: '/onboarding', name: 'onboarding', component: blank },
    ],
  })
  router.push('/historial')
  await router.isReady()
  const wrapper = mount(HistorialView, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

describe('HistorialView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it('mostra cada moviment amb el concepte, el tipus, l\'import amb signe i el saldo resultant', async () => {
    mockApi(VERIFIED, { movements: [withdrawal, deposit], has_more: false })
    const wrapper = await mountHistorial()

    const rows = wrapper.findAll('[data-test="movement-row"]')
    expect(rows).toHaveLength(2)

    expect(rows[0].text()).toContain('13/11/2026')
    expect(rows[0].text()).toContain('Retirada a ES•• 1332')
    expect(rows[0].get('[data-test="movement-type"]').text()).toBe('Retirada')
    const out = rows[0].get('[data-test="movement-amount"]')
    expect(out.text()).toMatch(/^−100,00\s€$/)
    expect(out.classes()).toContain('movements__amount--out')
    expect(rows[0].get('[data-test="movement-balance"]').text()).toMatch(/1\.150,00\s€/)

    const incoming = rows[1].get('[data-test="movement-amount"]')
    expect(incoming.text()).toMatch(/^\+250,00\s€$/)
    expect(incoming.classes()).toContain('movements__amount--in')
    expect(rows[1].get('[data-test="movement-type"]').text()).toBe('Ingrés')
  })

  it('sense resultats mostra el missatge de filtres buits', async () => {
    mockApi(VERIFIED, { movements: [], has_more: false })
    const wrapper = await mountHistorial()

    expect(wrapper.get('[data-test="movements-empty"]').text())
      .toBe("No s'han trobat moviments per als filtres seleccionats.")
    expect(wrapper.find('[data-test="page-next"]').exists()).toBe(false)
  })

  it('pagina amb Anterior i Següent segons has_more', async () => {
    mockApi(
      VERIFIED,
      { movements: [withdrawal], has_more: true },
      { movements: [deposit], has_more: false },
      { movements: [withdrawal], has_more: true },
    )
    const wrapper = await mountHistorial()

    expect(wrapper.get('[data-test="page-number"]').text()).toBe('Pàgina 1')
    expect(wrapper.get('[data-test="page-prev"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="page-next"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('[data-test="page-next"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="page-number"]').text()).toBe('Pàgina 2')
    expect(movementCalls().at(-1)).toContain('offset=20')
    expect(wrapper.get('[data-test="page-next"]').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-test="page-prev"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="page-number"]').text()).toBe('Pàgina 1')
    expect(movementCalls().at(-1)).toContain('offset=0')
  })

  it('en canviar el tipus torna a carregar des de la primera pàgina amb el filtre', async () => {
    mockApi(VERIFIED, { movements: [withdrawal], has_more: true })
    const wrapper = await mountHistorial()
    await wrapper.get('[data-test="page-next"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-test="filter-type"]').setValue('retirada')
    await flushPromises()

    const query = new URLSearchParams(movementCalls().at(-1).split('?')[1])
    expect(query.get('type')).toBe('retirada')
    expect(query.get('offset')).toBe('0')
    expect(wrapper.get('[data-test="page-number"]').text()).toBe('Pàgina 1')
  })

  it("amb la data inici posterior a la data fi mostra l'error i no crida el backend", async () => {
    mockApi(VERIFIED, { movements: [withdrawal], has_more: false })
    const wrapper = await mountHistorial()
    const calls = movementCalls().length

    await wrapper.get('[data-test="filter-from"]').setValue('2026-11-10')
    await wrapper.get('[data-test="filter-to"]').setValue('2026-11-01')
    await flushPromises()

    expect(wrapper.text()).toContain("La data d'inici no pot ser posterior a la data de fi.")
    // Només la data inici, encara vàlida, ha fet una petició
    expect(movementCalls()).toHaveLength(calls + 1)
    expect(wrapper.find('[data-test="movements-empty"]').exists()).toBe(false)
  })

  it("sense verificar mostra l'avís per verificar-se i no demana l'historial", async () => {
    mockApi(PENDING, { movements: [], has_more: false })
    const wrapper = await mountHistorial()

    expect(wrapper.get('[data-test="verification-required"]').text()).toContain("per consultar l'historial")
    expect(wrapper.find('[data-test="movement-filters"]').exists()).toBe(false)
    expect(movementCalls()).toHaveLength(0)
  })
})

describe("HistorialView: detall d'una compra o venda (US6.5)", () => {
  const buy = {
    created_at: '2026-11-26T09:42:00+00:00',
    concept: 'Compra de 3 AAPL',
    amount: '-638.20',
    type: 'compra',
    balance_after: '9361.80',
    order_id: 'ordre-1',
  }
  // Una compra anterior a la taula d'ordres: no té order_id
  const oldBuy = { ...buy, concept: "Compra d'actius", order_id: null }
  const order = {
    id: 'ordre-1',
    side: 'compra',
    status: 'executada',
    asset: { id: 7, name: 'Apple Inc.', ticker: 'AAPL' },
    units: '3.00000000',
    price: '212.400000',
    amount: '637.20',
    commission: '1.00',
    total: '638.20',
    created_at: buy.created_at,
    executed_at: buy.created_at,
    balance_after: '9361.80',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    apiGet.mockImplementation(async (path) => {
      if (path === '/users/me') return VERIFIED
      if (path.startsWith('/orders/')) return order
      return { movements: [buy, deposit, oldBuy, withdrawal], has_more: true }
    })
  })

  const rows = (wrapper) => wrapper.findAll('[data-test="movement-row"]')
  const dialogOpen = (wrapper) => wrapper.find('[data-test="ui-dialog"]').exists()

  it('només les files amb ordre es poden obrir i porten "›"', async () => {
    const wrapper = await mountHistorial()

    const openable = rows(wrapper).map((r) => r.classes().includes('movements__row--openable'))
    expect(openable).toEqual([true, false, false, false])
    expect(rows(wrapper)[0].attributes('tabindex')).toBe('0')
    expect(rows(wrapper)[0].text()).toContain('›')
    expect(rows(wrapper)[1].attributes('tabindex')).toBeUndefined()
    expect(rows(wrapper)[1].text()).not.toContain('›')
  })

  it("en fer clic a una compra n'obre el detall", async () => {
    const wrapper = await mountHistorial()

    await rows(wrapper)[0].trigger('click')
    await flushPromises()

    expect(apiGet).toHaveBeenCalledWith('/orders/ordre-1')
    expect(wrapper.get('[data-test="ui-dialog"] h2').text()).toBe("Detall de l'operació")
    expect(wrapper.get('[data-test="order-asset"] dd').text()).toBe('Apple Inc. · AAPL')
  })

  it("amb el teclat (Retorn i espai) també s'obre", async () => {
    const wrapper = await mountHistorial()

    await rows(wrapper)[0].trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(dialogOpen(wrapper)).toBe(true)

    await wrapper.get('[data-test="order-close"]').trigger('click')
    await rows(wrapper)[0].trigger('keydown', { key: ' ' })
    await flushPromises()
    expect(dialogOpen(wrapper)).toBe(true)
  })

  it('els ingressos, les retirades i les compres sense ordre no obren res', async () => {
    const wrapper = await mountHistorial()

    for (const index of [1, 2, 3]) {
      await rows(wrapper)[index].trigger('click')
      await rows(wrapper)[index].trigger('keydown', { key: 'Enter' })
    }
    await flushPromises()

    expect(dialogOpen(wrapper)).toBe(false)
    // /orders/assets és la llista del filtre "Actiu" (US7.2), no el detall d'una ordre
    expect(apiGet.mock.calls.some(([path]) => path.startsWith('/orders/') && path !== '/orders/assets')).toBe(false)
  })

  it('obrir i tancar el detall conserva els filtres i la pàgina sense tornar a carregar la llista', async () => {
    const wrapper = await mountHistorial()
    await wrapper.get('[data-test="page-next"]').trigger('click')
    await flushPromises()
    const callsBefore = movementCalls().length

    await rows(wrapper)[0].trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="order-close"]').trigger('click')
    await flushPromises()

    expect(dialogOpen(wrapper)).toBe(false)
    expect(wrapper.get('[data-test="page-number"]').text()).toBe('Pàgina 2')
    expect(movementCalls()).toHaveLength(callsBefore)
  })

// US6.6: ordres pendents i rebutjades a l'historial
describe("HistorialView: estat de les ordres (US6.6)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  const pendingBuy = {
    id: 'ordre-p',
    created_at: '2026-11-27T22:30:00+00:00',
    concept: 'Compra de 3 AAPL',
    amount: '-638.20',
    type: 'compra',
    balance_after: null,
    order_id: 'ordre-p',
    status: 'pendent',
  }
  const rejectedBuy = { ...pendingBuy, id: 'ordre-r', order_id: 'ordre-r', status: 'rebutjada' }
  const executedSell = {
    id: 'mov-s',
    created_at: '2026-11-14T10:00:00+00:00',
    concept: 'Venda de 2 MSFT',
    amount: '700.00',
    type: 'venda',
    balance_after: '1850.00',
    order_id: 'ordre-s',
    status: 'executada',
  }
  // El backend marca com a executats els ingressos i les retirades; la columna "Estat" els deixa buits
  const executedDeposit = { ...deposit, id: 'mov-d', order_id: null, status: 'executada' }

  const rowsOf = (wrapper, group) =>
    wrapper.get(`[data-test="movements-group-${group}"]`).findAll('[data-test="movement-row"]')

  it('les ordres pendents van en un grup a dalt i la resta en un altre', async () => {
    mockApi(VERIFIED, { movements: [pendingBuy, executedSell, rejectedBuy, executedDeposit], has_more: false })
    const wrapper = await mountHistorial()

    const pending = wrapper.get('[data-test="movements-group-pending"]')
    expect(pending.get('th').text()).toBe('Ordres pendents')
    expect(rowsOf(wrapper, 'pending')).toHaveLength(1)
    expect(wrapper.get('[data-test="movements-group-rest"] th').text()).toBe('Moviments')
    expect(rowsOf(wrapper, 'rest')).toHaveLength(3)
    expect(wrapper.text()).toContain('Estat')
  })

  it('sense ordres pendents no hi ha grups ni títols', async () => {
    mockApi(VERIFIED, { movements: [executedSell, executedDeposit], has_more: false })
    const wrapper = await mountHistorial()

    expect(wrapper.find('[data-test="movements-group-pending"]').exists()).toBe(false)
    expect(wrapper.find('.movements__group').exists()).toBe(false)
    expect(wrapper.findAll('[data-test="movement-row"]')).toHaveLength(2)
  })

  it("cada compra o venda porta l'insígnia del seu estat, i els ingressos cap", async () => {
    mockApi(VERIFIED, { movements: [pendingBuy, executedSell, rejectedBuy, executedDeposit], has_more: false })
    const wrapper = await mountHistorial()

    const status = (row) => row.get('[data-test="movement-status"]')
    const [pending] = rowsOf(wrapper, 'pending')
    const [sell, rejected, depositRow] = rowsOf(wrapper, 'rest')
    expect(status(pending).text()).toBe('Pendent')
    expect(status(pending).get('.ui-badge').classes()).toContain('ui-badge--warning')
    expect(status(sell).text()).toBe('Executada')
    expect(status(sell).get('.ui-badge').classes()).toContain('ui-badge--success')
    expect(status(rejected).text()).toBe('Rebutjada')
    expect(status(rejected).get('.ui-badge').classes()).toContain('ui-badge--danger')
    expect(status(depositRow).find('.ui-badge').exists()).toBe(false)
  })

  it('una ordre pendent o rebutjada no té saldo resultant i el seu import és estimat', async () => {
    mockApi(VERIFIED, { movements: [pendingBuy, rejectedBuy, executedSell], has_more: false })
    const wrapper = await mountHistorial()

    const [pending] = rowsOf(wrapper, 'pending')
    const [rejected, sell] = rowsOf(wrapper, 'rest')
    expect(pending.get('[data-test="movement-balance"]').text()).toBe('')
    expect(pending.get('[data-test="movement-amount"]').classes()).toContain('movements__amount--estimated')
    expect(rejected.get('[data-test="movement-balance"]').text()).toBe('')
    expect(sell.get('[data-test="movement-balance"]').text()).toMatch(/1\.850,00\s€/)
    expect(sell.get('[data-test="movement-amount"]').classes()).toContain('movements__amount--in')
  })

  it("una ordre pendent obre el detall com la resta d'ordres", async () => {
    mockApi(VERIFIED, { movements: [pendingBuy], has_more: false })
    const wrapper = await mountHistorial()

    await rowsOf(wrapper, 'pending')[0].trigger('click')
    await flushPromises()

    expect(apiGet).toHaveBeenCalledWith('/orders/ordre-p')
  })
})
})

// US6.7: cancel·lar una ordre pendent des de la seva fila i des del detall
describe("HistorialView: cancel·lar una ordre pendent (US6.7)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  const pendingBuy = {
    id: 'ordre-p',
    created_at: '2026-11-27T22:30:00+00:00',
    concept: 'Compra de 3 AAPL',
    amount: '-638.20',
    type: 'compra',
    balance_after: null,
    order_id: 'ordre-p',
    status: 'pendent',
  }
  const executedBuy = {
    ...pendingBuy, id: 'mov-e', order_id: 'ordre-e', status: 'executada', balance_after: '1000.00',
  }
  const rejectedBuy = { ...pendingBuy, id: 'ordre-r', order_id: 'ordre-r', status: 'rebutjada' }
  const cancelledBuy = { ...pendingBuy, id: 'ordre-c', order_id: 'ordre-c', status: 'cancellada' }

  // Resposta de les lectures que es fan després de cancel·lar
  function mockReads(...pages) {
    mockApi(VERIFIED, ...pages)
    const listOrUser = apiGet.getMockImplementation()
    apiGet.mockImplementation(async (path) => {
      if (path === '/account/balance') return { balance: '1000.00', reserved: '0' }
      if (path === '/account/positions') return []
      return listOrUser(path)
    })
  }

  const cancelButtons = (wrapper) => wrapper.findAll('[data-test="movement-cancel"]')

  it('només les ordres pendents porten "Cancel·la l\'ordre", sota el concepte', async () => {
    mockReads({ movements: [pendingBuy, executedBuy, rejectedBuy, cancelledBuy, deposit], has_more: false })
    const wrapper = await mountHistorial()

    const buttons = cancelButtons(wrapper)
    expect(buttons).toHaveLength(1)
    expect(buttons[0].text()).toBe("Cancel·la l'ordre")
    expect(buttons[0].element.closest('td').classList).toContain('movements__concept')
    expect(buttons[0].attributes('aria-label')).toBe("Cancel·la l'ordre: Compra de 3 AAPL")
  })

  it('una ordre cancel·lada surt amb la insígnia neutra "Cancel·lada"', async () => {
    mockReads({ movements: [cancelledBuy], has_more: false })
    const wrapper = await mountHistorial()

    const status = wrapper.get('[data-test="movement-status"]')
    expect(status.text()).toBe('Cancel·lada')
    expect(status.get('.ui-badge').classes()).toContain('ui-badge--neutral')
  })

  it('en prémer-lo cancel·la sense PIN, la fila passa a "Cancel·lada" i es tornen a llegir saldo i posicions', async () => {
    mockReads({ movements: [pendingBuy, executedBuy], has_more: false })
    apiPost.mockResolvedValue({ order_id: 'ordre-p', status: 'cancellada' })
    const wrapper = await mountHistorial()
    const listCalls = movementCalls().length

    await cancelButtons(wrapper)[0].trigger('click')
    await flushPromises()

    expect(apiPost).toHaveBeenCalledWith('/orders/ordre-p/cancel', {})
    expect(apiGet).toHaveBeenCalledWith('/account/balance')
    expect(apiGet).toHaveBeenCalledWith('/account/positions')
    expect(wrapper.find('[data-test="movements-group-pending"]').exists()).toBe(false)
    const [cancelled] = wrapper.findAll('[data-test="movement-row"]')
    expect(cancelled.get('[data-test="movement-status"]').text()).toBe('Cancel·lada')
    expect(cancelButtons(wrapper)).toHaveLength(0)
    // La llista no es torna a carregar: es conserven els filtres i la pàgina
    expect(movementCalls()).toHaveLength(listCalls)
  })

  it('el clic i les tecles al botó no obren el detall de la fila', async () => {
    mockReads({ movements: [pendingBuy], has_more: false })
    apiPost.mockReturnValue(new Promise(() => {}))
    const wrapper = await mountHistorial()

    const button = cancelButtons(wrapper)[0]
    await button.trigger('keydown', { key: 'Enter' })
    await button.trigger('keydown', { key: ' ' })
    await button.trigger('click')
    await flushPromises()

    expect(apiGet).not.toHaveBeenCalledWith('/orders/ordre-p')
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
  })

  it('mentre es cancel·la, el botó queda desactivat', async () => {
    mockReads({ movements: [pendingBuy], has_more: false })
    apiPost.mockReturnValue(new Promise(() => {}))
    const wrapper = await mountHistorial()

    await cancelButtons(wrapper)[0].trigger('click')

    expect(cancelButtons(wrapper)[0].attributes('disabled')).toBeDefined()
    await cancelButtons(wrapper)[0].trigger('click')
    expect(apiPost).toHaveBeenCalledTimes(1)
  })

  it("si falla mostra l'error del backend i la fila continua pendent", async () => {
    mockReads({ movements: [pendingBuy], has_more: false })
    apiPost.mockRejectedValue(new ApiError(500, "No s'ha pogut cancel·lar l'ordre. Torna-ho a provar."))
    const wrapper = await mountHistorial()

    await cancelButtons(wrapper)[0].trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="cancel-error"]').text())
      .toBe("No s'ha pogut cancel·lar l'ordre. Torna-ho a provar.")
    expect(wrapper.get('[data-test="movement-status"]').text()).toBe('Pendent')
    expect(apiGet).not.toHaveBeenCalledWith('/account/balance')
  })

  it("si l'ordre ja no era pendent (409) mostra l'error i torna a llegir la llista", async () => {
    mockReads(
      { movements: [pendingBuy], has_more: false },
      { movements: [{ ...pendingBuy, status: 'executada', balance_after: '361.80' }], has_more: false },
    )
    apiPost.mockRejectedValue(new ApiError(409, 'Aquesta ordre ja no es pot cancel·lar.'))
    const wrapper = await mountHistorial()

    await cancelButtons(wrapper)[0].trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="cancel-error"]').text()).toBe('Aquesta ordre ja no es pot cancel·lar.')
    expect(movementCalls()).toHaveLength(2)
    expect(wrapper.get('[data-test="movement-status"]').text()).toBe('Executada')
  })

  it('cancel·lar des del detall també canvia la fila', async () => {
    mockReads({ movements: [pendingBuy], has_more: false })
    const listOrUser = apiGet.getMockImplementation()
    apiGet.mockImplementation(async (path) =>
      path === '/orders/ordre-p'
        ? {
            id: 'ordre-p', side: 'compra', status: 'pendent', asset: { id: 1, name: 'Apple Inc.', ticker: 'AAPL' },
            units: '3', created_at: pendingBuy.created_at, estimated_price: '212.40', estimated_total: '638.20',
          }
        : listOrUser(path)
    )
    apiPost.mockResolvedValue({ order_id: 'ordre-p', status: 'cancellada' })
    const wrapper = await mountHistorial()

    await wrapper.get('[data-test="movement-row"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="order-cancel"]').trigger('click')
    await flushPromises()

    expect(apiPost).toHaveBeenCalledWith('/orders/ordre-p/cancel', {})
    expect(wrapper.get('[data-test="movement-status"]').text()).toBe('Cancel·lada')
    expect(cancelButtons(wrapper)).toHaveLength(0)
  })
})

// US7.2: filtres "Actiu" i "Estat" i el botó "Netejar filtres"
describe('HistorialView: filtres actiu i estat (US7.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  const FILTERS = ['filter-from', 'filter-to', 'filter-type', 'filter-asset', 'filter-status']
  const lastQuery = () => new URLSearchParams(movementCalls().at(-1).split('?')[1])
  const optionLabels = (wrapper, field) =>
    wrapper.get(`[data-test="${field}"]`).findAll('option:not([disabled])').map((option) => option.text())

  // C1: cinc camps, en l'ordre dels mocks
  it('mostra els filtres Data inici, Data fi, Tipus, Actiu i Estat', async () => {
    mockApi(VERIFIED, { movements: [withdrawal], has_more: false })
    const wrapper = await mountHistorial()

    const labels = wrapper.get('[data-test="movement-filters"]').findAll('label').map((label) => label.text())
    expect(labels).toEqual(['Data inici', 'Data fi', 'Tipus', 'Actiu', 'Estat'])
  })

  // C1: "Actiu" té els actius que l'usuari ha comprat o venut
  it('el filtre Actiu té "Tots" i els actius de les ordres de l\'usuari', async () => {
    mockApi(VERIFIED, { movements: [withdrawal], has_more: false })
    const wrapper = await mountHistorial()

    expect(apiGet).toHaveBeenCalledWith('/orders/assets')
    expect(optionLabels(wrapper, 'filter-asset')).toEqual(['Tots', 'Apple (AAPL)', 'Microsoft (MSFT)'])
    expect(wrapper.get('[data-test="filter-asset"]').element.value).toBe('tots')
  })

  it('el filtre Estat té Tots, Executada, Pendent, Cancel·lada i Rebutjada', async () => {
    mockApi(VERIFIED, { movements: [withdrawal], has_more: false })
    const wrapper = await mountHistorial()

    expect(optionLabels(wrapper, 'filter-status')).toEqual(['Tots', 'Executada', 'Pendent', 'Cancel·lada', 'Rebutjada'])
  })

  // C2: en triar un actiu, el backend només retorna les seves compres i vendes
  it("en triar un actiu torna a carregar des de la primera pàgina amb el seu id", async () => {
    mockApi(VERIFIED, { movements: [withdrawal], has_more: true })
    const wrapper = await mountHistorial()
    await wrapper.get('[data-test="page-next"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-test="filter-asset"]').setValue('7')
    await flushPromises()

    expect(lastQuery().get('asset_id')).toBe('7')
    expect(lastQuery().get('offset')).toBe('0')
    expect(wrapper.get('[data-test="page-number"]').text()).toBe('Pàgina 1')
  })

  // C1: els filtres es combinen
  it("l'actiu i l'estat es combinen amb el tipus i les dates", async () => {
    mockApi(VERIFIED, { movements: [withdrawal], has_more: false })
    const wrapper = await mountHistorial()

    await wrapper.get('[data-test="filter-from"]').setValue('2026-11-01')
    await wrapper.get('[data-test="filter-type"]').setValue('compra')
    await wrapper.get('[data-test="filter-asset"]').setValue('12')
    await wrapper.get('[data-test="filter-status"]').setValue('pendent')
    await flushPromises()

    expect(Object.fromEntries(lastQuery())).toEqual({
      limit: '20', offset: '0', from: '2026-11-01', type: 'compra', asset_id: '12', status: 'pendent',
    })
  })

  // C3: "Netejar filtres" torna tots els filtres al valor per defecte i torna a carregar
  it('"Netejar filtres" torna els cinc filtres al valor per defecte', async () => {
    mockApi(VERIFIED, { movements: [withdrawal], has_more: false })
    const wrapper = await mountHistorial()
    await wrapper.get('[data-test="filter-from"]').setValue('2026-11-01')
    await wrapper.get('[data-test="filter-to"]').setValue('2026-11-30')
    await wrapper.get('[data-test="filter-type"]').setValue('venda')
    await wrapper.get('[data-test="filter-asset"]').setValue('7')
    await wrapper.get('[data-test="filter-status"]').setValue('executada')
    await flushPromises()

    await wrapper.get('[data-test="filters-clear"]').trigger('click')
    await flushPromises()

    const values = FILTERS.map((field) => wrapper.get(`[data-test="${field}"]`).element.value)
    expect(values).toEqual(['', '', 'tots', 'tots', 'tots'])
    expect(Object.fromEntries(lastQuery())).toEqual({ limit: '20', offset: '0' })
  })

  it('si els actius no es poden llegir, el filtre Actiu només té "Tots" i l\'historial es mostra', async () => {
    mockApi(VERIFIED, { movements: [withdrawal], has_more: false })
    const listOrUser = apiGet.getMockImplementation()
    apiGet.mockImplementation(async (path) => {
      if (path === '/orders/assets') throw new ApiError(500, "No s'han pogut recuperar els actius de les ordres")
      return listOrUser(path)
    })
    const wrapper = await mountHistorial()

    expect(optionLabels(wrapper, 'filter-asset')).toEqual(['Tots'])
    expect(wrapper.findAll('[data-test="movement-row"]')).toHaveLength(1)
  })

  it("sense verificar no demana els actius del filtre", async () => {
    mockApi(PENDING, { movements: [], has_more: false })
    await mountHistorial()

    expect(apiGet).not.toHaveBeenCalledWith('/orders/assets')
  })
})
