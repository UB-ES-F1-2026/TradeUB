import { expect, test } from '@playwright/test'
import { balance, confirmPin, euros, login, skipWithoutCredentials } from './helpers'

// Ingrés i retirada no vàlids, compra i venda des de la fitxa, ordres pendents i filtres de l'historial contra DEV
// (US3.2, US3.3, US3.5, US6.3, US6.5, US6.6, US6.7, US7.2, US8.1, US8.2, US8.8, US10.1, US14.1).
// Cada test deixa l'usuari de prova com estava: les validacions no mouen diners, la venda torna les unitats que s'han
// comprat (només es perden les dues comissions, 0,02 € per volta) i l'ordre pendent es cancel·la
skipWithoutCredentials()

test.beforeEach(async ({ page }) => {
  await login(page)
})

test('ingrés amb imports no vàlids (US3.2)', async ({ page }) => {
  const before = await balance(page)
  const amount = page.getByTestId('deposit-amount')
  const deposit = page.getByRole('button', { name: 'Ingressar' })

  for (const [value, error] of [
    ['0,50', "L'import mínim d'ingrés és d'1 €."],
    ['10001', "L'import màxim per operació és de 10.000 €."],
    ['1,234', 'Introdueix un import en euros amb dos decimals com a màxim.'],
  ]) {
    await amount.fill(value)
    await deposit.click()
    await expect(page.getByText(error)).toBeVisible()
  }

  expect(await balance(page)).toBeCloseTo(before, 2)
})

test('retirada inferior a 1 € o superior al saldo (US3.3)', async ({ page }) => {
  const before = await balance(page)
  const amount = page.getByTestId('withdrawal-amount')
  const next = page.getByRole('button', { name: 'Continua' })

  await amount.fill('0,50')
  await next.click()
  await expect(page.getByText("L'import mínim de retirada és d'1 €.")).toBeVisible()

  await amount.fill(String(Math.ceil(before) + 100))
  await next.click()
  await expect(page.getByText(/^Saldo insuficient\. Et falten/)).toBeVisible()
  await expect(page.getByTestId('pin-input')).toBeHidden()
})

test('comprar per import i vendre les mateixes unitats des de la fitxa (US10.1, US14.1, US6.3, US6.5, US8.2, US8.8)', async ({ page }) => {
  const start = await balance(page)

  // Compra d'1 € d'Ethereum: la cripto s'executa sempre a l'instant
  await page.goto('/actius/ETH')
  await page.getByTestId('asset-buy').click()
  await page.getByTestId('buy-amount').fill('1')
  await page.getByTestId('buy-continue').click()
  await confirmPin(page)

  const bought = page.getByRole('dialog', { name: 'Compra executada' })
  await expect(bought).toContainText('Total carregat')
  // "0,00035425 ETH" → les unitats que després es venen
  const units = (await bought.getByRole('definition').first().innerText()).replace(/\s*ETH$/, '')
  await bought.getByRole('button', { name: 'Veure detall' }).click()
  const detail = page.getByRole('dialog', { name: "Detall de l'operació" })
  await expect(detail).toContainText("Preu d'execució")
  await detail.getByRole('button', { name: 'Tanca' }).click()

  // La posició surt a la Cartera, amb el resum a dalt
  await page.goto('/cartera')
  await expect(page.getByTestId('portfolio-summary')).toBeVisible()
  await expect(page.getByTestId('position-row').filter({ hasText: 'ETH' })).toBeVisible()

  // Venda de les mateixes unitats
  await page.goto('/actius/ETH')
  await page.getByTestId('asset-sell').click()
  await page.getByTestId('sell-units').fill(units)
  await page.getByTestId('sell-continue').click()
  await confirmPin(page)
  const sold = page.getByRole('dialog', { name: 'Venda executada' })
  await expect(sold).toContainText('Import net abonat')
  await sold.getByRole('button', { name: 'Veure detall' }).click()
  await expect(detail).toContainText('Guany o pèrdua')
  await detail.getByRole('button', { name: 'Tanca' }).click()

  // L'historial té les dues operacions a dalt, amb les unitats i el ticker
  await page.goto('/historial')
  const rows = page.getByTestId('movement-row')
  await expect(rows.nth(0)).toContainText(`Venda de ${units} ETH`)
  await expect(rows.nth(1)).toContainText(`Compra de ${units} ETH`)
  await rows.nth(0).click()
  await expect(detail).toContainText("Preu d'execució")
  await page.getByTestId('order-close').click()
  await expect(detail).toBeHidden()

  // La Cartera mostra el resultat de les vendes, encara que ja no quedin posicions obertes
  await page.goto('/cartera')
  await expect(page.getByTestId('summary-realized')).toHaveText(/€/)
  // Només s'hi han deixat les comissions i la diferència de preu entre la compra i la venda
  expect(Math.abs((await balance(page)) - start)).toBeLessThan(0.5)
})

