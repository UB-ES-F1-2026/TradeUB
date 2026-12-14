import { formatCurrency } from './currency'
import { parseAmount } from './deposit'

// Targeta simulada amb arrodoniment (US20.1). Els missatges del backend que es mostren tal com arriben són els
// del 422 (saldo insuficient, targeta sense activar, comerç o import buits)
export const CARD_LOAD_ERROR = "No s'ha pogut carregar la targeta. Torna-ho a provar."
export const CARD_ACTIVATE_ERROR = "No s'ha pogut activar la targeta. Torna-ho a provar."
export const CARD_ASSET_REQUIRED_ERROR = "Tria l'actiu on vols invertir els arrodoniments."
export const MERCHANT_REQUIRED_ERROR = 'Introdueix el nom del comerç.'
export const AMOUNT_REQUIRED_ERROR = "Introdueix l'import del pagament."
export const AMOUNT_FORMAT_ERROR = 'Introdueix un import en euros amb dos decimals com a màxim.'
export const AMOUNT_MIN_ERROR = "L'import ha de ser superior a 0 €."
export const PAYMENT_FAILED_ERROR = "No s'ha pogut processar el pagament. El teu saldo no ha canviat."

// Import mínim d'una ordre: quan l'acumulat hi arriba, el backend compra l'actiu per aquest import
export const ROUND_UP_INVEST_THRESHOLD = 1

// Error de l'import del pagament, o '' si es pot enviar
export function paymentAmountError(text) {
  if (!text.trim()) return AMOUNT_REQUIRED_ERROR
  const amount = parseAmount(text)
  if (amount === null) return AMOUNT_FORMAT_ERROR
  if (Number(amount) <= 0) return AMOUNT_MIN_ERROR
  return ''
}

// "Actiu (TICKER)", el mateix format que el filtre de l'historial
export const cardAssetOptions = (assets) =>
  (assets ?? []).map((asset) => ({ value: asset.ticker, label: `${asset.name} (${asset.ticker})` }))

// Missatge de la compra que ha provocat un pagament (C3): executada, o pendent amb el mercat tancat (US6.6)
export function investmentMessage(investment, ticker) {
  if (!investment) return ''
  const amount = formatCurrency(Number(investment.amount))
  if (investment.status === 'pendent') {
    return `Els arrodoniments han arribat a 1 €: la compra de ${amount} en ${ticker} queda pendent fins a l'obertura del mercat.`
  }
  return `Els arrodoniments han arribat a 1 €: s'han invertit ${amount} en ${ticker}.`
}
