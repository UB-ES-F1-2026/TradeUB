// Unitats d'un actiu amb fins a 8 decimals (US14.1). Es fan servir a la compra, la venda, el diàleg del PIN, el resultat
// (US6.3), el detall (US6.5), la Cartera (US8.2) i la fitxa (US10.1).
// Per calcular-hi sense errors de coma flotant (0.1 + 0.2), les unitats es guarden com a enters escalats: un BigInt
// amb les cent-milionèsimes d'unitat ("0,0125" → 1250000n), com toCents fa amb els cèntims

export const MAX_UNITS_DECIMALS = 8
export const UNITS_SCALE = 10n ** BigInt(MAX_UNITS_DECIMALS)

// Xifres amb coma o punt decimal: "3", "0,0125", "2.5". Els decimals es comproven a part, per poder-ne avisar
const DECIMAL_PATTERN = /^\d+([.,]\d+)?$/

// Decimals d'un text numèric ja validat: "0,0125" → 4, "3" → 0
export const decimalsOf = (text) => (text.split(/[.,]/)[1] ?? '').length

export const isDecimalText = (text) => DECIMAL_PATTERN.test(text)

// Text amb coma o punt i com a màxim `decimals` decimals → enter escalat a 10^decimals (BigInt). null si no ho és
export function parseScaled(text, decimals) {
  const value = (text ?? '').trim()
  if (!isDecimalText(value) || decimalsOf(value) > decimals) return null
  const [whole, fraction = ''] = value.split(/[.,]/)
  return BigInt(whole + fraction.padEnd(decimals, '0'))
}

// Unitats que arriben del backend o del store: text ("0.0125", "3.00000000") o número (0.0125). Un número com 1e-8 no
// passa el patró, per això els números s'escalen amb Math.round (exacte fins a uns 90 milions d'unitats)
export function scaledUnitsFrom(units) {
  if (typeof units === 'bigint') return units
  const text = String(units ?? '').trim()
  if (isDecimalText(text) && decimalsOf(text) <= MAX_UNITS_DECIMALS) return parseScaled(text, MAX_UNITS_DECIMALS)
  const value = Number(units)
  return Number.isFinite(value) ? BigInt(Math.round(value * Number(UNITS_SCALE))) : 0n
}

// Enter escalat → text per a l'API, amb punt i sense zeros de més: 1250000n → "0.0125", 300000000n → "3"
export function unitsToText(scaled) {
  const whole = scaled / UNITS_SCALE
  const fraction = (scaled % UNITS_SCALE).toString().padStart(MAX_UNITS_DECIMALS, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : `${whole}`
}

// Per escriure-les al camp de les unitats, amb coma i sense separador de milers: "0,0125"
export const unitsInputText = (scaled) => unitsToText(scaled).replace('.', ',')

// Unitats per mostrar, sense zeros de més i amb coma: "3.00000000" → "3", "0.0125" → "0,0125", 1250000n → "0,0125".
// Les unitats d'una posició es passen per Number: amb 8 decimals hi caben sense perdre res
export function formatUnits(units) {
  const value = typeof units === 'bigint' ? unitsToText(units) : units
  return new Intl.NumberFormat('ca-ES', { maximumFractionDigits: MAX_UNITS_DECIMALS }).format(Number(value))
}

// "1 unitat", "3 unitats", "0,5 unitats"
export function unitsLabel(units) {
  const text = formatUnits(units)
  return text === '1' ? '1 unitat' : `${text} unitats`
}