test('amb el mercat tancat l\'ordre queda pendent i es pot cancel·lar (US6.6, US6.7, US6.3)', async ({ page }) => {
  await page.goto('/actius/AAPL')
  await expect(page.getByTestId('asset-price')).toHaveText(/€/)
  test.skip(!(await page.getByTestId('market-closed').isVisible()), 'El mercat de les accions és obert: no queda cap ordre pendent')

  await page.goto('/compte-efectiu')
  await expect(page.getByTestId('reserved')).toHaveText(/\d/)
  const reservedBefore = euros(await page.getByTestId('reserved').innerText())

  await page.goto('/actius/AAPL')
  await page.getByTestId('asset-buy').click()
  await page.getByTestId('buy-amount').fill('1')
  await page.getByTestId('buy-continue').click()
  await expect(page.getByTestId('market-closed-notice')).toContainText('El mercat està tancat.')
  await confirmPin(page)
  const pending = page.getByRole('dialog', { name: 'Ordre pendent' })
  await expect(pending).toContainText("L'ordre s'executarà a l'obertura al preu d'aquell moment.")
  await pending.getByRole('button', { name: 'Tanca' }).click()

  await page.goto('/compte-efectiu')
  await expect.poll(async () => euros(await page.getByTestId('reserved').innerText())).toBeGreaterThan(reservedBefore)

  await page.goto('/historial')
  const order = page.getByTestId('movement-row').first()
  await expect(order.getByTestId('movement-status')).toHaveText('Pendent')
  await order.getByTestId('movement-cancel').click()
  await expect(order.getByTestId('movement-status')).toHaveText('Cancel·lada')
  await expect(order.getByTestId('movement-cancel')).toHaveCount(0)

  await page.goto('/compte-efectiu')
  await expect.poll(async () => euros(await page.getByTestId('reserved').innerText())).toBeCloseTo(reservedBefore, 2)
})

test('historial: filtres per tipus, actiu i estat, rang invàlid i netejar (US3.5, US7.2)', async ({ page }) => {
  await page.goto('/historial')
  await expect(page.getByTestId('movement-row').first()).toBeVisible()
  const types = page.getByTestId('movement-type')

  await page.getByTestId('filter-type').selectOption('ingres')
  // La llista es recarrega en canviar el filtre: s'espera fins que no queda cap fila d'un altre tipus
  await expect(types.filter({ hasNotText: 'Ingrés' })).toHaveCount(0)
  await expect(types.first()).toBeVisible()

  await page.getByTestId('filters-clear').click()
  await expect(page.getByTestId('filter-type')).toHaveValue('tots')

  // Amb un actiu triat només hi ha compres i vendes d'aquell actiu. Les opcions 0 i 1 són el text d'ajuda i "Tots"
  await page.getByTestId('filter-asset').selectOption({ index: 2 })
  await expect(types.filter({ hasText: /Ingrés|Retirada/ })).toHaveCount(0)

  await page.getByTestId('filter-status').selectOption('executada')
  await expect(page.getByTestId('movement-status').filter({ hasNotText: 'Executada' })).toHaveCount(0)

  await page.getByTestId('filters-clear').click()
  await expect(page.getByTestId('filter-status')).toHaveValue('tots')
  await expect(page.getByTestId('filter-asset')).toHaveValue('tots')

  await page.getByTestId('filter-from').fill('2026-12-31')
  await page.getByTestId('filter-to').fill('2026-01-01')
  await expect(page.getByText("La data d'inici no pot ser posterior a la data de fi.")).toBeVisible()
})
