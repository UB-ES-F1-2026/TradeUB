import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiDelete: vi.fn(),
}))

import { ApiError, apiDelete, apiGet, apiPost } from '../services/api'
import PriceAlerts from '../components/PriceAlerts.vue'
import {
  ALERTS_LOAD_ERROR,
  ALERT_CREATE_ERROR,
  NO_ALERTS,
  TARGET_DECIMALS_ERROR,
  TARGET_EQUALS_PRICE_ERROR,
  TARGET_FORMAT_ERROR,
  TARGET_REQUIRED_ERROR,
  targetDirection,
  targetError,
} from '../utils/alerts'

const APPLE = { id: 7, ticker: 'AAPL', price: '212.86' }
const rise = { id: 'a1', ticker: 'AAPL', target_price: '250.00', direction: 'puja', created_at: '2026-12-13T10:00:00+00:00' }
const fall = { id: 'a2', ticker: 'AAPL', target_price: '190.50', direction: 'baixa', created_at: '2026-12-12T10:00:00+00:00' }

// Intl separa la xifra i el símbol (€) amb un espai no separable: es normalitza per comparar
const plain = (text) => text.replace(/\s+/g, ' ').trim()

// Backend simulat: crear i esborrar canvien la llista que retorna GET /alerts
let saved
function mockBackend(alerts = []) {
  saved = [...alerts]
  apiGet.mockImplementation(async () => ({ alerts: [...saved] }))
  apiPost.mockImplementation(async () => {
    saved.unshift(rise)
    return rise
  })
  apiDelete.mockImplementation(async (path) => {
    saved = saved.filter((alert) => path !== `/alerts/${alert.id}`)
    return null
  })
}

async function mountAlerts(asset = APPLE) {
  const wrapper = mount(PriceAlerts, { props: { asset } })
  await flushPromises()
  return wrapper
}

const write = (wrapper, text) => wrapper.get('[data-test="alert-target"]').setValue(text)
async function submit(wrapper) {
  await wrapper.get('[data-test="alert-form"]').trigger('submit')
  await flushPromises()
}
const form = (wrapper) => plain(wrapper.get('[data-test="alert-form"]').text())
const conditions = (wrapper) => wrapper.findAll('[data-test="alert-condition"]').map((node) => plain(node.text()))

describe('utils/alerts (US15.1)', () => {
  it.each([
    ['', TARGET_REQUIRED_ERROR],
    ['   ', TARGET_REQUIRED_ERROR],
    ['abc', TARGET_FORMAT_ERROR],
    ['-5', TARGET_FORMAT_ERROR],
    ['0', TARGET_FORMAT_ERROR],
    ['250,123', TARGET_DECIMALS_ERROR],
    ['212,86', TARGET_EQUALS_PRICE_ERROR],
    ['212,87', ''],
    ['190.5', ''],
    ['0,01', ''],
  ])('valida el preu objectiu "%s"', (text, expected) => {
    expect(targetError(text, '212.86')).toBe(expected)
  })

  it('la direcció surt del preu actual (C1)', () => {
    expect(targetDirection(21287, '212.86')).toBe('puja')
    expect(targetDirection(21285, '212.86')).toBe('baixa')
  })
})

