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
import SellCard from '../components/SellCard.vue'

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
const FAILED = "No s'ha pogut processar la venda. El teu saldo no ha canviat."
const NOT_ENOUGH = "No tens prou unitats d'aquest actiu per vendre."
const eur = (amount) => formatCurrency(amount, 'EUR')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

async function mountCard({ held = 5, free = held, balance = 100, asset = ASSET } = {}) {
  const account = useAccountStore()
  account.balance = balance
  // Com GET /account/positions: les unitats de la posició i les lliures (US6.6)
  apiGet.mockResolvedValue([{ asset_id: ASSET.id, units: String(held), available_units: free }])
  await account.fetchPositions()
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
  const wrapper = mount(SellCard, { props: { asset }, global: { plugins: [router] } })
  await flushPromises()
  return { wrapper }
}

async function chooseMode(wrapper, mode) {
  await wrapper.get(`[data-test="sell-mode"] input[value="${mode}"]`).setValue()
}

async function typeUnits(wrapper, units) {
  if (!wrapper.find('[data-test="sell-units"]').exists()) await chooseMode(wrapper, 'units')
  await wrapper.get('[data-test="sell-units"]').setValue(units)
}

async function continueWithAmount(wrapper, amount) {
  if (!wrapper.find('[data-test="sell-amount-input"]').exists()) await chooseMode(wrapper, 'amount')
  await wrapper.get('[data-test="sell-amount-input"]').setValue(amount)
  await wrapper.get('[data-test="sell-units-form"]').trigger('submit')
  await flushPromises()
}

async function continueWith(wrapper, units) {
  await typeUnits(wrapper, units)
  await wrapper.get('[data-test="sell-units-form"]').trigger('submit')
  await flushPromises()
}

async function confirmWith(wrapper, pin) {
  await wrapper.get('[data-test="pin-input"]').setValue(pin)
  await wrapper.get('[data-test="pin-dialog"]').trigger('submit')
  await flushPromises()
}

