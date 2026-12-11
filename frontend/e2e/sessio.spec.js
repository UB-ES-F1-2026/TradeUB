import { expect, test } from '@playwright/test'
import { E2E_PASSWORD, fillLogin, login, skipWithoutCredentials } from './helpers'

// Inici i tancament de sessió, rutes protegides i barra de navegació (US1.2, US0) contra DEV
skipWithoutCredentials()

test('credencials incorrectes (US1.2)', async ({ page }) => {
  await page.goto('/login')
  await fillLogin(page, `${E2E_PASSWORD}-incorrecta`)

  await expect(page.getByText('Correu o contrasenya incorrectes.')).toBeVisible()
  await expect(page).toHaveURL(/\/login/)
})

test('ruta protegida sense sessió → login → torna a la ruta (US1.2)', async ({ page }) => {
  await page.goto('/historial')
  await expect(page).toHaveURL(/\/login\?redirect=(%2F|\/)historial/)

  await fillLogin(page)
  await expect(page).toHaveURL(/\/historial$/)
})

test('la sessió es manté en recarregar i /login porta a Actius (US1.2)', async ({ page }) => {
  await login(page)
  await page.reload()
  await expect(page).not.toHaveURL(/\/login/)

  await page.goto('/login')
  await expect(page).toHaveURL(/\/actius$/)
})

test('la barra de navegació canvia de pantalla sense recarregar (US0)', async ({ page }) => {
  await login(page)
  await page.goto('/actius')
  // Si la pàgina es recarregués, aquesta marca desapareixeria
  await page.evaluate(() => { window.__senseRecarregar = true })

  for (const [link, path] of [['Cartera', '/cartera'], ['Historial', '/historial'], ["Compte d'efectiu", '/compte-efectiu'], ['Actius', '/actius']]) {
    await page.getByRole('navigation').getByRole('link', { name: link, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
  }
  expect(await page.evaluate(() => window.__senseRecarregar)).toBe(true)
})

test('tancar la sessió invalida les pàgines privades (US1.2)', async ({ page }) => {
  await login(page)

  await page.goto('/perfil')
  await page.getByRole('button', { name: 'Tanca la sessió' }).click()
  await expect(page).toHaveURL(/\/login/)

  await page.goBack()
  await expect(page).toHaveURL(/\/login/)
})
