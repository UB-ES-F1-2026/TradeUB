import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
}))

import { ApiError, apiGet, apiPost, apiPut } from '../services/api'
import { useAccountStore } from '../stores/account'
import { formatCurrency } from '../utils/currency'
import CardForm from '../components/CardForm.vue'

const SAN = { id: 1, ticker: 'SAN', name: 'Banco Santander' }
const CATALOG = [SAN, { id: 2, ticker: 'BTC', name: 'Bitcoin' }]

// GET /card i GET /assets en muntar
function mockCard(card) {
  apiGet.mockImplementation((path) => Promise.resolve(path === '/card' ? card : CATALOG))
}

async function mountCard(card = { asset: null, round_up_pending: '0' }) {
  mockCard(card)
  const wrapper = mount(CardForm)
  await flushPromises()
  return wrapper
}

async function pay(wrapper, merchant, amount) {
  await wrapper.get('[data-test="card-merchant"]').setValue(merchant)
  await wrapper.get('[data-test="card-amount"]').setValue(amount)
  await wrapper.get('[data-test="card-payment"]').trigger('submit')
  await flushPromises()
}

describe('CardForm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it("sense targeta mostra el selector d'actius del catàleg i, en activar-la, l'actiu i l'acumulat", async () => {
    apiPut.mockResolvedValue({ asset: SAN, round_up_pending: '0' })
    const wrapper = await mountCard()

    const options = wrapper.findAll('[data-test="card-asset"] option').map((o) => o.text())
    expect(options).toEqual(['Selecciona una opció', 'Banco Santander (SAN)', 'Bitcoin (BTC)'])
    expect(wrapper.find('[data-test="card-payment"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="card-visual"]').text()).toContain('Sense activar')

    await wrapper.get('[data-test="card-activate"]').trigger('submit')
    await flushPromises()
    expect(apiPut).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain("Tria l'actiu on vols invertir els arrodoniments.")

    await wrapper.get('[data-test="card-asset"]').setValue('SAN')
    await wrapper.get('[data-test="card-activate"]').trigger('submit')
    await flushPromises()

    expect(apiPut).toHaveBeenCalledWith('/card', { ticker: 'SAN' })
    expect(wrapper.get('[data-test="card-asset-name"]').text()).toBe('Banco Santander (SAN)')
    expect(wrapper.get('[data-test="card-round-up"]').text()).toBe(formatCurrency(0))
    expect(wrapper.find('[data-test="card-payment"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="card-visual"]').text()).toContain('Arrodoniments · SAN')
  })

  it("amb la targeta activada, un pagament descompta el saldo i mostra l'arrodoniment acumulat", async () => {
    apiPost.mockResolvedValue({
      merchant: 'Cafeteria', amount: '2.35', round_up: '0.65', round_up_pending: '0.65', balance: '97.65',
      investment: null,
    })
    const wrapper = await mountCard({ asset: SAN, round_up_pending: '0' })
    const account = useAccountStore()
    account.balance = 100

    await pay(wrapper, 'Cafeteria', '2,35')

    expect(apiPost).toHaveBeenCalledWith(
      '/card/payments', { merchant: 'Cafeteria', amount: '2.35' }, { 'Idempotency-Key': expect.any(String) }
    )
    expect(account.balance).toBe(97.65)
    expect(wrapper.get('[data-test="card-round-up"]').text()).toBe(formatCurrency(0.65))
    expect(wrapper.text()).toContain(`Pagament de ${formatCurrency(2.35)} a Cafeteria. Arrodoniment: ${formatCurrency(0.65)}.`)
    expect(wrapper.find('[data-test="card-investment"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="card-merchant"]').element.value).toBe('')
  })

  it("no crida el backend sense comerç o amb un import que no és vàlid", async () => {
    const wrapper = await mountCard({ asset: SAN, round_up_pending: '0' })

    await pay(wrapper, ' ', '0')

    expect(apiPost).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Introdueix el nom del comerç.')
    expect(wrapper.text()).toContain("L'import ha de ser superior a 0 €.")
  })

  it('amb saldo insuficient mostra el missatge del backend i el saldo no canvia', async () => {
    apiPost.mockRejectedValue(new ApiError(422, 'Saldo insuficient'))
    const wrapper = await mountCard({ asset: SAN, round_up_pending: '0.40' })
    const account = useAccountStore()
    account.balance = 1

    await pay(wrapper, 'Llibreria', '30')

    expect(wrapper.text()).toContain('Saldo insuficient')
    expect(account.balance).toBe(1)
    expect(wrapper.get('[data-test="card-round-up"]').text()).toBe(formatCurrency(0.4))
  })

  it('si no arriba al backend, avisa que el saldo no ha canviat', async () => {
    apiPost.mockRejectedValue(new TypeError('Failed to fetch'))
    const wrapper = await mountCard({ asset: SAN, round_up_pending: '0' })

    await pay(wrapper, 'Llibreria', '3')

    expect(wrapper.text()).toContain("No s'ha pogut processar el pagament. El teu saldo no ha canviat.")
  })

  it("després d'un error, reintentar el mateix pagament conserva la clau d'idempotència i canviar-lo en genera una de nova", async () => {
    apiPost.mockRejectedValue(new TypeError('Failed to fetch'))
    const wrapper = await mountCard({ asset: SAN, round_up_pending: '0' })

    await pay(wrapper, 'Llibreria', '3')
    await wrapper.get('[data-test="card-payment"]').trigger('submit')
    await flushPromises()
    await wrapper.get('[data-test="card-amount"]').setValue('4')
    await wrapper.get('[data-test="card-payment"]').trigger('submit')
    await flushPromises()

    const [first, retry, edited] = apiPost.mock.calls.map(([, , headers]) => headers['Idempotency-Key'])
    expect(retry).toBe(first)
    expect(edited).not.toBe(first)
  })

  it.each([
    ['executada', `s'han invertit ${formatCurrency(1.15)} en SAN.`],
    ['pendent', `la compra de ${formatCurrency(1.15)} en SAN queda pendent fins a l'obertura del mercat.`],
  ])("quan l'acumulat arriba a 1 € diu que s'ha comprat (%s)", async (status, text) => {
    apiPost.mockResolvedValue({
      merchant: 'Fleca', amount: '1.50', round_up: '0.50', round_up_pending: '0', balance: '96.98',
      investment: { order_id: 7, status, amount: '1.15' },
    })
    const wrapper = await mountCard({ asset: SAN, round_up_pending: '0.65' })

    await pay(wrapper, 'Fleca', '1,50')

    expect(wrapper.get('[data-test="card-investment"]').text()).toContain(text)
    expect(wrapper.get('[data-test="card-round-up"]').text()).toBe(formatCurrency(0))
  })

  it('si la targeta no es pot llegir mostra un error en lloc del formulari', async () => {
    apiGet.mockRejectedValue(new ApiError(500, "No s'ha pogut recuperar la targeta"))
    const wrapper = mount(CardForm)
    await flushPromises()

    expect(wrapper.text()).toContain("No s'ha pogut carregar la targeta. Torna-ho a provar.")
    expect(wrapper.find('[data-test="card-activate"]').exists()).toBe(false)
  })
})