describe('SellCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  describe('import net', () => {
    it("mostra l'actiu, el preu per unitat i les unitats que es tenen", async () => {
      const { wrapper } = await mountCard({ held: 5 })

      expect(wrapper.text()).toContain('Apple Inc.')
      expect(wrapper.get('[data-test="unit-price-value"]').text()).toBe(eur(10.1))
      expect(wrapper.get('[data-test="unit-price"]').text()).toContain('per unitat')
      expect(wrapper.get('[data-test="unit-price-change"]').text().replace(/\s/g, ' ')).toBe('+1,07 %')
      expect(wrapper.get('[data-test="unit-price-time"]').text()).toBe('12:37:05')
      expect(wrapper.text()).toContain('Tens 5 AAPL lliures. Fins a 8 decimals.')
      expect(wrapper.find('[data-test="sell-summary"]').exists()).toBe(false)
    })

    it("amb unitats vàlides mostra l'import, la comissió descomptada i l'import net", async () => {
      const { wrapper } = await mountCard()

      await typeUnits(wrapper, '3')

      expect(wrapper.get('[data-test="sell-amount"]').text()).toBe(eur(30.3))
      expect(wrapper.get('[data-test="sell-commission"]').text()).toBe(`−${eur(0.31)}`)
      expect(wrapper.get('[data-test="sell-net"]').text()).toBe(eur(29.99))
      expect(wrapper.text()).toContain('Import (3 AAPL)')
    })

    it("quan arriba un preu nou, l'import, la comissió i l'import net es recalculen", async () => {
      const { wrapper } = await mountCard()
      await typeUnits(wrapper, '3')

      await wrapper.setProps({ asset: { ...ASSET, price: '10.00', price_at: '2026-11-30T11:37:06+00:00' } })

      expect(wrapper.get('[data-test="unit-price-value"]').text()).toBe(eur(10))
      expect(wrapper.get('[data-test="sell-amount"]').text()).toBe(eur(30))
      expect(wrapper.get('[data-test="sell-commission"]').text()).toBe(`−${eur(0.3)}`)
      expect(wrapper.get('[data-test="sell-net"]').text()).toBe(eur(29.7))
    })

    it('amb més unitats de les que es tenen avisa, desactiva "Continua" i no mostra la revisió', async () => {
      const { wrapper } = await mountCard({ held: 2 })

      await typeUnits(wrapper, '3')

      expect(wrapper.text()).toContain(NOT_ENOUGH)
      expect(wrapper.get('[data-test="sell-continue"]').attributes('disabled')).toBeDefined()
      expect(wrapper.find('[data-test="sell-summary"]').exists()).toBe(false)
    })

    it('es poden vendre totes les unitats de la posició', async () => {
      const { wrapper } = await mountCard({ held: 3 })

      await continueWith(wrapper, '3')

      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(true)
    })

    it("amb unitats no vàlides mostra l'error i no passa al PIN", async () => {
      const { wrapper } = await mountCard()

      await continueWith(wrapper, 'abc')

      expect(wrapper.text()).toContain('Les unitats han de ser un nombre positiu.')
      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
    })

    it('"Cancel·la" tanca la targeta', async () => {
      const { wrapper } = await mountCard()

      await wrapper.get('[data-test="sell-cancel"]').trigger('click')

      expect(wrapper.emitted('close')).toHaveLength(1)
    })
  })

  describe('PIN', () => {
    it('"Continua" obre el diàleg del PIN amb el resum', async () => {
      const { wrapper } = await mountCard()

      await continueWith(wrapper, '3')

      expect(wrapper.get('[data-test="ui-dialog"] h2').text()).toBe('Confirma la venda')
      expect(wrapper.get('[data-test="pin-dialog"]').text()).toContain(`3 unitats de AAPL. Rebràs ${eur(29.99)}`)
    })

    it('ven amb el PIN a la capçalera, actualitza el saldo i la posició i en mostra el resultat', async () => {
      apiPost.mockResolvedValue({
        order_id: 'o-1', status: 'executada', price: '10.10', balance: '129.99', units: '2', amount: '30.30',
        commission: '0.31', net: '29.99',
      })
      const { wrapper } = await mountCard({ held: 5, balance: 100 })
      await continueWith(wrapper, '3')
      // Després de la venda es tornen a llegir les posicions
      apiGet.mockResolvedValue([{ asset_id: 7, units: '2.00000000', available_units: 2 }])

      await confirmWith(wrapper, '1234')

      expect(apiPost).toHaveBeenCalledWith(
        '/orders/sell',
        { asset_id: 7, units: '3' },
        { 'X-PIN': '1234', 'Idempotency-Key': expect.stringMatching(UUID) },
      )
      expect(useAccountStore().balance).toBe(129.99)
      expect(useAccountStore().unitsHeld(7)).toBe(2)
      expect(wrapper.text()).toContain('Venda executada')
      expect(wrapper.get('[data-test="order-concept"]').text()).toBe('Venda de 3 AAPL')
      // US6.3: el diàleg mostra el resultat i la targeta es tanca quan l'usuari el tanca
      expect(wrapper.emitted('close')).toBeUndefined()
      await wrapper.get('[data-test="order-result-close"]').trigger('click')
      expect(wrapper.emitted('close')).toHaveLength(1)
    })

    it('amb el PIN incorrecte el diàleg es queda obert i no ven', async () => {
      apiPost.mockRejectedValue(new ApiError(403, 'El PIN introduït és incorrecte.'))
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '9999')

      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(true)
      expect(wrapper.text()).toContain('El PIN introduït és incorrecte.')
      expect(useAccountStore().unitsHeld(7)).toBe(5)
      expect(wrapper.emitted('close')).toBeUndefined()
    })

    it('"Cancel·la" del diàleg no ven i conserva les unitats', async () => {
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await wrapper.get('[data-test="pin-cancel"]').trigger('click')

      expect(apiPost).not.toHaveBeenCalled()
      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
      expect(wrapper.get('[data-test="sell-units"]').element.value).toBe('3')
    })
  })

  describe('errors del backend', () => {
    it('si ja no hi ha prou unitats tanca el diàleg, avisa al camp i torna a llegir les posicions', async () => {
      apiPost.mockRejectedValue(new ApiError(422, NOT_ENOUGH))
      const { wrapper } = await mountCard({ held: 5 })
      apiGet.mockResolvedValue([{ asset_id: 7, units: 1 }])
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '1234')

      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
      expect(wrapper.text()).toContain(NOT_ENOUGH)
      expect(apiGet).toHaveBeenCalledWith('/account/positions')
      expect(useAccountStore().unitsHeld(7)).toBe(1)
    })

    it("si l'actiu no existeix mostra el missatge del backend", async () => {
      apiPost.mockRejectedValue(new ApiError(404, 'Actiu no trobat'))
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '1234')

      expect(wrapper.get('[data-test="sell-error"]').text()).toBe('Actiu no trobat')
    })

    it('qualsevol altre error mostra el missatge genèric', async () => {
      apiPost.mockRejectedValue(new ApiError(500, 'Error intern'))
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')

      await confirmWith(wrapper, '1234')

      expect(wrapper.get('[data-test="sell-error"]').text()).toBe(FAILED)
      expect(wrapper.emitted('close')).toBeUndefined()
    })
  })

  describe('ordres pendents (US6.6)', () => {
    const keyOf = (call) => call[2]['Idempotency-Key']

    it('només es poden vendre les unitats lliures, i la pista diu quantes són en ordres pendents', async () => {
      const { wrapper } = await mountCard({ held: 5, free: 2 })

      expect(wrapper.text()).toContain('Tens 2 AAPL lliures, 3 en ordres pendents.')

      await typeUnits(wrapper, '3')

      expect(wrapper.text()).toContain(NOT_ENOUGH)
      expect(wrapper.get('[data-test="sell-continue"]').attributes('disabled')).toBeDefined()
    })

    it('les unitats lliures es poden vendre', async () => {
      const { wrapper } = await mountCard({ held: 5, free: 2 })

      await continueWith(wrapper, '2')

      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(true)
    })

    it("amb el mercat tancat, el diàleg del PIN avisa que l'ordre s'executarà a l'obertura", async () => {
      const { wrapper } = await mountCard({ asset: { ...ASSET, market_open: false } })

      await continueWith(wrapper, '3')

      expect(wrapper.get('[data-test="market-closed-notice"]').text()).toBe(
        "El mercat està tancat. L'ordre s'executarà a l'obertura al preu d'aquell moment.",
      )
    })

    it('una venda pendent no canvia la posició, però sí les unitats lliures', async () => {
      apiPost.mockResolvedValue({ status: 'pendent', price: '10.10', balance: '100.00', units: '2', net: '29.99' })
      const { wrapper } = await mountCard({ held: 5, asset: { ...ASSET, market_open: false } })
      await continueWith(wrapper, '3')
      apiGet.mockResolvedValue([{ asset_id: 7, units: '5.00000000', available_units: 2 }])

      await confirmWith(wrapper, '1234')

      expect(apiGet).toHaveBeenLastCalledWith('/account/positions')
      expect(useAccountStore().unitsHeld(7)).toBe(5)
      expect(useAccountStore().unitsAvailable(7)).toBe(2)
      expect(wrapper.text()).toContain('Ordre pendent')
      // US6.3: el diàleg mostra el resultat i la targeta es tanca quan l'usuari el tanca
      expect(wrapper.emitted('close')).toBeUndefined()
      await wrapper.get('[data-test="order-result-close"]').trigger('click')
      expect(wrapper.emitted('close')).toHaveLength(1)
    })

    it("després d'un error, tornar a confirmar la mateixa venda reutilitza la clau", async () => {
      apiPost.mockRejectedValueOnce(new ApiError(500, 'Error intern'))
      apiPost.mockResolvedValueOnce({ balance: '129.99', units: '2' })
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')
      await confirmWith(wrapper, '1234')

      await wrapper.get('[data-test="sell-units-form"]').trigger('submit')
      await flushPromises()
      await confirmWith(wrapper, '1234')

      expect(apiPost).toHaveBeenCalledTimes(2)
      expect(keyOf(apiPost.mock.calls[1])).toBe(keyOf(apiPost.mock.calls[0]))
    })

    it('canviar les unitats genera una clau nova', async () => {
      apiPost.mockRejectedValueOnce(new ApiError(500, 'Error intern'))
      apiPost.mockResolvedValueOnce({ balance: '120.00', units: '3' })
      const { wrapper } = await mountCard()
      await continueWith(wrapper, '3')
      await confirmWith(wrapper, '1234')

      await continueWith(wrapper, '2')
      await confirmWith(wrapper, '1234')

      expect(keyOf(apiPost.mock.calls[1])).not.toBe(keyOf(apiPost.mock.calls[0]))
    })
  })

  describe('fraccions, import i "Ven-ho tot" (US14.1)', () => {
    const BITCOIN = { ...ASSET, id: 7, name: 'Bitcoin', ticker: 'BTC', type: 'cripto', price: '81245.30' }

    it("s'obre en Unitats, amb les unitats lliures amb decimals a la pista", async () => {
      const { wrapper } = await mountCard({ held: '0.0125', free: '0.0125', asset: BITCOIN })

      expect(wrapper.get('[data-test="sell-mode"] input[value="units"]').element.checked).toBe(true)
      expect(wrapper.text()).toContain('Tens 0,0125 BTC lliures. Fins a 8 decimals.')
    })

    it('"Ven-ho tot" posa totes les unitats lliures i mostra l\'import net (mock del PO)', async () => {
      const { wrapper } = await mountCard({ held: '0.0125', free: '0.0125', asset: BITCOIN })
      await chooseMode(wrapper, 'amount')

      await wrapper.get('[data-test="sell-all"]').trigger('click')

      expect(wrapper.get('[data-test="sell-units"]').element.value).toBe('0,0125')
      expect(wrapper.text()).toContain('Import (0,0125 BTC)')
      expect(wrapper.get('[data-test="sell-amount"]').text()).toBe(eur(1015.57))
      expect(wrapper.get('[data-test="sell-commission"]').text()).toBe(`−${eur(1)}`)
      expect(wrapper.get('[data-test="sell-net"]').text()).toBe(eur(1014.57))
    })

    it("\"Ven-ho tot\" no té el mínim d'1 €, però sí que l'import cobreixi la comissió", async () => {
      // 0,05 unitats a 10,10 € són 0,51 €
      const { wrapper } = await mountCard({ held: '0.05', free: '0.05' })
      await wrapper.get('[data-test="sell-all"]').trigger('click')
      await wrapper.get('[data-test="sell-units-form"]').trigger('submit')
      await flushPromises()

      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(true)
    })

    it("vendre menys de totes les unitats per menys d'1 € avisa del mínim", async () => {
      const { wrapper } = await mountCard({ held: '1' })

      await continueWith(wrapper, '0,05')

      expect(wrapper.text()).toContain("L'import mínim és d'1 €.")
      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
    })

    it("una posició de menys de 0,02 € no es pot vendre: la comissió s'ho emporta tot", async () => {
      // 0,0009 unitats a 10,10 € són 0,01 €, i la comissió també
      const { wrapper } = await mountCard({ held: '0.0009', free: '0.0009' })

      await wrapper.get('[data-test="sell-all"]').trigger('click')
      await wrapper.get('[data-test="sell-units-form"]').trigger('submit')
      await flushPromises()

      expect(wrapper.text()).toContain("L'import de la venda no cobreix la comissió.")
      expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
    })

    it('per import ven les unitats que en resulten i envia l\'amount com a text', async () => {
      apiPost.mockResolvedValue({
        order_id: 'o-1', status: 'executada', price: '81245.30', balance: '199.00', units: '0.01126916',
        order_units: '0.00123084', amount: '100.00', commission: '1.00', net: '99.00',
      })
      const { wrapper } = await mountCard({ held: '0.0125', free: '0.0125', asset: BITCOIN })

      await continueWithAmount(wrapper, '100')
      expect(wrapper.get('[data-test="sell-result-units"]').text()).toBe('0,00123084 BTC')
      expect(wrapper.get('[data-test="sell-net"]').text()).toBe(eur(99))
      await confirmWith(wrapper, '1234')

      expect(apiPost.mock.calls[0][1]).toEqual({ asset_id: 7, amount: '100.00' })
      expect(wrapper.get('[data-test="order-concept"]').text()).toBe('Venda de 0,00123084 BTC')
    })

    it('per import, més del que valen les unitats lliures avisa i desactiva "Continua"', async () => {
      const { wrapper } = await mountCard({ held: '0.0125', free: '0.0125', asset: BITCOIN })
      await chooseMode(wrapper, 'amount')

      await wrapper.get('[data-test="sell-amount-input"]').setValue('2000')

      expect(wrapper.text()).toContain(NOT_ENOUGH)
      expect(wrapper.get('[data-test="sell-continue"]').attributes('disabled')).toBeDefined()
    })
  })
})
