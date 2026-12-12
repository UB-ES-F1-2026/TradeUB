import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'

vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))

import { apiGet, apiPost, ApiError } from '../services/api'
import { useAuthStore } from '../stores/auth'
import { NOTIFICATIONS_LOAD_ERROR, useNotificationsStore } from '../stores/notifications'

const executed = {
  id: 'n2',
  created_at: '2026-12-08T09:31:00+00:00',
  text: "S'ha executat la teva ordre de compra de 3 AAPL.",
  order_id: 'ordre-1',
  read: false,
}
const password = {
  id: 'n1',
  created_at: '2026-12-07T18:00:00+00:00',
  text: "S'ha canviat la contrasenya.",
  order_id: null,
  read: true,
}

// Promesa que es resol quan el test vol, per provar l'ordre de les respostes
function deferred() {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

describe('notifications store (US11.1)', () => {
  let store

  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    useAuthStore().user = { id: 'u1' }
    store = useNotificationsStore()
  })

  describe('comptador', () => {
    it('llegeix els avisos sense llegir de GET /notifications/unread-count', async () => {
      apiGet.mockResolvedValue({ unread_count: 3 })

      await store.fetchUnreadCount()

      expect(apiGet).toHaveBeenCalledWith('/notifications/unread-count')
      expect(store.unreadCount).toBe(3)
    })

    it('si no es pot llegir, es manté el que hi havia i no hi ha error', async () => {
      apiGet.mockResolvedValueOnce({ unread_count: 2 })
      await store.fetchUnreadCount()
      apiGet.mockRejectedValueOnce(new ApiError(500, "No s'ha pogut recuperar el nombre d'avisos sense llegir"))

      await store.fetchUnreadCount()

      expect(store.unreadCount).toBe(2)
      expect(store.error).toBe('')
    })

    it("ignora un comptador que arriba després d'un de més nou", async () => {
      const old = deferred()
      apiGet.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ unread_count: 1 })

      const first = store.fetchUnreadCount()
      await store.fetchUnreadCount()
      old.resolve({ unread_count: 5 })
      await first

      expect(store.unreadCount).toBe(1)
    })
  })

  describe('obrir la Bústia', () => {
    it('llegeix la llista, marca els avisos com a llegits i posa el comptador a 0', async () => {
      apiGet.mockResolvedValueOnce({ unread_count: 1 })
      await store.fetchUnreadCount()
      apiGet.mockResolvedValueOnce({ notifications: [executed, password] })
      apiPost.mockResolvedValue({ marked_read: 1 })

      await store.openInbox()

      expect(apiGet).toHaveBeenLastCalledWith('/notifications')
      expect(apiPost).toHaveBeenCalledWith('/notifications/read', {})
      expect(store.unreadCount).toBe(0)
    })

    // C4: els que eren nous es continuen veient destacats durant la visita
    it('la llista conserva quins avisos no estaven llegits', async () => {
      apiGet.mockResolvedValue({ notifications: [executed, password] })
      apiPost.mockResolvedValue({ marked_read: 1 })

      await store.openInbox()

      expect(store.notifications.map((n) => n.read)).toEqual([false, true])
    })

    it('marca els avisos després de llegir la llista', async () => {
      const order = []
      apiGet.mockImplementation(async () => {
        order.push('llista')
        return { notifications: [executed] }
      })
      apiPost.mockImplementation(async () => {
        order.push('llegits')
        return { marked_read: 1 }
      })

      await store.openInbox()

      expect(order).toEqual(['llista', 'llegits'])
    })

    it('sense avisos nous no crida POST /notifications/read', async () => {
      apiGet.mockResolvedValue({ notifications: [password] })

      await store.openInbox()

      expect(apiPost).not.toHaveBeenCalled()
      expect(store.unreadCount).toBe(0)
    })

    it("si la llista no es pot llegir, mostra l'error i no marca res", async () => {
      apiGet.mockResolvedValueOnce({ unread_count: 2 })
      await store.fetchUnreadCount()
      apiGet.mockRejectedValueOnce(new ApiError(500, "No s'han pogut recuperar els avisos"))

      await store.openInbox()

      expect(store.error).toBe(NOTIFICATIONS_LOAD_ERROR)
      expect(store.notifications).toEqual([])
      expect(store.loading).toBe(false)
      expect(apiPost).not.toHaveBeenCalled()
      expect(store.unreadCount).toBe(2)
    })

    it('si no es poden marcar com a llegits, la llista es mostra i el comptador es manté', async () => {
      apiGet.mockResolvedValueOnce({ unread_count: 1 })
      await store.fetchUnreadCount()
      apiGet.mockResolvedValueOnce({ notifications: [executed] })
      apiPost.mockRejectedValue(new ApiError(500, "No s'han pogut marcar els avisos com a llegits"))

      await store.openInbox()

      expect(store.notifications).toEqual([executed])
      expect(store.error).toBe('')
      expect(store.unreadCount).toBe(1)
    })

    // La barra demana el comptador en canviar de ruta, alhora que la Bústia marca els avisos
    it('un comptador demanat abans de marcar-los no torna a posar els vells', async () => {
      const count = deferred()
      apiGet.mockImplementation((path) =>
        path === '/notifications/unread-count' ? count.promise : Promise.resolve({ notifications: [executed] })
      )
      apiPost.mockResolvedValue({ marked_read: 1 })

      const pending = store.fetchUnreadCount()
      await store.openInbox()
      count.resolve({ unread_count: 1 })
      await pending

      expect(store.unreadCount).toBe(0)
    })
  })

  it("en canviar d'usuari esborra els avisos i el comptador", async () => {
    apiGet.mockResolvedValueOnce({ notifications: [password] })
    await store.openInbox()
    apiGet.mockResolvedValueOnce({ unread_count: 4 })
    await store.fetchUnreadCount()

    useAuthStore().user = { id: 'u2' }
    await nextTick()

    expect(store.notifications).toEqual([])
    expect(store.unreadCount).toBe(0)
  })
})
