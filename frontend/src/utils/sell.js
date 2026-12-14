import {
  MIN_AMOUNT_ERROR,
  MIN_ORDER_CENTS,
  amountError,
  commissionCents,
  parseUnits,
  unitsAmountCents,
  unitsError,
  unitsForAmount,
} from './buy'

// Venda d'unitats d'una posició (US6.2), per unitats o per import (US14.1). El càlcul és el mateix que fa sell_asset al
// backend: aquí només serveix per mostrar l'import net abans de confirmar. El que s'ingressa de veritat ho decideix el
// backend amb el preu del catàleg. La comissió és la de la compra, però es descompta de l'import

export const SELL_UNITS_REQUIRED_ERROR = 'Introdueix les unitats que vols vendre.'
export const SELL_AMOUNT_REQUIRED_ERROR = "Introdueix l'import que vols vendre."
// Una posició de menys de 0,02 € no es pot vendre: la comissió s'emportaria tot l'import (decisió del PO)
export const SELL_NET_ERROR = "L'import de la venda no cobreix la comissió."
// Textos que retorna POST /orders/sell (api/orders.py)
export const SELL_INSUFFICIENT_UNITS_ERROR = "No tens prou unitats d'aquest actiu per vendre."
export const SELL_FAILED_ERROR = "No s'ha pogut processar la venda. El teu saldo no ha canviat."

// Error de les unitats escrites, o '' si es poden enviar. Com a màxim, les unitats lliures (free, enter escalat)
export function sellUnitsError(text, free) {
  const error = unitsError(text, SELL_UNITS_REQUIRED_ERROR)
  if (error) return error
  return parseUnits(text) > free ? SELL_INSUFFICIENT_UNITS_ERROR : ''
}

// Error de l'import escrit, o '' si es pot enviar (el màxim depèn del preu: el comprova sellQuoteError)
export const sellAmountError = (text) => amountError(text, SELL_AMOUNT_REQUIRED_ERROR)

// Revisió d'una venda per unitats (enter escalat), en euros: import brut, comissió i import net que s'ingressa al saldo
export function sellQuote(units, price) {
  const amount = unitsAmountCents(units, price)
  const commission = commissionCents(amount)
  return {
    units,
    amount: amount / 100,
    commission: commission / 100,
    net: (amount - commission) / 100,
  }
}

// Revisió d'una venda per import brut (cèntims): les unitats que es venen són trunc(import / preu, 8)
export const sellQuoteForAmount = (cents, price) => sellQuote(unitsForAmount(cents, price), price)

// Error de la revisió, o '' si es pot vendre. Mínim d'1 €, llevat que es venguin totes les unitats lliures ("Ven-ho tot"),
// i mai més unitats de les lliures. L'import net ha de ser positiu
export function sellQuoteError(quote, free) {
  if (quote.units > free) return SELL_INSUFFICIENT_UNITS_ERROR
  if (quote.net <= 0) return SELL_NET_ERROR
  if (Math.round(quote.amount * 100) < MIN_ORDER_CENTS && quote.units < free) return MIN_AMOUNT_ERROR
  return ''
}
