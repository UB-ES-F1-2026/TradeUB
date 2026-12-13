import { formatCurrency } from './currency'

// Tipus de moviment d'efectiu tal com els retorna GET /account/movements (US3.5). La compra (US6.1) i la venda
// (US6.2) també mouen efectiu: la compra resta del saldo i la venda hi suma l'import net. El pagament amb la targeta
// simulada (US20.1) resta del saldo
export const MOVEMENT_TYPE_LABELS = {
  ingres: 'Ingrés',
  retirada: 'Retirada',
  compra: 'Compra',
  venda: 'Venda',
  targeta: 'Pagament amb targeta',
}

// Valor del filtre "Tots": no s'envia cap tipus al backend
export const ALL_MOVEMENT_TYPES = 'tots'

export const MOVEMENT_TYPE_OPTIONS = [
  { value: ALL_MOVEMENT_TYPES, label: 'Tots' },
  { value: 'ingres', label: MOVEMENT_TYPE_LABELS.ingres },
  { value: 'retirada', label: MOVEMENT_TYPE_LABELS.retirada },
  { value: 'compra', label: MOVEMENT_TYPE_LABELS.compra },
  { value: 'venda', label: MOVEMENT_TYPE_LABELS.venda },
  { value: 'targeta', label: MOVEMENT_TYPE_LABELS.targeta },
]

export const movementTypeLabel = (type) => MOVEMENT_TYPE_LABELS[type] ?? type

// Filtre "Estat" (US7.2): els estats d'una compra o venda. El backend en filtrar per estat només retorna ordres
export const MOVEMENT_STATUS_OPTIONS = [
  { value: ALL_MOVEMENT_TYPES, label: 'Tots' },
  { value: 'executada', label: 'Executada' },
  { value: 'pendent', label: 'Pendent' },
  { value: 'cancellada', label: 'Cancel·lada' },
  { value: 'rebutjada', label: 'Rebutjada' },
]

// Filtre "Actiu" (US7.2): "Tots" i els actius de GET /orders/assets ([{ asset_id, ticker, name }], ordenats pel
// nom), com "Apple (AAPL)". El valor és l'id en text perquè el select treballa amb text
export const movementAssetOptions = (assets) => [
  { value: ALL_MOVEMENT_TYPES, label: 'Tots' },
  ...(assets ?? []).map((asset) => ({ value: String(asset.asset_id), label: `${asset.name} (${asset.ticker})` })),
]

// Estat d'una compra o venda de l'historial (US6.6): 'executada', 'pendent', 'rebutjada' o 'cancellada' (US6.7). Els
// ingressos i les retirades no en tenen (la columna "Estat" queda buida), encara que el backend els marqui com a
// executats
export function movementStatus(movement) {
  if (movement.type !== 'compra' && movement.type !== 'venda') return null
  return movement.status ?? 'executada'
}

// Les ordres pendents van a dalt de l'historial, en un grup a part (US6.6)
export const isPendingMovement = (movement) => movementStatus(movement) === 'pendent'

// L'import arriba amb signe (negatiu a les retirades i a les compres). PostgREST pot retornar els numeric com a text
export const isIncoming = (amount) => Number(amount) >= 0

// "+250,00 €" o "−100,00 €", amb el signe menys tipogràfic
export function formatSignedAmount(amount) {
  const value = Number(amount)
  return `${value >= 0 ? '+' : '−'}${formatCurrency(Math.abs(value))}`
}

// 13/11/2026, a l'hora local de l'usuari
export const formatMovementDate = (iso) =>
  new Date(iso).toLocaleDateString('ca-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })

// 10:42, a l'hora local de l'usuari
export const formatMovementTime = (iso) =>
  new Date(iso).toLocaleTimeString('ca-ES', { hour: '2-digit', minute: '2-digit' })
