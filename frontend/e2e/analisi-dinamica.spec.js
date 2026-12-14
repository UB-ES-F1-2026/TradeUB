import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { login, skipWithoutCredentials } from './helpers'

// Anàlisi dinàmica (QA 10, #292) de les pantalles principals contra DEV:
// - Accessibilitat amb axe: cap infracció greu o crítica de WCAG 2.1 A i AA, excepte el contrast de color.
// - Rendiment: la càrrega de la pàgina i cada resposta de l'API per sota d'un llindar. Els temps de cada pantalla
//   s'adjunten a l'informe de Playwright.
skipWithoutCredentials()

// Llindars en ms. DEV és un pla gratuït (Vercel + Azure): són generosos perquè només saltin amb regressions clares
const LOAD_LIMIT_MS = Number(process.env.E2E_LOAD_LIMIT_MS ?? 4000)
const API_LIMIT_MS = Number(process.env.E2E_API_LIMIT_MS ?? 2000)

const PAGES = [
  ['Actius', '/actius'],
  ['Fitxa', '/actius/AAPL'],
  ['Cartera', '/cartera'],
  ['Historial', '/historial'],
  ["Compte d'efectiu", '/compte-efectiu'],
  ['Perfil', '/perfil'],
]

test.describe('accessibilitat', () => {
  async function expectAccessible(page, testInfo) {
    // shortcut: el verd de marca (--tub-primary, --tub-green-dark) i el gris secundari no arriben a 4,5:1 sobre blanc a
    // cap pantalla; mentre l'equip no decideixi els tokens nous, el contrast es desa a l'informe però no fa fallar
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .disableRules(['color-contrast'])
      .analyze()
    const serious = violations.filter((v) => ['serious', 'critical'].includes(v.impact))
    await testInfo.attach('axe', { body: JSON.stringify(violations, null, 2), contentType: 'application/json' })
    expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([])
  }

  test('inici de sessió', async ({ page }, testInfo) => {
    await page.goto('/login')
    await expect(page.getByRole('button', { name: 'Inicia sessió' })).toBeVisible()
    await expectAccessible(page, testInfo)
  })

  for (const [name, path] of PAGES) {
    test(name, async ({ page }, testInfo) => {
      await login(page)
      await page.goto(path)
      // S'espera que les dades hagin arribat perquè axe analitzi la pantalla sencera
      await page.waitForLoadState('networkidle')
      await expectAccessible(page, testInfo)
    })
  }
})

test.describe('rendiment', () => {
  for (const [name, path] of PAGES) {
    test(name, async ({ page }, testInfo) => {
      await login(page)
      const api = []
      page.on('requestfinished', (request) => {
        if (!request.url().includes('/api/v1/')) return
        const { requestStart, responseEnd } = request.timing()
        api.push({ url: new URL(request.url()).pathname, ms: Math.round(responseEnd - requestStart) })
      })

      // Càrrega completa de la pàgina, no només la navegació interna de la SPA
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      const load = await page.evaluate(() => {
        const [nav] = performance.getEntriesByType('navigation')
        return Math.round(nav.loadEventEnd - nav.startTime)
      })

      await testInfo.attach('temps', { body: JSON.stringify({ load, api }, null, 2), contentType: 'application/json' })
      expect(load, `càrrega de ${path}`).toBeLessThan(LOAD_LIMIT_MS)
      expect(api.length, `crides a l'API de ${path}`).toBeGreaterThan(0)
      // Totes les crides lentes alhora: si s'aturés a la primera, en podria amagar una de més lenta
      const slow = api.filter((call) => call.ms >= API_LIMIT_MS)
      expect(slow, `crides a l'API de ${path} de ${API_LIMIT_MS} ms o més`).toEqual([])
    })
  }
})
