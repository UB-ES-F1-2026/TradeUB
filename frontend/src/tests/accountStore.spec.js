import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
}))

import { apiGet, apiPost, apiPut, ApiError } from '../services/api'
import { useAccountStore } from '../stores/account'
import { useAuthStore } from '../stores/auth'

const account = { balance: 10000, currency: 'EUR', updated_at: '2026-11-01T10:00:00+00:00' }

describe('account store', () => {
  let store
  let authStore

  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    authStore = useAuthStore()
    authStore.user = { id: 'u1' }
    store = useAccountStore()
  })

  it('comença sense saldo', () => {
    expect(store.balance).toBeNull()
    expect(store.hasBalance).toBe(false)
  })

  it('carrega el saldo del backend', async () => {
    apiGet.mockResolvedValue(account)

    await store.fetchBalance()

    expect(apiGet).toHaveBeenCalledWith('/account/balance')
    expect(store.balance).toBe(10000)
    expect(store.currency).toBe('EUR')
    expect(store.updatedAt).toBe(account.updated_at)
    expect(store.hasBalance).toBe(true)
    expect(store.loading).toBe(false)
  })

  it('converteix a número el saldo que arriba com a text', async () => {
    apiGet.mockResolvedValue({ ...account, balance: '2500.50' })

    await store.fetchBalance()

    expect(store.balance).toBe(2500.5)
  })

  it("marca loading mentre espera la resposta", async () => {
    let resolve
    apiGet.mockReturnValue(new Promise((r) => { resolve = r }))

    const pending = store.fetchBalance()
    expect(store.loading).toBe(true)

    resolve(account)
    await pending
    expect(store.loading).toBe(false)
  })

  it('sense compte mostra un missatge propi', async () => {
    apiGet.mockRejectedValue(new ApiError(404, 'Compte no trobat'))

    await store.fetchBalance()

    expect(store.error).toBe('Encara no tens cap compte virtual.')
    expect(store.hasBalance).toBe(false)
  })

  it("sense verificar buida el saldo i mostra el missatge del servidor", async () => {
    apiGet.mockResolvedValueOnce(account)
    await store.fetchBalance()
    const detail = 'Cal verificar la identitat i acceptar els termes per operar'
    apiGet.mockRejectedValueOnce(new ApiError(403, detail))

    await store.fetchBalance()

    expect(store.hasBalance).toBe(false)
    expect(store.error).toBe(detail)
    expect(store.loading).toBe(false)
  })

  it("si falla manté l'últim saldo i mostra l'error", async () => {
    apiGet.mockResolvedValueOnce(account)
    await store.fetchBalance()
    apiGet.mockRejectedValueOnce(new ApiError(500, 'No s\'ha pogut recuperar el saldo'))

    await store.fetchBalance()

    expect(store.balance).toBe(10000)
    expect(store.error).toBe("No s'ha pogut carregar el saldo. Torna-ho a provar.")
  })

  it("ingressa l'import i desa el saldo que retorna el backend", async () => {
    apiGet.mockResolvedValue(account)
    await store.fetchBalance()
    apiPost.mockResolvedValue({ balance: '10050.25' })

    await store.deposit('50.25')

    expect(apiPost).toHaveBeenCalledWith('/account/deposits', { amount: '50.25' })
    expect(store.balance).toBe(10050.25)
  })

  it("si l'ingrés falla, llança l'error i el saldo no canvia", async () => {
    apiGet.mockResolvedValue(account)
    await store.fetchBalance()
    const failure = new ApiError(500, "No s'ha pogut processar el dipòsit. El teu saldo no ha canviat.")
    apiPost.mockRejectedValue(failure)

    await expect(store.deposit('50')).rejects.toBe(failure)
    expect(store.balance).toBe(10000)
  })

  it("llegeix l'IBAN emmascarat del perfil", async () => {
    apiGet.mockResolvedValue({ perfil: { iban_emmascarat: 'ES•• •••• •••• •••• •••• 1332' } })

    await store.loadIban()

    expect(apiGet).toHaveBeenCalledWith('/users/me')
    expect(store.ibanMasked).toBe('ES•• •••• •••• •••• •••• 1332')
  })

  it('sense IBAN vinculat queda a null', async () => {
    apiGet.mockResolvedValue({ perfil: { iban_emmascarat: null } })

    await store.loadIban()

    expect(store.ibanMasked).toBeNull()
  })

  it("vincula l'IBAN i desa l'emmascarat que retorna el backend", async () => {
    apiPut.mockResolvedValue({ iban_emmascarat: 'ES•• •••• •••• •••• •••• 1332' })

    await store.linkIban('ES9121000418450200051332')

    expect(apiPut).toHaveBeenCalledWith('/profile/iban', { iban: 'ES9121000418450200051332' })
    expect(store.ibanMasked).toBe('ES•• •••• •••• •••• •••• 1332')
  })

  it('retira amb el PIN a la capçalera i desa el saldo nou', async () => {
    apiGet.mockResolvedValue(account)
    await store.fetchBalance()
    apiPost.mockResolvedValue({ balance: '9949.75' })

    await store.withdraw('50.25', '1234')

    expect(apiPost).toHaveBeenCalledWith('/account/withdrawals', { amount: '50.25' }, { 'X-PIN': '1234' })
    expect(store.balance).toBe(9949.75)
  })

  it("si la retirada falla, llança l'error i el saldo no canvia", async () => {
    apiGet.mockResolvedValue(account)
    await store.fetchBalance()
    const failure = new ApiError(403, 'El PIN introduït és incorrecte.')
    apiPost.mockRejectedValue(failure)

    await expect(store.withdraw('50', '0000')).rejects.toBe(failure)
    expect(store.balance).toBe(10000)
  })

  it("buida el saldo, l'IBAN i les posicions quan es tanca la sessió o canvia l'usuari", async () => {
    apiGet.mockResolvedValue(account)
    await store.fetchBalance()
    store.ibanMasked = 'ES•• •••• •••• •••• •••• 1332'
    store.positions = { 7: 3 }

    authStore.user = null
    await nextTick()

    expect(store.balance).toBeNull()
    expect(store.ibanMasked).toBeNull()
    expect(store.positions).toEqual({})
    expect(store.error).toBe('')
  })

  // Posicions, compra i venda (US6.1, US6.2)
  describe('posicions', () => {
    it('llegeix les posicions com a unitats per id d\'actiu', async () => {
      apiGet.mockResolvedValue([{ asset_id: 7, units: 3 }, { asset_id: 9, units: '1' }])

      await store.fetchPositions()

      expect(apiGet).toHaveBeenCalledWith('/account/positions')
      expect(store.positions).toEqual({ 7: 3, 9: 1 })
      expect(store.unitsHeld(7)).toBe(3)
      expect(store.unitsHeld(1)).toBe(0)
    })

    it("si no es poden llegir, llança l'error i conserva les que hi havia", async () => {
      store.positions = { 7: 3 }
      const failure = new ApiError(500, "No s'han pogut recuperar les posicions")
      apiGet.mockRejectedValue(failure)

      await expect(store.fetchPositions()).rejects.toBe(failure)
      expect(store.positions).toEqual({ 7: 3 })
    })

    it('la compra crea o actualitza la posició amb les unitats que retorna el backend', async () => {
      apiPost.mockResolvedValue({ balance: '69.39', units: '3' })

      await store.buy(7, { units: '3' }, '1234')

      expect(store.unitsHeld(7)).toBe(3)
    })

    it('ven amb el PIN a la capçalera i desa el saldo i les unitats que queden', async () => {
      store.positions = { 7: 5 }
      apiPost.mockResolvedValue({ balance: '129.99', units: '2' })
      apiGet.mockResolvedValue([{ asset_id: 7, units: '2.00000000', available_units: 2 }])

      await store.sell(7, { units: '3' }, '1234', 'key-1')

      expect(apiPost).toHaveBeenCalledWith(
        '/orders/sell', { asset_id: 7, units: '3' }, { 'X-PIN': '1234', 'Idempotency-Key': 'key-1' },
      )
      expect(store.balance).toBe(129.99)
      expect(store.unitsHeld(7)).toBe(2)
    })

    it('si es ven tot, la posició desapareix', async () => {
      store.positions = { 7: 3, 9: 1 }
      apiPost.mockResolvedValue({ balance: '130.00', units: '0' })
      apiGet.mockResolvedValue([{ asset_id: 9, units: '1.00000000', available_units: 1 }])

      await store.sell(7, { units: '3' }, '1234')

      expect(store.positions).toEqual({ 9: 1 })
    })

    it("si la venda falla, llança l'error i ni el saldo ni la posició canvien", async () => {
      store.balance = 100
      store.positions = { 7: 5 }
      const failure = new ApiError(403, 'El PIN introduït és incorrecte.')
      apiPost.mockRejectedValue(failure)

      await expect(store.sell(7, { units: '3' }, '0000')).rejects.toBe(failure)
      expect(store.balance).toBe(100)
      expect(store.unitsHeld(7)).toBe(5)
    })
  })

  // Ordres amb el mercat tancat (US6.6)
  describe('ordres pendents', () => {
    it('llegeix el saldo reservat i calcula el disponible', async () => {
      apiGet.mockResolvedValue({ balance: '1000.00', reserved: '250.50', available: '749.50', currency: 'EUR' })

      await store.fetchBalance()

      expect(store.balance).toBe(1000)
      expect(store.reserved).toBe(250.5)
      expect(store.available).toBe(749.5)
    })

    it('sense reservat al backend, el disponible és el saldo', async () => {
      apiGet.mockResolvedValue({ balance: '1000.00', currency: 'EUR' })

      await store.fetchBalance()

      expect(store.reserved).toBe(0)
      expect(store.available).toBe(1000)
    })

    it('compra amb el PIN i la clau d\'idempotència a les capçaleres', async () => {
      apiPost.mockResolvedValue({ status: 'executada', balance: '69.39', units: '3' })

      await store.buy(7, { units: '3' }, '1234', 'key-1')

      expect(apiPost).toHaveBeenCalledWith(
        '/orders/buy', { asset_id: 7, units: '3' }, { 'X-PIN': '1234', 'Idempotency-Key': 'key-1' },
      )
      expect(apiGet).not.toHaveBeenCalled()
    })

    it("compra per import (US14.1): envia l'amount com a text", async () => {
      apiPost.mockResolvedValue({ status: 'executada', balance: '949.50', units: '0.23489617', order_units: '0.23489617' })

      const data = await store.buy(7, { amount: '50.00' }, '1234', 'key-1')

      expect(apiPost).toHaveBeenCalledWith(
        '/orders/buy', { asset_id: 7, amount: '50.00' }, { 'X-PIN': '1234', 'Idempotency-Key': 'key-1' },
      )
      expect(store.unitsHeld(7)).toBe(0.23489617)
      expect(data.order_units).toBe('0.23489617')
    })

    it('una compra pendent torna a llegir el saldo per tenir el reservat', async () => {
      apiPost.mockResolvedValue({ status: 'pendent', balance: '100.00', units: '0' })
      apiGet.mockResolvedValue({ balance: '100.00', reserved: '30.61', currency: 'EUR' })

      await store.buy(7, { units: '3' }, '1234', 'key-1')

      expect(apiGet).toHaveBeenCalledWith('/account/balance')
      expect(store.balance).toBe(100)
      expect(store.available).toBe(69.39)
      expect(store.unitsHeld(7)).toBe(0)
    })

    it('llegeix les unitats lliures de cada posició', async () => {
      apiGet.mockResolvedValue([{ asset_id: 7, units: '5.00000000', available_units: 2 }])

      await store.fetchPositions()

      expect(store.unitsHeld(7)).toBe(5)
      expect(store.unitsAvailable(7)).toBe(2)
      expect(store.unitsAvailable(9)).toBe(0)
    })

    it('una compra executada suma les unitats sense alliberar les de les vendes pendents', async () => {
      apiGet.mockResolvedValue([{ asset_id: 7, units: 5, available_units: 2 }])
      await store.fetchPositions()
      apiPost.mockResolvedValue({ status: 'executada', balance: '50.00', units: '8' })

      await store.buy(7, { units: '3' }, '1234', 'key-1')

      expect(store.unitsHeld(7)).toBe(8)
      expect(store.unitsAvailable(7)).toBe(5)
    })

    it('una venda pendent no toca la posició i torna a llegir les unitats lliures', async () => {
      store.positions = { 7: 5 }
      apiPost.mockResolvedValue({ status: 'pendent', balance: '100.00', units: '2' })
      apiGet.mockResolvedValue([{ asset_id: 7, units: '5.00000000', available_units: 2 }])

      await store.sell(7, { units: '3' }, '1234', 'key-1')

      expect(apiGet).toHaveBeenCalledWith('/account/positions')
      expect(store.unitsHeld(7)).toBe(5)
      expect(store.unitsAvailable(7)).toBe(2)
    })

    it('si no es poden tornar a llegir les posicions, la venda no falla', async () => {
      store.positions = { 7: 5 }
      apiPost.mockResolvedValue({ status: 'executada', balance: '129.99', units: '2' })
      apiGet.mockRejectedValue(new ApiError(500, "No s'han pogut recuperar les posicions"))

      await expect(store.sell(7, { units: '3' }, '1234', 'key-1')).resolves.toMatchObject({ status: 'executada' })
      expect(store.unitsHeld(7)).toBe(2)
    })

    it('en tancar la sessió buida el reservat i les unitats lliures', async () => {
      apiGet.mockResolvedValue([{ asset_id: 7, units: 5, available_units: 2 }])
      await store.fetchPositions()
      store.reserved = 30

      store.reset()

      expect(store.reserved).toBe(0)
      expect(store.unitsAvailable(7)).toBe(0)
    })
  })
})

