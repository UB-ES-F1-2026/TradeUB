import { expect, test } from '@playwright/test'

// Usuari de prova de DEV (QA 6, #158): verificat, amb PIN i IBAN de prova i sense 2FA. Les credencials venen de
// frontend/.env.e2e en local i dels secrets a la CI
export const { E2E_EMAIL, E2E_PASSWORD, E2E_PIN } = process.env
export const WRONG_PIN = E2E_PIN === '0000' ? '1111' : '0000'

export function skipWithoutCredentials() {
  test.skip(!E2E_EMAIL || !E2E_PASSWORD || !E2E_PIN, 'Falten els secrets E2E_EMAIL, E2E_PASSWORD i E2E_PIN')
}

export async function fillLogin(page, password = E2E_PASSWORD) {
  await page.getByLabel('Correu electrònic').fill(E2E_EMAIL)
  await page.getByLabel('Contrasenya').fill(password)
  await page.getByRole('button', { name: 'Inicia sessió' }).click()
}

export async function login(page) {
  await page.goto('/login')
  await fillLogin(page)
  await expect(page).not.toHaveURL(/\/(login|mfa|onboarding)/)
}

// "1.234,56 €" → 1234.56, "−0,42 €" → -0.42
export const euros = (text) => Number(text.replace('−', '-').replace(/[^\d,-]/g, '').replace(',', '.'))

// Saldo disponible de Compte d'efectiu
export async function balance(page) {
  await page.goto('/compte-efectiu')
  const available = page.getByTestId('available')
  await expect(available).toHaveText(/\d/)
  return euros(await available.innerText())
}

export async function confirmPin(page, pin = E2E_PIN) {
  await page.getByTestId('pin-input').fill(pin)
  await page.getByRole('button', { name: 'Confirma' }).click()
}