describe('PriceAlerts (US15.1)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  describe('llista (C3)', () => {
    it("mostra les alertes actives de l'actiu amb el preu i la direcció", async () => {
      mockBackend([rise, fall])
      const wrapper = await mountAlerts()

      expect(apiGet).toHaveBeenCalledWith('/alerts?ticker=AAPL')
      expect(conditions(wrapper)).toEqual(['quan pugi a 250,00 €', 'quan baixi a 190,50 €'])
    })

    it('sense alertes ho diu', async () => {
      mockBackend()
      const wrapper = await mountAlerts()

      expect(wrapper.get('[data-test="alerts-empty"]').text()).toBe(NO_ALERTS)
    })

    it("si no es poden llegir mostra l'error i no diu que no n'hi ha", async () => {
      apiGet.mockRejectedValue(new ApiError(500, "No s'han pogut recuperar les alertes"))
      const wrapper = await mountAlerts()

      expect(wrapper.get('[data-test="alerts-error"]').text()).toBe(ALERTS_LOAD_ERROR)
      expect(wrapper.find('[data-test="alerts-empty"]').exists()).toBe(false)
    })
  })

  describe('crear (C1)', () => {
    it("diu quan arribarà l'avís segons el preu actual, també si el preu canvia", async () => {
      mockBackend()
      const wrapper = await mountAlerts()
      expect(form(wrapper)).toContain('Preu actual: 212,86 €')

      await write(wrapper, '250')
      expect(form(wrapper)).toContain("T'avisarem quan pugi a 250,00 €.")
      await write(wrapper, '190,5')
      expect(form(wrapper)).toContain("T'avisarem quan baixi a 190,50 €.")

      // El preu en directe passa per sota de l'objectiu
      await wrapper.setProps({ asset: { ...APPLE, price: '180.00' } })
      expect(form(wrapper)).toContain("T'avisarem quan pugi a 190,50 €.")
    })

    it("envia el preu com a text, buida el camp i afegeix l'alerta a la llista", async () => {
      mockBackend()
      const wrapper = await mountAlerts()
      await write(wrapper, '250')
      await submit(wrapper)

      expect(apiPost).toHaveBeenCalledWith('/alerts', { ticker: 'AAPL', target_price: '250.00' })
      expect(wrapper.get('[data-test="alert-target"]').element.value).toBe('')
      expect(conditions(wrapper)).toEqual(['quan pugi a 250,00 €'])
      // El camp buit després de crear-la no és un error
      expect(form(wrapper)).not.toContain(TARGET_REQUIRED_ERROR)
    })

    it('un preu no vàlid mostra l\'error en prémer "Crear alerta" i no s\'envia', async () => {
      mockBackend()
      const wrapper = await mountAlerts()
      await write(wrapper, '212,86')
      expect(form(wrapper)).not.toContain(TARGET_EQUALS_PRICE_ERROR)
      await submit(wrapper)

      expect(form(wrapper)).toContain(TARGET_EQUALS_PRICE_ERROR)
      expect(apiPost).not.toHaveBeenCalled()
    })

    it('un 422 del backend surt al camp i es manté el que s\'havia escrit', async () => {
      mockBackend()
      apiPost.mockRejectedValue(new ApiError(422, 'El preu objectiu és massa alt.'))
      const wrapper = await mountAlerts()
      await write(wrapper, '99999999999')
      await submit(wrapper)

      expect(form(wrapper)).toContain('El preu objectiu és massa alt.')
      expect(wrapper.get('[data-test="alert-target"]').element.value).toBe('99999999999')
      await write(wrapper, '250')
      expect(form(wrapper)).not.toContain('massa alt')
    })

    it.each([
      ['el text del backend', new ApiError(500, "No s'ha pogut recuperar el preu actual de l'actiu"), "No s'ha pogut recuperar el preu actual de l'actiu"],
      ['un text genèric si no hi ha connexió', new TypeError('Failed to fetch'), ALERT_CREATE_ERROR],
    ])("si no es pot crear mostra %s", async (_, error, expected) => {
      mockBackend()
      apiPost.mockRejectedValue(error)
      const wrapper = await mountAlerts()
      await write(wrapper, '250')
      await submit(wrapper)

      expect(wrapper.get('[data-test="alert-action-error"]').text()).toBe(expected)
    })

    it('un doble enviament només crea una alerta', async () => {
      mockBackend()
      const wrapper = await mountAlerts()
      await write(wrapper, '250')
      wrapper.get('[data-test="alert-form"]').trigger('submit')
      await submit(wrapper)

      expect(apiPost).toHaveBeenCalledTimes(1)
    })
  })

  describe('esborrar (C3)', () => {
    it("esborra l'alerta i la treu de la llista", async () => {
      mockBackend([rise, fall])
      const wrapper = await mountAlerts()
      const button = wrapper.findAll('[data-test="alert-delete"]')[0]
      expect(plain(button.attributes('aria-label'))).toBe("Esborra l'alerta quan pugi a 250,00 €")
      await button.trigger('click')
      await flushPromises()

      expect(apiDelete).toHaveBeenCalledWith('/alerts/a1')
      expect(conditions(wrapper)).toEqual(['quan baixi a 190,50 €'])
    })

    it('si ja s\'havia disparat (404), es torna a llegir la llista sense cap error', async () => {
      mockBackend([rise])
      const wrapper = await mountAlerts()
      saved = []
      apiDelete.mockRejectedValue(new ApiError(404, 'Alerta no trobada'))
      await wrapper.get('[data-test="alert-delete"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="alerts-empty"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="alert-action-error"]').exists()).toBe(false)
    })

    it("si no es pot esborrar mostra l'error i l'alerta es manté", async () => {
      mockBackend([rise])
      apiDelete.mockRejectedValue(new ApiError(500, "No s'ha pogut esborrar l'alerta. Torna-ho a provar."))
      const wrapper = await mountAlerts()
      await wrapper.get('[data-test="alert-delete"]').trigger('click')
      await flushPromises()

      expect(wrapper.get('[data-test="alert-action-error"]').text()).toBe("No s'ha pogut esborrar l'alerta. Torna-ho a provar.")
      expect(conditions(wrapper)).toEqual(['quan pugi a 250,00 €'])
    })
  })
})