// US6.7: cancel·lar una ordre pendent
describe('account store: cancel·lar una ordre (US6.7)', () => {
  let store

  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    useAuthStore().user = { id: 'u1' }
    store = useAccountStore()
  })

  it('cancel·la sense PIN i torna a llegir el saldo i les posicions', async () => {
    apiPost.mockResolvedValue({ order_id: 'ordre-1', status: 'cancellada' })
    apiGet.mockImplementation(async (path) =>
      path === '/account/balance'
        ? { balance: '1000.00', reserved: '0', currency: 'EUR' }
        : [{ asset_id: 7, units: '5', available_units: '5' }]
    )
    store.reserved = 638.2

    const result = await store.cancelOrder('ordre-1')

    expect(apiPost).toHaveBeenCalledWith('/orders/ordre-1/cancel', {})
    expect(apiPost.mock.calls[0]).toHaveLength(2)
    expect(result).toEqual({ order_id: 'ordre-1', status: 'cancellada' })
    expect(store.reserved).toBe(0)
    expect(store.available).toBe(1000)
    expect(store.unitsAvailable(7)).toBe(5)
  })

  it('si no es poden tornar a llegir les posicions, la cancel·lació no falla', async () => {
    apiPost.mockResolvedValue({ order_id: 'ordre-1', status: 'cancellada' })
    apiGet.mockImplementation(async (path) => {
      if (path === '/account/balance') return { balance: '1000.00', reserved: '0' }
      throw new ApiError(500, 'Error')
    })

    await expect(store.cancelOrder('ordre-1')).resolves.toMatchObject({ status: 'cancellada' })
  })

  it("si la cancel·lació falla, llança l'error i no torna a llegir res", async () => {
    const failure = new ApiError(409, 'Aquesta ordre ja no es pot cancel·lar.')
    apiPost.mockRejectedValue(failure)

    await expect(store.cancelOrder('ordre-1')).rejects.toBe(failure)
    expect(apiGet).not.toHaveBeenCalled()
  })
})
