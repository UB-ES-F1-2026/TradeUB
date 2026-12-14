import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))

import { apiGet, apiPost, ApiError } from '../services/api'
import OrderDetailDialog from '../components/OrderDetailDialog.vue'

const plain = (text) => text.replace(/\s/g, ' ')

const BUY = {
  id: 'ordre-1',
  side: 'compra',
  status: 'executada',
  asset: { id: 7, name: 'Apple Inc.', ticker: 'AAPL' },
  units: '3.00000000',
  price: '212.400000',
  amount: '637.20',
  commission: '1.00',
  total: '638.20',
  created_at: '2026-11-26T09:42:00+00:00',
  executed_at: '2026-11-26T09:42:00+00:00',
  balance_after: '9361.80',
}

async function mountDetail(orderId = 'ordre-1') {
  const wrapper = mount(OrderDetailDialog, { props: { orderId }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

const field = (wrapper, key) => plain(wrapper.get(`[data-test="order-${key}"] dd`).text())

describe('OrderDetailDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it("demana l'ordre i en mostra el detall amb el títol del criteri", async () => {
    apiGet.mockResolvedValue(BUY)
    const wrapper = await mountDetail()

    expect(apiGet).toHaveBeenCalledWith('/orders/ordre-1')
    expect(wrapper.get('h2').text()).toBe("Detall de l'operació")
    expect(field(wrapper, 'side')).toBe('Compra')
    expect(plain(wrapper.get('[data-test="order-headline"]').text())).toBe('−638,20 €')
    expect(wrapper.get('[data-test="order-concept"]').text()).toBe('Compra de 3 AAPL')
    expect(wrapper.get('[data-test="order-status"]').text()).toBe('Executada')
    expect(field(wrapper, 'asset')).toBe('Apple Inc. · AAPL')
    expect(field(wrapper, 'units')).toBe('3')
    expect(field(wrapper, 'price')).toBe('212,40 €')
    expect(field(wrapper, 'amount')).toBe('637,20 €')
    expect(field(wrapper, 'commission')).toBe('1,00 €')
    expect(wrapper.get('[data-test="order-total"] dt').text()).toBe('Total carregat')
    expect(field(wrapper, 'total')).toBe('638,20 €')
    expect(field(wrapper, 'balance')).toBe('9.361,80 €')
  })

  it('en una venda mostra l\'import net abonat', async () => {
    apiGet.mockResolvedValue({ ...BUY, side: 'venda', total: '636.20' })
    const wrapper = await mountDetail()

    expect(wrapper.get('[data-test="order-total"] dt').text()).toBe('Import net abonat')
    expect(field(wrapper, 'total')).toBe('636,20 €')
  })

  it('en una venda executada mostra el guany o la pèrdua entre l\'import net i el saldo (US8.8)', async () => {
    apiGet.mockResolvedValue({ ...BUY, side: 'venda', total: '636.20', realized_pnl: '6.93' })
    const wrapper = await mountDetail()

    const keys = wrapper.findAll('[data-test^="order-"].order__row').map((row) => row.attributes('data-test'))
    expect(keys.slice(-3)).toEqual(['order-total', 'order-realized-pnl', 'order-balance'])
    expect(wrapper.get('[data-test="order-realized-pnl"] dt').text()).toBe('Guany o pèrdua')
    expect(field(wrapper, 'realized-pnl')).toBe('+6,93 €')
    expect(wrapper.get('[data-test="order-realized-pnl"] dd').classes()).toContain('order__value--up')
  })

  it('una venda amb pèrdua la mostra amb el signe menys i en vermell (US8.8)', async () => {
    apiGet.mockResolvedValue({ ...BUY, side: 'venda', total: '636.20', realized_pnl: '-4.10' })
    const wrapper = await mountDetail()

    expect(field(wrapper, 'realized-pnl')).toBe('−4,10 €')
    expect(wrapper.get('[data-test="order-realized-pnl"] dd').classes()).toContain('order__value--down')
  })

  it('una compra o una venda sense resultat no mostren la fila (US8.8)', async () => {
    apiGet.mockResolvedValue({ ...BUY, realized_pnl: null })
    const wrapper = await mountDetail()

    expect(wrapper.find('[data-test="order-realized-pnl"]').exists()).toBe(false)
  })

  it("si l'ordre no existeix mostra el missatge del backend", async () => {
    apiGet.mockRejectedValue(new ApiError(404, 'Operació no trobada'))
    const wrapper = await mountDetail()

    expect(wrapper.get('[data-test="order-error"]').text()).toBe('Operació no trobada')
  })

  it('si el backend falla mostra un error general', async () => {
    apiGet.mockRejectedValue(new ApiError(500, "No s'ha pogut recuperar l'operació"))
    const wrapper = await mountDetail()

    expect(wrapper.get('[data-test="order-error"]').text()).toBe(
      "No s'ha pogut carregar el detall de l'operació. Torna-ho a provar.",
    )
  })

  it('"Tanca" i "×" demanen tancar-lo', async () => {
    apiGet.mockResolvedValue(BUY)
    const wrapper = await mountDetail()

    await wrapper.get('[data-test="order-close"]').trigger('click')
    await wrapper.get('[data-test="ui-dialog-close"]').trigger('click')

    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('sense ordre no es mostra ni demana res', async () => {
    const wrapper = await mountDetail(null)

    expect(apiGet).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="ui-dialog"]').exists()).toBe(false)
  })

  it("una ordre pendent mostra l'estat amb la insígnia d'avís, el preu i el total estimats i cap saldo (US6.6)", async () => {
    apiGet.mockResolvedValue({
      ...BUY,
      status: 'pendent',
      price: null,
      amount: null,
      commission: null,
      total: null,
      executed_at: null,
      balance_after: null,
      estimated_price: '212.400000',
      estimated_total: '638.20',
      rejection_reason: null,
    })
    const wrapper = await mountDetail()

    const status = wrapper.get('[data-test="order-status"]')
    expect(status.text()).toBe('Pendent')
    expect(status.classes()).toContain('ui-badge--warning')
    expect(wrapper.get('[data-test="order-headline"]').classes()).toContain('order__headline--neutral')
    expect(wrapper.get('[data-test="order-price"] dt').text()).toBe('Preu estimat')
    expect(wrapper.get('[data-test="order-total"] dt').text()).toBe('Total estimat')
    expect(field(wrapper, 'total')).toBe('638,20 €')
    expect(wrapper.find('[data-test="order-balance"]').exists()).toBe(false)
  })

  it('una ordre rebutjada mostra el motiu (US6.6)', async () => {
    apiGet.mockResolvedValue({
      ...BUY,
      status: 'rebutjada',
      price: null,
      amount: null,
      commission: null,
      total: null,
      executed_at: null,
      balance_after: null,
      estimated_price: '212.400000',
      estimated_total: '638.20',
      rejection_reason: "Saldo insuficient en el moment de l'execució.",
    })
    const wrapper = await mountDetail()

    expect(wrapper.get('[data-test="order-status"]').classes()).toContain('ui-badge--danger')
    expect(field(wrapper, 'reason')).toBe("Saldo insuficient en el moment de l'execució.")
  })
})

// US6.7: cancel·lar una ordre pendent des del peu del detall
describe('OrderDetailDialog: cancel·lar una ordre pendent (US6.7)', () => {
  const PENDING = {
    ...BUY,
    status: 'pendent',
    price: null,
    amount: null,
    commission: null,
    total: null,
    executed_at: null,
    balance_after: null,
    estimated_price: '212.400000',
    estimated_total: '638.20',
    rejection_reason: null,
  }

  // El detall de l'ordre i les lectures del saldo i les posicions que es fan després de cancel·lar
  function mockReads(...orders) {
    const queue = [...orders]
    apiGet.mockImplementation(async (path) => {
      if (path === '/account/balance') return { balance: '1000.00', reserved: '0' }
      if (path === '/account/positions') return []
      return queue.length > 1 ? queue.shift() : queue[0]
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('una ordre pendent porta "Cancel·la l\'ordre" al peu, abans de "Tanca"', async () => {
    mockReads(PENDING)
    const wrapper = await mountDetail()

    const buttons = wrapper.findAll('.ui-dialog__footer button')
    expect(buttons.map((b) => b.text())).toEqual(["Cancel·la l'ordre", 'Tanca'])
  })

  it.each(['executada', 'rebutjada', 'cancellada'])('una ordre %s no es pot cancel·lar', async (status) => {
    mockReads({ ...PENDING, status })
    const wrapper = await mountDetail()

    expect(wrapper.find('[data-test="order-cancel"]').exists()).toBe(false)
  })

  it('en prémer-lo cancel·la sense PIN, el detall passa a "Cancel·lada" i avisa el pare', async () => {
    mockReads(PENDING)
    apiPost.mockResolvedValue({ order_id: 'ordre-1', status: 'cancellada' })
    const wrapper = await mountDetail()

    await wrapper.get('[data-test="order-cancel"]').trigger('click')
    await flushPromises()

    expect(apiPost).toHaveBeenCalledWith('/orders/ordre-1/cancel', {})
    expect(wrapper.get('[data-test="order-status"]').text()).toBe('Cancel·lada')
    expect(wrapper.find('[data-test="order-cancel"]').exists()).toBe(false)
    expect(wrapper.emitted('cancelled')).toEqual([['ordre-1']])
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(apiGet).toHaveBeenCalledWith('/account/balance')
    expect(apiGet).toHaveBeenCalledWith('/account/positions')
  })

  it("si falla mostra l'error del backend i l'ordre continua pendent", async () => {
    mockReads(PENDING)
    apiPost.mockRejectedValue(new ApiError(404, 'Operació no trobada'))
    const wrapper = await mountDetail()

    await wrapper.get('[data-test="order-cancel"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="order-cancel-error"]').text()).toBe('Operació no trobada')
    expect(wrapper.get('[data-test="order-status"]').text()).toBe('Pendent')
    expect(wrapper.emitted('cancelled')).toBeUndefined()
  })

  it("si ja no era pendent (409) torna a llegir l'ordre, manté l'error i avisa el pare", async () => {
    mockReads(PENDING, { ...BUY, estimated_price: '212.400000', estimated_total: '638.20' })
    apiPost.mockRejectedValue(new ApiError(409, 'Aquesta ordre ja no es pot cancel·lar.'))
    const wrapper = await mountDetail()

    await wrapper.get('[data-test="order-cancel"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="order-cancel-error"]').text()).toBe('Aquesta ordre ja no es pot cancel·lar.')
    expect(wrapper.get('[data-test="order-status"]').text()).toBe('Executada')
    expect(wrapper.find('[data-test="order-cancel"]').exists()).toBe(false)
    expect(wrapper.emitted('outdated')).toHaveLength(1)
  })

  it("en obrir una altra ordre s'esborra l'error de la cancel·lació", async () => {
    mockReads(PENDING)
    apiPost.mockRejectedValue(new ApiError(500, "No s'ha pogut cancel·lar l'ordre. Torna-ho a provar."))
    const wrapper = await mountDetail()
    await wrapper.get('[data-test="order-cancel"]').trigger('click')
    await flushPromises()

    await wrapper.setProps({ orderId: 'ordre-2' })
    await flushPromises()

    expect(wrapper.find('[data-test="order-cancel-error"]').exists()).toBe(false)
  })
})
