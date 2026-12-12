import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'

vi.mock('../components/ui/UiLogo.vue', () => ({
  default: { template: '<div />' },
}))
vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiGet: vi.fn(),
}))

import { apiGet } from '../services/api'
import AppNavBar from '../components/AppNavBar.vue'

const blank = { template: '<div />' }

async function mountNavBar() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ['/actius', '/historial', '/bustia'].map((path) => ({ path, component: blank })),
  })
  await router.push('/actius')
  await router.isReady()
  const wrapper = mount(AppNavBar, { global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

const bustia = (wrapper) => wrapper.findAll('a').find((link) => link.text().startsWith('Bústia'))
const countCalls = () => apiGet.mock.calls.filter(([path]) => path === '/notifications/unread-count')

describe('AppNavBar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    apiGet.mockResolvedValue({ unread_count: 0 })
  })

  // US11.1 C1: la Bústia ja no és una vista oculta (Technical Debt 3)
  it('mostra totes les pestanyes, també la Bústia', async () => {
    const { wrapper } = await mountNavBar()

    const labels = wrapper.findAll('a').map((link) => link.text())
    expect(labels).toEqual(['Actius', 'Cartera', 'Historial', 'Bústia', "Compte d'efectiu", 'Perfil'])
    expect(bustia(wrapper).attributes('href')).toBe('/bustia')
  })

  // US11.1 C4: la pestanya mostra quants avisos hi ha sense llegir
  it('mostra el nombre d\'avisos sense llegir a la pestanya Bústia', async () => {
    apiGet.mockResolvedValue({ unread_count: 3 })
    const { wrapper } = await mountNavBar()

    const count = bustia(wrapper).get('[data-test="bustia-count"]')
    expect(count.text()).toBe('3 sense llegir')
    // "sense llegir" només és per al lector de pantalla
    expect(count.get('.navbar__sr').text()).toBe('sense llegir')
    expect(wrapper.findAll('[data-test="bustia-count"]')).toHaveLength(1)
  })

  it('sense avisos nous no mostra cap comptador', async () => {
    const { wrapper } = await mountNavBar()

    expect(wrapper.find('[data-test="bustia-count"]').exists()).toBe(false)
  })

  it('a partir de 100 avisos mostra "99+"', async () => {
    apiGet.mockResolvedValue({ unread_count: 120 })
    const { wrapper } = await mountNavBar()

    expect(wrapper.get('[data-test="bustia-count"]').text()).toBe('99+ sense llegir')
  })

  // Els avisos es generen al backend: el comptador es torna a demanar a cada canvi de pàgina
  it('torna a demanar el comptador en canviar de pàgina', async () => {
    const { wrapper, router } = await mountNavBar()
    expect(countCalls()).toHaveLength(1)

    apiGet.mockResolvedValue({ unread_count: 2 })
    await router.push('/historial')
    await flushPromises()

    expect(countCalls()).toHaveLength(2)
    expect(wrapper.get('[data-test="bustia-count"]').text()).toBe('2 sense llegir')
  })

  it('si el comptador no es pot llegir, la barra es mostra igual i sense comptador', async () => {
    apiGet.mockRejectedValue(new Error('xarxa'))
    const { wrapper } = await mountNavBar()

    expect(bustia(wrapper).exists()).toBe(true)
    expect(wrapper.find('[data-test="bustia-count"]').exists()).toBe(false)
  })
})
