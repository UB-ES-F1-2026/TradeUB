import { formatCurrency } from './currency'
import { formatMovementDate, formatMovementTime, formatSignedAmount } from './movements'

// Detall d'una compra o venda (US6.5), tal com el retorna GET /orders/{id}. Tot surt de l'ordre desada: no es
// recalcula res amb el preu actual de l'actiu

export const ORDER_LOAD_ERROR = "No s'ha pogut carregar el detall de l'operació. Torna-ho a provar."

// Avís del diàleg del PIN amb el mercat de l'actiu tancat (US6.6, MarketClosedNotice)
export const MARKET_CLOSED_NOTICE = "El mercat està tancat. L'ordre s'executarà a l'obertura al preu d'aquell moment."

const SIDE_LABELS = { compra: 'Compra', venda: 'Venda' }

// Estats d'una ordre (US6.6): amb el mercat tancat queda pendent i, a l'obertura, s'executa o es rebutja per falta de
// saldo. Mentre és pendent, l'usuari la pot cancel·lar (US6.7). El valor de la base de dades no porta punt volat
export const ORDER_STATUS = { executed: 'executada', pending: 'pendent', rejected: 'rebutjada', cancelled: 'cancellada' }
const STATUS_LABELS = { executada: 'Executada', pendent: 'Pendent', rebutjada: 'Rebutjada', cancellada: 'Cancel·lada' }
// Variant de UiBadge de cada estat
const STATUS_VARIANTS = { executada: 'success', pendent: 'warning', rebutjada: 'danger', cancellada: 'neutral' }

// Cancel·lació d'una ordre pendent (US6.7). Els errors del backend (404, 409 "Aquesta ordre ja no es pot cancel·lar.",
// 403 i 500) ja porten un missatge per a l'usuari; aquest és per quan no s'hi arriba (per exemple, sense xarxa)
export const CANCEL_ORDER_LABEL = "Cancel·la l'ordre"
export const CANCEL_ORDER_ERROR = "No s'ha pogut cancel·lar l'ordre. Torna-ho a provar."

export const isCancellable = (status) => status === ORDER_STATUS.pending

// Un ApiError porta el codi HTTP a status. Es comprova pel nom per no dependre de services/api, que carrega Supabase
const isApiError = (error) => error?.name === 'ApiError' && Number.isInteger(error.status)

export const cancelOrderErrorMessage = (error) =>
  isApiError(error) && error.status !== 401 ? error.message : CANCEL_ORDER_ERROR

// 409: l'ordre ja no és pendent (s'ha executat a l'obertura o ja s'havia cancel·lat). Cal tornar a llegir-la
export const isOrderOutdated = (error) => isApiError(error) && error.status === 409

export const orderSideLabel = (side) => SIDE_LABELS[side] ?? side
export const orderStatusLabel = (status) => STATUS_LABELS[status] ?? status
export const orderStatusVariant = (status) => STATUS_VARIANTS[status] ?? 'neutral'

// Les unitats arriben com a numeric(20, 8): "3.00000000" → "3". Només s'admeten enteres, però es mostren igualment
// els decimals que hi hagi
export function formatUnits(units) {
  return new Intl.NumberFormat('ca-ES', { maximumFractionDigits: 8 }).format(Number(units))
}

// Preu d'execució: arriba amb fins a 6 decimals (numeric(18, 6)). Amb dos decimals, una cripto barata com DOGE (0,0812 €)
// es veuria com 0,08 €; per això se'n mostren els que calguin, amb dos com a mínim
export function formatOrderPrice(price) {
  return new Intl.NumberFormat('ca-ES', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(Number(price))
}

const formatDateTime = (iso) => `${formatMovementDate(iso)} · ${formatMovementTime(iso)}`

// Data i hora de l'execució, a l'hora local de l'usuari: "13/11/2026 · 10:42". Sense execució, la de l'ordre
export function formatOrderDateTime(order) {
  return formatDateTime(order.executed_at ?? order.created_at)
}

// Detall en forma de rebut (variant B dels mocks): a dalt l'import amb signe, el concepte i l'estat; a sota, les
// caixes "Operació" i "Imports". `total` és el que s'ha carregat al saldo en una compra (import + comissió) i el que
// s'hi ha abonat en una venda (import − comissió).
// Una ordre pendent o rebutjada (US6.6) no té preu ni imports reals: es mostren el preu i el total estimats del
// moment de crear-la, i cap saldo resultant. La rebutjada també mostra el motiu
export function orderDetail(order) {
  const money = (value) => formatCurrency(Number(value))
  const isSale = order.side === 'venda'
  const executed = order.status === ORDER_STATUS.executed
  const units = formatUnits(order.units)
  const total = executed ? order.total : order.estimated_total

  const operation = [
    { key: 'side', label: 'Tipus', value: orderSideLabel(order.side) },
    { key: 'asset', label: 'Actiu', value: `${order.asset.name} · ${order.asset.ticker}` },
    { key: 'units', label: 'Unitats', value: units, numeric: true },
  ]
  if (executed) {
    operation.push(
      { key: 'price', label: "Preu d'execució", value: formatOrderPrice(order.price), numeric: true },
      { key: 'date', label: 'Data i hora', value: formatOrderDateTime(order), numeric: true },
    )
    // Una ordre que ha estat pendent s'executa a l'obertura, més tard que quan es va crear
    if (order.estimated_price !== null && order.estimated_price !== undefined) {
      operation.push({ key: 'created', label: "Data de l'ordre", value: formatDateTime(order.created_at), numeric: true })
    }
  } else {
    operation.push(
      { key: 'price', label: 'Preu estimat', value: formatOrderPrice(order.estimated_price), numeric: true },
      { key: 'date', label: "Data de l'ordre", value: formatDateTime(order.created_at), numeric: true },
    )
    if (order.rejection_reason) {
      operation.push({ key: 'reason', label: 'Motiu', value: order.rejection_reason })
    }
  }

  const amounts = executed
    ? [
        // C2: "Import (unitats × preu)"
        {
          key: 'amount',
          label: `Import (${units} × ${formatOrderPrice(order.price)})`,
          value: money(order.amount),
          numeric: true,
        },
        // A la venda la comissió es resta de l'import: es mostra en negatiu
        {
          key: 'commission',
          label: 'Comissió',
          value: isSale ? formatSignedAmount(-Number(order.commission)) : money(order.commission),
          numeric: true,
        },
        {
          key: 'total',
          label: isSale ? 'Import net abonat' : 'Total carregat',
          value: money(order.total),
          numeric: true,
          strong: true,
        },
        {
          key: 'balance',
          label: 'Saldo resultant',
          value: order.balance_after === null || order.balance_after === undefined ? '—' : money(order.balance_after),
          numeric: true,
        },
      ]
    : [{ key: 'total', label: 'Total estimat', value: money(order.estimated_total), numeric: true, strong: true }]

  return {
    // La compra treu diners del saldo (−) i la venda n'hi posa (+), com a l'historial
    headline: formatSignedAmount(isSale ? total : -Number(total)),
    // Una ordre no executada no ha mogut diners: l'import no va en verd ni en vermell
    trend: executed ? (isSale ? 'up' : 'down') : 'neutral',
    concept: `${orderSideLabel(order.side)} de ${units} ${order.asset.ticker}`,
    status: orderStatusLabel(order.status),
    statusVariant: orderStatusVariant(order.status),
    operation,
    amounts,
  }
}
