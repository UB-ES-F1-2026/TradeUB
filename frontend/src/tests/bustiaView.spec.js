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
import { useNotificationsStore } from '../stores/notifications'
import BustiaView from '../views/BustiaView.vue'

// Del més nou al més antic, com els retorna el backend
const executed = {
  id: 'n3',
  created_at: '2026-12-08T09:31:00+00:00',
  text: "S'ha executat la teva ordre de compra de 3 AAPL.",
  order_id: 'ordre-1',
  read: false,
}
const rejected = {
  id: 'n2',
  created_at: '2026-12-07T10:15:00+00:00',
  text: "S'ha rebutjat la teva ordre de venda de 2 MSFT: unitats insuficients en el moment de l'execució.",
  order_id: 'ordre-2',
  read: true,
}
const password = {
  id: 'n1',
  created_at: '2026-12-06T18:00:00+00:00',
  text: "S'ha canviat la contrasenya.",
  order_id: null,
  read: true,
}
// Alerta de preu (US15.1): sense ordre i amb el ticker de l'actiu
const priceAlert = {
  id: 'n4',
  created_at: '2026-12-13T10:00:00+00:00',
  text: 'AAPL ha pujat fins a 250,00 €, el preu de la teva alerta.',
  order_id: null,
  ticker: 'AAPL',
  read: false,
}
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
  created_at: '2026-12-08T09:31:00+00:00',
  executed_at: '2026-12-08T09:31:00+00:00',
  balance_after: '9361.80',
}

// GET /notifications retorna els avisos; GET /orders/{id}, el detall d'una ordre
function mockApi(notifications) {
  apiGet.mockImplementation(async (path) => {
    if (path === '/notifications') return { notifications }
    if (path === '/notifications/unread-count') return { unread_count: 0 }
    if (path.startsWith('/orders/')) return order
    throw new Error(`Crida no esperada: ${path}`)
  })
  apiPost.mockResolvedValue({ marked_read: notifications.filter((n) => !n.read).length })
}

