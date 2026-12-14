import { MAX_AMOUNT_DECIMALS, parseAmountCents, toCents } from './buy'
import { formatCurrency } from './currency'
import { decimalsOf, isDecimalText } from './units'

// Alertes de preu d'un actiu (US15.1), amb GET, POST i DELETE /alerts. La direcció la decideix el backend amb el preu del
// moment de crear-la: aquí només es calcula per explicar a l'usuari quan rebrà l'avís

export const ALERTS_LOAD_ERROR = "No s'han pogut carregar les alertes. Torna-ho a provar."
export const ALERT_CREATE_ERROR = "No s'ha pogut crear l'alerta. Torna-ho a provar."
export const ALERT_DELETE_ERROR = "No s'ha pogut esborrar l'alerta. Torna-ho a provar."
export const NO_ALERTS = "No tens cap alerta activa d'aquest actiu."

export const TARGET_REQUIRED_ERROR = 'Introdueix el preu objectiu.'
// Mateixos textos que retorna el backend (api/alerts.py)
export const TARGET_FORMAT_ERROR = 'El preu objectiu ha de ser un nombre positiu.'
export const TARGET_DECIMALS_ERROR = 'El preu objectiu admet 2 decimals com a màxim.'
export const TARGET_EQUALS_PRICE_ERROR = 'El preu objectiu ha de ser diferent del preu actual.'

export const alertsPath = (ticker) => `/alerts?ticker=${encodeURIComponent(ticker)}`

// Error del preu objectiu escrit (amb coma o punt), o '' si es pot enviar
export function targetError(text, price) {
  const value = (text ?? '').trim()
  if (!value) return TARGET_REQUIRED_ERROR
  if (isDecimalText(value) && decimalsOf(value) > MAX_AMOUNT_DECIMALS) return TARGET_DECIMALS_ERROR
  const cents = parseAmountCents(value)
  if (cents === null) return TARGET_FORMAT_ERROR
  return cents === toCents(price) ? TARGET_EQUALS_PRICE_ERROR : ''
}

// 'puja' si l'objectiu és més alt que el preu actual; 'baixa' si és més baix (C1)
export const targetDirection = (cents, price) => (cents > toCents(price) ? 'puja' : 'baixa')

// "quan pugi a 250,00 €" o "quan baixi a 190,00 €"
export const alertCondition = (direction, target) =>
  `quan ${direction === 'puja' ? 'pugi' : 'baixi'} a ${formatCurrency(Number(target))}`
