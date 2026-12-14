import { defineConfig, devices } from '@playwright/test'

// En local, E2E_EMAIL, E2E_PASSWORD i E2E_PIN es llegeixen de frontend/.env.e2e (no es versiona per .gitignore).
// A la CI venen dels secrets i el fitxer no hi és
try {
  process.loadEnvFile('.env.e2e')
} catch {
  // sense fitxer: les variables han de venir de l'entorn
}

// Tests E2E contra l'entorn de DEV (Vercel + Azure + Supabase reals). Vegeu e2e/sprint2.spec.js
export default defineConfig({
  testDir: 'e2e',
  // Tots els tests fan servir el mateix usuari i el mateix saldo: un darrere l'altre
  workers: 1,
  // Sense reintents: un test inestable s'ha d'arreglar, no amagar (QA 10, #292)
  retries: 0,
  // La primera càrrega després d'un desplegament pot trigar més que els 5 s per defecte
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'https://tradeub-dev.vercel.app',
    trace: 'retain-on-failure',
    // El vídeo de cada test es desa a test-results/ i la CI el puja com a artefacte
    video: 'on',
    testIdAttribute: 'data-test',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
