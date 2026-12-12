import { expect, test } from '@playwright/test'
import { login, skipWithoutCredentials } from './helpers'

// Formularis del Perfil (US1.5, US4.1, US4.2) contra DEV. Només es proven les validacions i "Cancel·la": no es desa
// cap dada, ni el PIN ni la contrasenya, i no es gasta cap intent de PIN
skipWithoutCredentials()

test.beforeEach(async ({ page }) => {
  await login(page)
  await page.goto('/perfil')
})

test('el PIN nou ha de tenir 4 dígits i coincidir (US1.5)', async ({ page }) => {
  await page.getByRole('button', { name: 'Canviar el PIN' }).click()
  const pin = page.getByLabel('PIN nou', { exact: true })
  const repeat = page.getByLabel('Repeteix el PIN nou')
  const save = page.getByRole('button', { name: 'Desa el PIN' })

  await pin.fill('12')
  await repeat.fill('12')
  await save.click()
  await expect(page.getByText('El PIN ha de tenir 4 dígits.').first()).toBeVisible()

  await pin.fill('1234')
  await repeat.fill('4321')
  await save.click()
  await expect(page.getByText('Els PIN no coincideixen.')).toBeVisible()

  await page.getByRole('button', { name: 'Cancel·lar' }).click()
  await expect(save).toBeHidden()
})

test('canvi de contrasenya: requisits, errors i cancel·lar (US4.2)', async ({ page }) => {
  await page.getByRole('button', { name: 'Canvia la contrasenya' }).click()
  await expect(page.getByText('Mínim 8 caràcters')).toBeVisible()
  await expect(page.getByText('Almenys un número')).toBeVisible()
  const save = page.getByRole('button', { name: 'Desa', exact: true })

  await page.getByLabel('Contrasenya nova', { exact: true }).fill('Prova1234')
  await page.getByLabel('Repeteix la contrasenya nova').fill('Prova1234')
  await save.click()
  await expect(page.getByText('Introdueix la contrasenya actual.')).toBeVisible()

  await page.getByLabel('Contrasenya actual').fill('qualsevol')
  await page.getByLabel('Repeteix la contrasenya nova').fill('Prova12345')
  await save.click()
  await expect(page.getByText('Les contrasenyes no coincideixen.')).toBeVisible()

  await page.getByRole('button', { name: 'Cancel·la' }).click()
  await expect(save).toBeHidden()
})

test('editar les dades personals: camp buit i cancel·lar sense desar (US4.1)', async ({ page }) => {
  await page.getByTestId('edit-personal-data').click()
  const name = page.getByLabel('Nom', { exact: true })
  const before = await name.inputValue()
  await expect(page.getByLabel('NIF/NIE')).toHaveCount(0)

  await name.fill('')
  await page.getByRole('button', { name: 'Desa', exact: true }).click()
  await expect(page.getByText('Cal omplir tots els camps obligatoris.')).toBeVisible()
  await expect(page.getByText('Camp obligatori.')).toBeVisible()

  await page.getByRole('button', { name: 'Cancel·la' }).click()
  await expect(page.getByText(before, { exact: true })).toBeVisible()
})