async function mountBustia() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/bustia', component: BustiaView },
      { path: '/actius/:ticker', name: 'actiu', component: { render: () => null } },
    ],
  })
  router.push('/bustia')
  await router.isReady()
  const wrapper = mount(BustiaView, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

const rows = (wrapper) => wrapper.findAll('[data-test="notification"]')
const dialogOpen = (wrapper) => wrapper.find('[data-test="ui-dialog"]').exists()

describe('BustiaView (US11.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  // C1: del més nou al més antic, amb la data, l'hora i el text
  it('mostra els avisos del més nou al més antic amb la data, l\'hora i el text', async () => {
    mockApi([executed, rejected, password])
    const wrapper = await mountBustia()

    expect(rows(wrapper).map((row) => row.get('[data-test="notification-text"]').text())).toEqual([
      executed.text, rejected.text, password.text,
    ])
    // Mateixos formats que l'Historial, a l'hora local
    const date = new Date(executed.created_at)
    const expected = `${date.toLocaleDateString('ca-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })} · `
      + date.toLocaleTimeString('ca-ES', { hour: '2-digit', minute: '2-digit' })
    expect(rows(wrapper)[0].get('[data-test="notification-date"]').text()).toBe(expected)
  })

  // C2: el motiu del rebuig arriba al text del backend i es mostra sencer
  it('mostra el motiu dels rebuigs', async () => {
    mockApi([rejected])
    const wrapper = await mountBustia()

    expect(wrapper.get('[data-test="notification-text"]').text()).toContain(': unitats insuficients')
  })

  // C4: en obrir-la es marquen com a llegits, però els nous es continuen veient destacats durant la visita
  it('destaca els avisos que no estaven llegits i els marca com a llegits', async () => {
    mockApi([executed, rejected, password])
    const wrapper = await mountBustia()

    const unread = rows(wrapper).map((row) => row.classes().includes('inbox__item--unread'))
    expect(unread).toEqual([true, false, false])
    expect(rows(wrapper)[0].get('[data-test="notification-unread"]').text()).toBe('No llegit')
    expect(rows(wrapper)[1].find('[data-test="notification-unread"]').exists()).toBe(false)
    expect(apiPost).toHaveBeenCalledWith('/notifications/read', {})
    expect(useNotificationsStore().unreadCount).toBe(0)
  })

  // C5
  it('sense cap avís mostra "No tens cap missatge."', async () => {
    mockApi([])
    const wrapper = await mountBustia()

    expect(wrapper.get('[data-test="notifications-empty"]').text()).toBe('No tens cap missatge.')
    expect(rows(wrapper)).toHaveLength(0)
    expect(apiPost).not.toHaveBeenCalled()
  })

  it("si els avisos no es poden carregar mostra l'error", async () => {
    apiGet.mockRejectedValue(new ApiError(500, "No s'han pogut recuperar els avisos"))
    const wrapper = await mountBustia()

    expect(wrapper.get('[data-test="notifications-error"]').text()).toBe(
      "No s'han pogut carregar els avisos. Torna-ho a provar."
    )
    expect(wrapper.find('[data-test="notifications-empty"]').exists()).toBe(false)
  })

  describe('avisos de les alertes de preu (US15.1, C2)', () => {
    it('mostra el text del backend i la fila és un enllaç', async () => {
      mockApi([priceAlert])
      const wrapper = await mountBustia()
      const row = rows(wrapper)[0].get('.inbox__row')

      expect(row.get('[data-test="notification-text"]').text()).toBe(priceAlert.text)
      expect(row.attributes()).toMatchObject({ role: 'link', tabindex: '0' })
      expect(row.attributes('aria-haspopup')).toBeUndefined()
      expect(row.text()).toContain('›')
    })

    it.each([
      ['clic', 'click', {}],
      ['Retorn', 'keydown', { key: 'Enter' }],
    ])("amb %s porta a la fitxa de l'actiu, sense obrir cap detall", async (_, event, options) => {
      mockApi([priceAlert])
      const wrapper = await mountBustia()

      await rows(wrapper)[0].get('.inbox__row').trigger(event, options)
      await flushPromises()

      expect(wrapper.vm.$router.currentRoute.value.path).toBe('/actius/AAPL')
      expect(dialogOpen(wrapper)).toBe(false)
    })
  })

  describe("detall de l'operació (C3)", () => {
    it('només els avisos d\'ordres es poden obrir i porten "›"', async () => {
      mockApi([executed, password])
      const wrapper = await mountBustia()

      const [orderRow, securityRow] = rows(wrapper).map((row) => row.get('.inbox__row'))
      expect(orderRow.attributes()).toMatchObject({ role: 'button', tabindex: '0', 'aria-haspopup': 'dialog' })
      expect(orderRow.text()).toContain('›')
      expect(securityRow.attributes('role')).toBeUndefined()
      expect(securityRow.attributes('tabindex')).toBeUndefined()
      expect(securityRow.text()).not.toContain('›')
    })

    it("en fer clic a un avís d'ordre n'obre el detall", async () => {
      mockApi([executed])
      const wrapper = await mountBustia()

      await rows(wrapper)[0].get('.inbox__row').trigger('click')
      await flushPromises()

      expect(dialogOpen(wrapper)).toBe(true)
      expect(apiGet).toHaveBeenCalledWith('/orders/ordre-1')
      expect(wrapper.get('[data-test="ui-dialog"]').text()).toContain("Detall de l'operació")
    })

    it("amb el teclat (Retorn i espai) també s'obre", async () => {
      mockApi([executed])
      const wrapper = await mountBustia()
      const row = rows(wrapper)[0].get('.inbox__row')

      await row.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(dialogOpen(wrapper)).toBe(true)

      await wrapper.get('[data-test="order-close"]').trigger('click')
      await flushPromises()
      expect(dialogOpen(wrapper)).toBe(false)

      await row.trigger('keydown', { key: ' ' })
      await flushPromises()
      expect(dialogOpen(wrapper)).toBe(true)
    })

    it('els avisos de seguretat no obren res', async () => {
      mockApi([password])
      const wrapper = await mountBustia()

      await rows(wrapper)[0].get('.inbox__row').trigger('click')
      await rows(wrapper)[0].get('.inbox__row').trigger('keydown', { key: 'Enter' })
      await flushPromises()

      expect(dialogOpen(wrapper)).toBe(false)
      expect(apiGet.mock.calls.some(([path]) => path.startsWith('/orders/'))).toBe(false)
    })

    it('tancar el detall no torna a carregar la Bústia i els avisos es continuen veient destacats', async () => {
      mockApi([executed])
      const wrapper = await mountBustia()
      const listCalls = () => apiGet.mock.calls.filter(([path]) => path === '/notifications').length

      await rows(wrapper)[0].get('.inbox__row').trigger('click')
      await flushPromises()
      await wrapper.get('[data-test="order-close"]').trigger('click')
      await flushPromises()

      expect(listCalls()).toBe(1)
      expect(rows(wrapper)[0].classes()).toContain('inbox__item--unread')
    })
  })
})
