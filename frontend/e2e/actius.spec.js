import { expect, test } from '@playwright/test'
import { login, skipWithoutCredentials } from './helpers'

// Actius, la fitxa i el gràfic (US5.2, US5.6, US5.7, US10.1, US10.2, US17.1, TD4) contra DEV. Només llegeixen: no
// mouen diners. Les criptomonedes cotitzen a tota hora, així que el preu en directe es prova amb elles
skipWithoutCredentials()

test.beforeEach(async ({ page }) => {
  await login(page)
})

const result = (page, name) => page.getByTestId('asset-result').filter({ hasText: name })

test('pestanyes per tipus combinades amb la cerca (US5.2)', async ({ page }) => {
  await page.goto('/actius')
  const tabs = page.getByRole('tab')
  await expect(tabs).toHaveText(['Tots', 'Accions', 'ETF', 'Cripto'])
  await expect(page.getByRole('tab', { name: 'Tots' })).toHaveAttribute('aria-selected', 'true')

  await page.getByTestId('asset-search').fill('i')
  await page.getByTestId('asset-search').fill('ishares')
  await page.getByRole('tab', { name: 'ETF' }).click()
  await expect(page.getByTestId('asset-result').first()).toBeVisible()
  await expect(page.getByTestId('asset-result').filter({ hasNotText: 'ETF' })).toHaveCount(0)

  await page.getByRole('tab', { name: 'Cripto' }).click()
  await expect(page.getByTestId('no-results')).toHaveText("No s'han trobat actius")
})

test('les criptomonedes surten al cercador i no tanquen mai (US5.7)', async ({ page }) => {
  await page.goto('/actius')
  await page.getByRole('tab', { name: 'Cripto' }).click()
  await page.getByTestId('asset-search').fill('coin')

  for (const name of ['Bitcoin', 'Litecoin']) {
    await expect(result(page, name)).toContainText('Cripto')
    await expect(result(page, name).getByTestId('market-closed')).toHaveCount(0)
  }
})

test('el preu de la fitxa s\'actualitza sol cada segon (US5.6, US10.1)', async ({ page }) => {
  await page.goto('/actius')
  await page.getByTestId('asset-search').fill('bitcoin')
  await result(page, 'Bitcoin').getByTestId('asset-link').click()
  await expect(page).toHaveURL(/\/actius\/BTC$/)

  await expect(page.getByTestId('asset-name')).toHaveText('Bitcoin')
  await expect(page.getByTestId('asset-meta')).toHaveText('BTC · ISIN — · Cripto')
  await expect(page.getByTestId('asset-price')).toHaveText(/\d,\d{2}\s€/)
  await expect(page.getByTestId('simulated-prices')).toBeVisible()
  const time = page.getByTestId('asset-time')
  const first = await time.innerText()
  await expect(time).not.toHaveText(first, { timeout: 5_000 })

  // "Torna" porta a la pantalla d'on s'ha vingut
  await page.getByTestId('asset-back').click()
  await expect(page).toHaveURL(/\/actius$/)
})

test('la fitxa té el gràfic amb els rangs i 1D per defecte (US10.2)', async ({ page }) => {
  await page.goto('/actius/ETH')
  const ranges = page.getByTestId('price-range-tabs').getByRole('tab')
  await expect(ranges).toHaveText(['1D', '1S', '1M', '1A'])
  await expect(ranges.first()).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('asset-price-chart')).toBeVisible()
  await expect(page.getByTestId('price-period-change')).toHaveText(/€.*%/)

  await ranges.nth(2).click()
  await expect(ranges.nth(2)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('price-period-change')).toHaveText(/€.*%/)
})

test('un actiu que no existeix mostra el missatge i torna a Actius (US10.1)', async ({ page }) => {
  await page.goto('/actius/NOEXISTEIX')
  await expect(page.getByTestId('asset-not-found')).toContainText("No s'ha trobat l'actiu.")

  await page.getByTestId('asset-not-found-link').click()
  await expect(page).toHaveURL(/\/actius$/)
})

test("en prémer una targeta de l'actualitat del mercat s'obre la fitxa (US17.1, US10.1)", async ({ page }) => {
  await page.goto('/actius')
  await expect(page.getByTestId('market-feed')).toBeVisible()
  const note = page.getByTestId('market-note').first()
  const quiet = page.getByText('No hi ha moviments destacats')
  await expect(note.or(quiet)).toBeVisible()
  // Si cap actiu es mou prou, no hi ha avisos i la secció ho diu
  if (await quiet.isVisible()) {
    await expect(page.getByTestId('market-feed')).toBeVisible()
    return
  }
  await note.click()
  await expect(page).toHaveURL(/\/actius\/[A-Z0-9]+$/)
  await expect(page.getByTestId('asset-name')).toBeVisible()
})

test('una adreça que no existeix mostra la pàgina 404 (TD4)', async ({ page }) => {
  await page.goto('/aquesta-pagina-no-existeix')
  await page.getByTestId('not-found-home').click()
  await expect(page).toHaveURL(/\/actius$/)
})
