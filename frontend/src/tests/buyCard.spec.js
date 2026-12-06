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
import { useAccountStore } from '../stores/account'
import { useProfileStore } from '../stores/profile'
import { formatCurrency } from '../utils/currency'
import BuyCard from '../components/BuyCard.vue'

// Fila de la cerca amb el preu en directe (US5.6). 11:37:05 UTC són les 12:37:05 a Madrid
const ASSET = {
  id: 7,
  name: 'Apple Inc.',
  ticker: 'AAPL',
  type: 'accio',
  price: '10.10',
  price_at: '2026-11-30T11:37:05+00:00',
  daily_change_pct: 1.07,
  market_open: true,
}
const FAILED = "No s'ha pogut processar la compra. El teu saldo no ha canviat."
const eur = (amount) => formatCurrency(amount, 'EUR')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

async function mountCard({ balance = 100, reserved = 0, asset = ASSET } = {}) {
  useAccountStore().balance = balance
  useAccountStore().reserved = reserved
  // El diàleg del PIN no consulta GET /profile/pin si ja se sap que n'hi ha (els casos sense PIN, a pinDialog.spec.js)
  useProfileStore().pinConfigured = true
  const blank = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/actius', component: blank },
      { path: '/perfil', name: 'perfil', component: blank },
    ],
  })
  router.push('/actius')
  await router.isReady()
  const wrapper = mount(BuyCard, { props: { asset }, global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

// La targeta s'obre en Import (US14.1): les proves de les unitats passen primer a Unitats
async function chooseMode(wrapper, mode) {
  await wrapper.get(`[data-test="buy-mode"] input[value="${mode}"]`).setValue()
}

async function typeUnits(wrapper, units) {
  if (!wrapper.find('[data-test="buy-units"]').exists()) await chooseMode(wrapper, 'units')
  await wrapper.get('[data-test="buy-units"]').setValue(units)
}

async function typeAmount(wrapper, amount) {
  await wrapper.get('[data-test="buy-amount"]').setValue(amount)
}

async function continueWithAmount(wrapper, amount) {
  await typeAmount(wrapper, amount)
  await wrapper.get('[data-test="buy-units-form"]').trigger('submit')
  await flushPromises()
}

async function continueWith(wrapper, units) {
  await typeUnits(wrapper, units)
  await wrapper.get('[data-test="buy-units-form"]').trigger('submit')
  await flushPromises()
}

async function confirmWith(wrapper, pin) {
  await wrapper.get('[data-test="pin-input"]').setValue(pin)
  await wrapper.get('[data-test="pin-dialog"]').trigger('submit')
  await flushPromises()
}

describe('BuyCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  describe('revisió del cost', () => {
    it("mostra l'actiu i el preu per unitat", async () => {
      const { wrapper } = await mountCard()

      expect(wrapper.text()).toContain('Apple Inc.')
      expect(wrapper.get('[data-test="unit-price-value"]').text()).toBe(eur(10.1))
      expect(wrapper.get('[data-test="unit-price"]').text()).toContain('per unitat')
      expect(wrapper.get('[data-test="unit-price-change"]').text().replace(/\s/g, ' ')).toBe('+1,07 %')
      expect(wrapper.get('[data-test="unit-price-time"]').text()).toBe('12:37:05')
      expect(wrapper.find('[data-test="buy-summary"]').exists()).toBe(false)
    })

    it('amb unitats vàlides mostra el cost, la comissió, el total i el saldo restant', async () => {
      const { wrapper } = await mountCard({ balance: 100 })

      await typeUnits(wrapper, '3')

      expect(wrapper.get('[data-test="buy-cost"]').text()).toBe(eur(30.3))
      expect(wrapper.get('[data-test="buy-commission"]').text()).toBe(eur(0.31))
      expect(wrapper.get('[data-test="buy-total"]').text()).toBe(eur(30.61))
      expect(wrapper.get('[data-test="buy-remaining"]').text()).toBe(eur(69.39))
      expect(wrapper.text()).toContain('Import (3 unitats)')
    })

    it('quan arriba un preu nou, el preu per unitat, el cost, la comissió i el total es recalculen', async () => {
      const { wrapper } = await mountCard({ balance: 100 })
      await typeUnits(wrapper, '3')

      await wrapper.setProps({ asset: { ...ASSET, price: '10.20', price_at: '2026-11-30T11:37:06+00:00' } })

      expect(wrapper.get('[data-test="unit-price-value"]').text()).toBe(eur(10.2))
      expect(wrapper.get('[data-test="unit-price-time"]').text()).toBe('12:37:06')
      expect(wrapper.get('[data-test="buy-cost"]').text()).toBe(eur(30.6))
      expect(wrapper.get('[data-test="buy-commission"]').text()).toBe(eur(0.31))
      expect(wrapper.get('[data-test="buy-total"]').text()).toBe(eur(30.91))
      expect(wrapper.get('[data-test="buy-remaining"]').text()).toBe(eur(69.09))
    })

    it("amb el mercat tancat mostra la lluna i l'hora del tancament", async () => {
      const { wrapper } = await mountCard()

      await wrapper.setProps({ asset: { ...ASSET, price_at: '2026-11-27T21:59:59+00:00', market_open: false } })

      expect(wrapper.get('[data-test="unit-price"] [data-test="market-closed"]').text()).toBe('Mercat tancat · 23:00')
      expect(wrapper.find('[data-test="unit-price-time"]').exists()).toBe(false)
    })

    it('sense saldo suficient avisa, desactiva "Continua" i no mostra el saldo restant', async () => {
      const { wrapper } = await mountCard({ balance: 20 })

      await typeUnits(wrapper, '3')

      expect(wrapper.get('[data-test="buy-insufficient"]').text()).toContain(eur(10.61))
      expect(wrapper.get('[data-test="buy-continue"]').attributes('disabled')).toBeDefined()
      expect(wrapper.find('[data-test="buy-remaining"]').exists()).toBe(false)
    })

    it('amb unitats no vàlides mostra l\'error i no passa al PIN', async () => {
      const { wrapper } = await mountCard()

      await continueWith(wrapper, 'abc')

      expect(wrapper.text()).toContain('Les unitats han de ser un nombre positiu.')
      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
    })

    it('sense el saldo carregat el demana en obrir-se', async () => {
      apiGet.mockResolvedValue({ balance: '50.00', currency: 'EUR' })
      await mountCard({ balance: null })

      expect(apiGet).toHaveBeenCalledWith('/account/balance')
    })

    it('"Cancel·la" tanca la targeta', async () => {
      const { wrapper } = await mountCard()

      await wrapper.get('[data-test="buy-cancel"]').trigger('click')

      expect(wrapper.emitted('close')).toHaveLength(1)
    })
  })

  describe('PIN', () => {
    it('"Continua" obre el diàleg del PIN amb el resum', async () => {
      const { wrapper } = await mountCard()

      await continueWith(wrapper, '3')

      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(true)
      expect(wrapper.text()).toContain(`3 unitats de AAPL per ${eur(30.61)}`)
      expect(wrapper.get('[data-test="pin-input"]').attributes('maxlength')).toBe('4')
    })

    it('un PIN amb format incorrecte no arriba al backend', async () => {
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '12')

      expect(apiPost).not.toHaveBeenCalled()
      expect(wrapper.text()).toContain('El PIN ha de tenir 4 dígits.')
    })

    it('compra amb el PIN a la capçalera, actualitza el saldo i en mostra el resultat', async () => {
      apiPost.mockResolvedValue({
        order_id: 'o-1', status: 'executada', price: '10.10', balance: '69.39', cost: '30.30', commission: '0.31',
        total: '30.61',
      })
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '1234')

      expect(apiPost).toHaveBeenCalledWith(
        '/orders/buy',
        { asset_id: 7, units: '3' },
        { 'X-PIN': '1234', 'Idempotency-Key': expect.stringMatching(UUID) },
      )
      expect(useAccountStore().balance).toBe(69.39)
      expect(wrapper.text()).toContain('Compra executada')
      expect(wrapper.get('[data-test="order-concept"]').text()).toBe('Compra de 3 AAPL')
      // US6.3: el diàleg mostra el resultat i la targeta es tanca quan l'usuari el tanca
      expect(wrapper.emitted('close')).toBeUndefined()
      await wrapper.get('[data-test="order-result-close"]').trigger('click')
      expect(wrapper.emitted('close')).toHaveLength(1)
    })

    it('amb el PIN incorrecte el diàleg es queda obert i el camp es buida', async () => {
      apiPost.mockRejectedValue(new ApiError(403, 'El PIN introduït és incorrecte.'))
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '9999')

      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(true)
      expect(wrapper.text()).toContain('El PIN introduït és incorrecte.')
      expect(wrapper.get('[data-test="pin-input"]').element.value).toBe('')
      expect(wrapper.emitted('close')).toBeUndefined()
    })

    it('sense PIN configurat porta al perfil', async () => {
      apiPost.mockRejectedValue(
        new ApiError(403, 'Cal configurar el PIN de seguretat al perfil per fer aquesta operació.'),
      )
      const { wrapper, router } = await mountCard()
      await continueWith(wrapper, '3')
      await confirmWith(wrapper, '1234')

      expect(wrapper.find('[data-test="pin-missing"]').exists()).toBe(true)
      await wrapper.get('[data-test="pin-go-profile"]').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.name).toBe('perfil')
    })

    it('"Cancel·la" torna a les unitats sense comprar i les conserva', async () => {
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await wrapper.get('[data-test="pin-cancel"]').trigger('click')

      expect(apiPost).not.toHaveBeenCalled()
      expect(wrapper.get('[data-test="buy-units"]').element.value).toBe('3')
    })
  })

  describe('errors del backend', () => {
    it('amb saldo insuficient al backend tanca el diàleg, avisa i recarrega el saldo', async () => {
      apiPost.mockRejectedValue(new ApiError(422, 'No tens saldo suficient per fer aquesta compra.'))
      apiGet.mockResolvedValue({ balance: '5.00', currency: 'EUR' })
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '1234')

      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
      expect(wrapper.get('[data-test="buy-error"]').text()).toBe('No tens saldo suficient per fer aquesta compra.')
      expect(apiGet).toHaveBeenCalledWith('/account/balance')
    })

    it("si l'actiu no existeix mostra el missatge del backend", async () => {
      apiPost.mockRejectedValue(new ApiError(404, 'Actiu no trobat'))
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '1234')

      expect(wrapper.get('[data-test="buy-error"]').text()).toBe('Actiu no trobat')
    })

    it('qualsevol altre error mostra el missatge genèric', async () => {
      apiPost.mockRejectedValue(new ApiError(500, 'Error intern'))
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '1234')

      expect(wrapper.get('[data-test="buy-error"]').text()).toBe(FAILED)
      expect(wrapper.emitted('close')).toBeUndefined()
    })
  })

  describe('ordres pendents (US6.6)', () => {
    const keyOf = (call) => call[2]['Idempotency-Key']

    it('compara el total amb el saldo disponible, sense el reservat', async () => {
      // 100 € de saldo, 80 € reservats: 3 unitats (30,61 €) no hi caben
      const { wrapper } = await mountCard({ balance: 100, reserved: 80 })

      await typeUnits(wrapper, '3')

      expect(wrapper.get('[data-test="buy-insufficient"]').text()).toContain(eur(10.61))
      expect(wrapper.get('[data-test="buy-continue"]').attributes('disabled')).toBeDefined()
    })

    it('el saldo restant és el disponible després de la compra', async () => {
      const { wrapper } = await mountCard({ balance: 100, reserved: 20 })

      await typeUnits(wrapper, '3')

      expect(wrapper.text()).toContain('Saldo disponible restant')
      expect(wrapper.get('[data-test="buy-remaining"]').text()).toBe(eur(49.39))
    })

    it('amb el mercat tancat, el diàleg del PIN avisa que l\'ordre s\'executarà a l\'obertura', async () => {
      const { wrapper } = await mountCard({ asset: { ...ASSET, market_open: false } })

      await continueWith(wrapper, '3')

      expect(wrapper.get('[data-test="market-closed-notice"]').text()).toBe(
        "El mercat està tancat. L'ordre s'executarà a l'obertura al preu d'aquell moment.",
      )
    })

    it('amb el mercat obert, el diàleg del PIN no porta l\'avís', async () => {
      const { wrapper } = await mountCard()

      await continueWith(wrapper, '3')

      expect(wrapper.find('[data-test="market-closed-notice"]').exists()).toBe(false)
    })

    it('una compra pendent torna a llegir el saldo per tenir el reservat', async () => {
      apiPost.mockResolvedValue({ status: 'pendent', price: '10.10', balance: '100.00', units: '0', total: '30.61' })
      apiGet.mockResolvedValue({ balance: '100.00', reserved: '30.61', available: '69.39', currency: 'EUR' })
      const { wrapper } = await mountCard({ asset: { ...ASSET, market_open: false } })
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '1234')

      expect(apiGet).toHaveBeenCalledWith('/account/balance')
      expect(useAccountStore().reserved).toBe(30.61)
      expect(useAccountStore().available).toBe(69.39)
      expect(wrapper.text()).toContain('Ordre pendent')
      // US6.3: el diàleg mostra el resultat i la targeta es tanca quan l'usuari el tanca
      expect(wrapper.emitted('close')).toBeUndefined()
      await wrapper.get('[data-test="order-result-close"]').trigger('click')
      expect(wrapper.emitted('close')).toHaveLength(1)
    })

    it('després d\'un error, tornar a confirmar la mateixa compra reutilitza la clau', async () => {
      apiPost.mockRejectedValueOnce(new ApiError(500, 'Error intern'))
      apiPost.mockResolvedValueOnce({ balance: '69.39', units: '3' })
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')
      await confirmWith(wrapper, '1234')

      await wrapper.get('[data-test="buy-units-form"]').trigger('submit')
      await flushPromises()
      await confirmWith(wrapper, '1234')

      expect(apiPost).toHaveBeenCalledTimes(2)
      expect(keyOf(apiPost.mock.calls[1])).toBe(keyOf(apiPost.mock.calls[0]))
    })

    it('canviar les unitats genera una clau nova', async () => {
      apiPost.mockRejectedValueOnce(new ApiError(500, 'Error intern'))
      apiPost.mockResolvedValueOnce({ balance: '79.59', units: '2' })
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')
      await confirmWith(wrapper, '1234')

      await continueWith(wrapper, '2')
      await confirmWith(wrapper, '1234')

      expect(keyOf(apiPost.mock.calls[1])).toMatch(UUID)
      expect(keyOf(apiPost.mock.calls[1])).not.toBe(keyOf(apiPost.mock.calls[0]))
    })
  })

  describe('import i unitats amb decimals (US14.1)', () => {
    const APPLE = { ...ASSET, price: '212.86' }

    it("s'obre en Import, amb el mínim a la pista i sense revisió", async () => {
      const { wrapper } = await mountCard({ asset: APPLE })

      expect(wrapper.get('[data-test="buy-mode"] input[value="amount"]').element.checked).toBe(true)
      expect(wrapper.find('[data-test="buy-units"]').exists()).toBe(false)
      expect(wrapper.text()).toContain('Import a invertir')
      expect(wrapper.text()).toContain('Mínim 1 €.')
      expect(wrapper.find('[data-test="buy-summary"]').exists()).toBe(false)
    })

    it('amb 50 € mostra les unitats resultants, l\'import, la comissió i el total (mock del PO)', async () => {
      const { wrapper } = await mountCard({ asset: APPLE, balance: 1250 })

      await typeAmount(wrapper, '50')

      expect(wrapper.get('[data-test="buy-result-units"]').text()).toBe('0,23489617 AAPL')
      expect(wrapper.get('[data-test="buy-cost"]').text()).toBe(eur(50))
      expect(wrapper.get('[data-test="buy-commission"]').text()).toBe(eur(0.5))
      expect(wrapper.get('[data-test="buy-total"]').text()).toBe(eur(50.5))
      expect(wrapper.text()).toContain('Mínim 1 €. Rebràs ≈ 0,23489617 AAPL.')
    })

    it("amb menys d'1 € avisa del mínim en prémer \"Continua\" i no passa al PIN", async () => {
      const { wrapper } = await mountCard({ asset: APPLE })

      await continueWithAmount(wrapper, '0,50')

      expect(wrapper.text()).toContain("L'import mínim és d'1 €.")
      expect(wrapper.find('[data-test="buy-summary"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
    })

    it("l'import admet 2 decimals com a màxim", async () => {
      const { wrapper } = await mountCard({ asset: APPLE })

      await continueWithAmount(wrapper, '10,555')

      expect(wrapper.text()).toContain("L'import admet 2 decimals com a màxim.")
    })

    it("compra per import: envia l'amount com a text i el resultat mostra les unitats del backend", async () => {
      apiPost.mockResolvedValue({
        order_id: 'o-1', status: 'executada', price: '212.90', balance: '1199.50', units: '1.23485204',
        order_units: '0.23485204', cost: '50.00', commission: '0.50', total: '50.50',
      })
      const { wrapper } = await mountCard({ asset: APPLE, balance: 1250 })
      await continueWithAmount(wrapper, '50')

      expect(wrapper.text()).toContain(`≈ 0,23489617 unitats de AAPL per ${eur(50.5)}`)
      await confirmWith(wrapper, '1234')

      expect(apiPost).toHaveBeenCalledWith(
        '/orders/buy',
        { asset_id: 7, amount: '50.00' },
        { 'X-PIN': '1234', 'Idempotency-Key': expect.stringMatching(UUID) },
      )
      expect(wrapper.get('[data-test="order-concept"]').text()).toBe('Compra de 0,23485204 AAPL')
    })

    it('un 422 del backend mostra el seu missatge al camp', async () => {
      apiPost.mockRejectedValue(new ApiError(422, "L'import mínim és d'1 €."))
      const { wrapper } = await mountCard({ asset: APPLE })
      await continueWithAmount(wrapper, '1')

      await confirmWith(wrapper, '1234')

      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
      expect(wrapper.text()).toContain("L'import mínim és d'1 €.")
    })

    it('en Unitats admet fins a 8 decimals, amb coma, i les envia com a text', async () => {
      apiPost.mockResolvedValue({ order_id: 'o-1', status: 'executada', price: '212.86', balance: '1197.33', units: '0.25' })
      const { wrapper } = await mountCard({ asset: APPLE, balance: 1250 })

      await continueWith(wrapper, '0,25')
      expect(wrapper.text()).toContain(`Import (0,25 unitats)`)
      await confirmWith(wrapper, '1234')

      expect(apiPost.mock.calls[0][1]).toEqual({ asset_id: 7, units: '0.25' })
    })

    it("en Unitats avisa dels decimals de més i de l'import mínim", async () => {
      const { wrapper } = await mountCard()

      await continueWith(wrapper, '0,000000001')
      expect(wrapper.text()).toContain('Les unitats admeten 8 decimals com a màxim.')

      // 0,05 unitats a 10,10 € són 0,51 €
      await continueWith(wrapper, '0,05')
      expect(wrapper.text()).toContain("L'import mínim és d'1 €.")
      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
    })

    it('canviar de mode conserva el que s\'havia escrit a cada camp', async () => {
      const { wrapper } = await mountCard({ asset: APPLE })
      await typeAmount(wrapper, '50')
      await typeUnits(wrapper, '2')

      await chooseMode(wrapper, 'amount')

      expect(wrapper.get('[data-test="buy-amount"]').element.value).toBe('50')
      await chooseMode(wrapper, 'units')
      expect(wrapper.get('[data-test="buy-units"]').element.value).toBe('2')
    })
  })
})
