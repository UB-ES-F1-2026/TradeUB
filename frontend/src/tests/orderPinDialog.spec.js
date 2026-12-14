import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

import { apiGet, ApiError } from '../services/api'
import { useProfileStore } from '../stores/profile'
import OrderPinDialog from '../components/OrderPinDialog.vue'

// Respostes de POST /orders/buy: executada i pendent (US6.6)
const EXECUTED = {
  order_id: 'o-1', status: 'executada', price: '212.870000', units: '3', cost: '638.61', commission: '1.00',
  total: '639.61',
}
const PENDING = { order_id: 'o-2', status: 'pendent', price: '212.860000', commission: '1.00', total: '639.58' }

// Detall de GET /orders/{id} (US6.5)
const DETAIL = {
  id: 'o-1', side: 'compra', status: 'executada', asset: { id: 7, name: 'Apple Inc.', ticker: 'AAPL' },
  units: '3.00000000', price: '212.870000', amount: '638.61', commission: '1.00', total: '639.61',
  created_at: '2026-11-26T09:42:00+00:00', executed_at: '2026-11-26T09:42:00+00:00', balance_after: '9360.39',
}

const title = (wrapper) => wrapper.get('h2').text()

async function mountDialog(confirm, { side = 'compra' } = {}) {
  // El diàleg del PIN no consulta GET /profile/pin si ja se sap que n'hi ha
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
  const wrapper = mount(OrderPinDialog, {
    props: { open: false, side, units: 3, ticker: 'AAPL', confirm },
    slots: { default: '3 unitats de AAPL per 639,58 €' },
    global: { plugins: [router] },
    attachTo: document.body,
  })
  // S'obre després de muntar, com quan la targeta prem "Continua"
  await wrapper.setProps({ open: true })
  await flushPromises()
  return wrapper
}

async function confirmPin(wrapper) {
  await wrapper.get('[data-test="pin-input"]').setValue('1234')
  await wrapper.get('[data-test="pin-dialog"]').trigger('submit')
  await flushPromises()
}

describe('OrderPinDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    document.body.innerHTML = ''
  })

  it('abans de confirmar demana el PIN amb el resum de l\'operació', async () => {
    const wrapper = await mountDialog(vi.fn())

    expect(title(wrapper)).toBe('Confirma la compra')
    expect(wrapper.text()).toContain('3 unitats de AAPL per 639,58 €')
    expect(wrapper.find('[data-test="order-result"]').exists()).toBe(false)
  })

  // C1
  it('amb el PIN correcte, el mateix diàleg mostra la compra executada amb les dades del criteri', async () => {
    const wrapper = await mountDialog(vi.fn().mockResolvedValue(EXECUTED))

    await confirmPin(wrapper)

    expect(title(wrapper)).toBe('Compra executada')
    expect(wrapper.find('[data-test="pin-dialog"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="order-concept"]').text()).toBe('Compra de 3 AAPL')
    expect(wrapper.get('[data-test="order-status"]').text()).toBe('Executada')
    expect(wrapper.get('[data-test="order-units"]').text()).toContain('3 AAPL')
    expect(wrapper.get('[data-test="order-price"]').text()).toContain("Preu d'execució")
    expect(wrapper.get('[data-test="order-commission"]').text()).toContain('Comissió')
    expect(wrapper.get('[data-test="order-total"]').text()).toContain('Total carregat')
    expect(wrapper.find('[data-test="order-result-note"]').exists()).toBe(false)
  })

  it('a la venda el títol és "Venda executada"', async () => {
    const wrapper = await mountDialog(vi.fn().mockResolvedValue({ ...EXECUTED, net: '637.61' }), { side: 'venda' })

    await confirmPin(wrapper)

    expect(title(wrapper)).toBe('Venda executada')
    expect(wrapper.get('[data-test="order-total"]').text()).toContain('Import net abonat')
  })

  // C2
  it("si l'ordre ha quedat pendent, mostra \"Ordre pendent\" i recorda que s'executarà a l'obertura", async () => {
    const wrapper = await mountDialog(vi.fn().mockResolvedValue(PENDING))

    await confirmPin(wrapper)

    expect(title(wrapper)).toBe('Ordre pendent')
    expect(wrapper.get('[data-test="order-status"]').text()).toBe('Pendent')
    expect(wrapper.get('[data-test="order-result-note"]').text())
      .toBe("L'ordre s'executarà a l'obertura al preu d'aquell moment.")
    expect(wrapper.get('[data-test="order-total"]').text()).toContain('Total estimat')
  })

  // C3
  it('"Veure detall" substitueix el resultat pel detall de l\'operació, dins del mateix diàleg', async () => {
    const wrapper = await mountDialog(vi.fn().mockResolvedValue(EXECUTED))
    await confirmPin(wrapper)
    apiGet.mockResolvedValue(DETAIL)

    await wrapper.get('[data-test="order-result-detail"]').trigger('click')
    await flushPromises()

    expect(apiGet).toHaveBeenCalledWith('/orders/o-1')
    expect(title(wrapper)).toBe("Detall de l'operació")
    expect(wrapper.findAll('dialog')).toHaveLength(1)
    expect(wrapper.text()).toContain('Operació')
    expect(wrapper.find('[data-test="order-result-detail"]').exists()).toBe(false)
  })

  it('"Tanca" demana tancar el resultat i la targeta, i hi deixa el focus abans', async () => {
    const wrapper = await mountDialog(vi.fn().mockResolvedValue(EXECUTED))
    await confirmPin(wrapper)

    expect(document.activeElement).toBe(wrapper.get('[data-test="order-result-close"]').element)
    await wrapper.get('[data-test="order-result-close"]').trigger('click')

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('cancel')).toBeUndefined()
  })

  it('Esc cancel·la abans de confirmar, i amb el resultat és com "Tanca"', async () => {
    const wrapper = await mountDialog(vi.fn().mockResolvedValue(EXECUTED))

    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('cancel')).toHaveLength(1)

    await confirmPin(wrapper)
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  // C4
  it("si l'operació falla no hi ha resultat: l'error passa a la targeta", async () => {
    const error = new ApiError(500, "No s'ha pogut processar la compra. El teu saldo no ha canviat.")
    const wrapper = await mountDialog(vi.fn().mockRejectedValue(error))

    await confirmPin(wrapper)

    expect(wrapper.emitted('error')).toEqual([[error]])
    expect(wrapper.find('[data-test="order-result"]').exists()).toBe(false)
  })

  it('en tornar-lo a obrir comença pel PIN', async () => {
    const wrapper = await mountDialog(vi.fn().mockResolvedValue(EXECUTED))
    await confirmPin(wrapper)

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(title(wrapper)).toBe('Confirma la compra')
    expect(wrapper.find('[data-test="pin-input"]').exists()).toBe(true)
  })
})
