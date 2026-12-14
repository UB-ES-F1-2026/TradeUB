import { MAX_UNITS_DECIMALS, decimalsOf, isDecimalText, parseScaled } from './units'

// Compra d'un actiu simulat (US6.1), per unitats o per import (US14.1). El càlcul és el mateix que fa buy_asset al
// backend: aquí només serveix per mostrar la revisió abans de confirmar. L'import que es cobra de veritat el decideix el
// backend amb el preu del catàleg

// La comissió és l'1% de l'import, arrodonit a l'alça al cèntim, amb un màxim d'1 €
export const COMMISSION_RATE_PCT = 1
export const MAX_COMMISSION_CENTS = 100
// Import mínim d'una ordre (decisió del PO), en els dos modes. Només la venda de totes les unitats lliures n'està exempta
export const MIN_ORDER_CENTS = 100
export const MAX_AMOUNT_DECIMALS = 2

// Mode de la targeta: "Import (€)" o "Unitats". Comprar s'obre en Import i Vendre, en Unitats
export const ORDER_MODE = { amount: 'amount', units: 'units' }
export const ORDER_MODE_OPTIONS = [
  { id: ORDER_MODE.amount, label: 'Import (€)' },
  { id: ORDER_MODE.units, label: 'Unitats' },
]

export const UNITS_REQUIRED_ERROR = 'Introdueix les unitats que vols comprar.'
export const AMOUNT_REQUIRED_ERROR = "Introdueix l'import que vols invertir."
// Mateixos textos que retorna el backend (api/orders.py)
export const UNITS_FORMAT_ERROR = 'Les unitats han de ser un nombre positiu.'
export const UNITS_DECIMALS_ERROR = 'Les unitats admeten 8 decimals com a màxim.'
export const AMOUNT_FORMAT_ERROR = "L'import ha de ser un nombre positiu."
export const AMOUNT_DECIMALS_ERROR = "L'import admet 2 decimals com a màxim."
export const MIN_AMOUNT_ERROR = "L'import mínim és d'1 €."
export const BUY_INSUFFICIENT_BALANCE_ERROR = 'No tens saldo suficient per fer aquesta compra.'
export const BUY_FAILED_ERROR = "No s'ha pogut processar la compra. El teu saldo no ha canviat."

// Unitats escrites (amb coma o punt, fins a 8 decimals) → enter escalat (BigInt, units.js). null si no són vàlides
export function parseUnits(text) {
  const units = parseScaled(text, MAX_UNITS_DECIMALS)
  return units !== null && units > 0n ? units : null
}

// Error de les unitats escrites, o '' si es poden enviar
export function unitsError(text, requiredError = UNITS_REQUIRED_ERROR) {
  const value = (text ?? '').trim()
  if (!value) return requiredError
  if (isDecimalText(value) && decimalsOf(value) > MAX_UNITS_DECIMALS) return UNITS_DECIMALS_ERROR
  return parseUnits(value) === null ? UNITS_FORMAT_ERROR : ''
}

// Import escrit (amb coma o punt, fins a 2 decimals) → cèntims. null si no és vàlid
export function parseAmountCents(text) {
  const cents = parseScaled(text, MAX_AMOUNT_DECIMALS)
  return cents !== null && cents > 0n ? Number(cents) : null
}

// Error de l'import escrit, o '' si es pot enviar. El mínim d'1 € es comprova aquí, abans de calcular res
export function amountError(text, requiredError = AMOUNT_REQUIRED_ERROR) {
  const value = (text ?? '').trim()
  if (!value) return requiredError
  if (isDecimalText(value) && decimalsOf(value) > MAX_AMOUNT_DECIMALS) return AMOUNT_DECIMALS_ERROR
  const cents = parseAmountCents(value)
  if (cents === null) return AMOUNT_FORMAT_ERROR
  return cents < MIN_ORDER_CENTS ? MIN_AMOUNT_ERROR : ''
}

// L'import que s'envia al backend, amb punt: "50,5" → "50.50"
export const amountText = (cents) => (cents / 100).toFixed(2)

// Els imports es calculen en cèntims enters perquè 3 × 10.1 no doni 30.299999…
// PostgREST pot retornar els numeric com a text, per això es passa per Number. També el fa servir la venda
export function toCents(amount) {
  return Math.round(Number(amount) * 100)
}

// Preu en milionèsimes d'euro (el catàleg en guarda 6 decimals), per multiplicar-lo per les unitats sense floats
const priceMicros = (price) => BigInt(Math.round(Number(price) * 1e6))

// Import d'unes unitats al preu donat, en cèntims: round(unitats × preu, 2), com el numeric(14, 2) del backend.
// unitats (10^-8) × preu (10^-6) dona 10^-14 €; per passar a cèntims es divideix per 10^12 arrodonint la meitat amunt
export function unitsAmountCents(units, price) {
  const value = units * priceMicros(price)
  return Number((value + 500_000_000_000n) / 1_000_000_000_000n)
}

// Unitats que es compren o es venen amb un import: trunc(import / preu, 8), com fa el backend. En enter escalat
export function unitsForAmount(cents, price) {
  const micros = priceMicros(price)
  return micros > 0n ? (BigInt(cents) * 1_000_000_000_000n) / micros : 0n
}

// Comissió en cèntims: l'1% arrodonit a l'alça (ceil) i, com a màxim, 1 €
export function commissionCents(costCents) {
  return Math.min(Math.ceil((costCents * COMMISSION_RATE_PCT) / 100), MAX_COMMISSION_CENTS)
}

// Revisió d'una compra per unitats (enter escalat), en euros. Amb el saldo desconegut (null), remaining i missing són
// null i enough és true: només el backend pot dir si n'hi ha prou. belowMinimum: l'import no arriba a 1 €
export function buyQuote(units, price, balance = null) {
  const cost = unitsAmountCents(units, price)
  const commission = commissionCents(cost)
  const total = cost + commission
  const remaining = balance === null ? null : toCents(balance) - total

  return {
    units,
    cost: cost / 100,
    commission: commission / 100,
    total: total / 100,
    remaining: remaining === null ? null : remaining / 100,
    enough: remaining === null || remaining >= 0,
    // Import que falta per poder comprar, per a l'avís de saldo insuficient
    missing: remaining === null || remaining >= 0 ? null : -remaining / 100,
    belowMinimum: cost < MIN_ORDER_CENTS,
  }
}

// Revisió d'una compra per import (cèntims): les unitats resultants i el que costen. L'import de l'ordre pot quedar un
// cèntim per sota del demanat pel truncament de les unitats; la comissió s'hi suma, com a la compra per unitats
export const buyQuoteForAmount = (cents, price, balance = null) =>
  buyQuote(unitsForAmount(cents, price), price, balance)
