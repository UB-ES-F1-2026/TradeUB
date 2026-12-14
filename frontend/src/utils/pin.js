// PIN de seguretat de les operacions (US1.5): exactament 4 dígits numèrics.
// El backend torna a validar el format; aquí només s'evita enviar peticions que fallaran segur
export const PIN_LENGTH = 4

export const PIN_FORMAT_ERROR = 'El PIN ha de tenir 4 dígits.'
export const PIN_MISMATCH_ERROR = 'Els PIN no coincideixen.'
export const PIN_CURRENT_ERROR = 'El PIN actual és incorrecte.'
export const PIN_SAVE_ERROR = "No s'ha pogut desar el PIN. Torna-ho a provar."
// La targeta creia que no hi havia PIN (per exemple, s'ha configurat des d'una altra pestanya) i el backend ha
// demanat el PIN actual
export const PIN_ALREADY_SET_NOTICE = 'Ja tens un PIN configurat. Escriu el PIN actual per canviar-lo.'

// Errors en confirmar una operació amb el PIN (require_pin al backend): retirada, compra i venda
export const PIN_INCORRECT_ERROR = 'El PIN introduït és incorrecte.'
export const PIN_NOT_CONFIGURED_ERROR = 'Cal configurar el PIN de seguretat al perfil per fer aquesta operació.'
export const PIN_CHECK_FAILED_ERROR = "No s'ha pogut validar el PIN de seguretat. Torna-ho a provar més tard."
// Detail dels 500 de require_pin quan no es pot llegir o comprovar el PIN desat
const PIN_SERVER_ERRORS = ["No s'ha pogut recuperar el PIN", "No s'ha pogut comprovar el PIN"]

// Bloqueig del PIN per massa intents (US1.6): el backend respon 429 amb el temps que falta ("Torna-ho a provar d'aquí
// a 15 minuts.") i la capçalera Retry-After
export const PIN_LOCKED_STATUS = 429

// El PIN incorrecte (US1.6) porta els intents que queden després del text de sempre: "El PIN introduït és
// incorrecte. Et queden 2 intents." Es reconeix pel principi i es mostra sencer
const startsWith = (detail, prefix) => typeof detail === 'string' && detail.startsWith(prefix)

// Error del PIN en confirmar una operació, segons la resposta del backend, o null si no és del PIN. `kind` diu què
// ha de fer el diàleg i `message` és el text que ha de mostrar:
// - 'incorrect': PIN incorrecte, amb els intents que queden (al camp)
// - 'locked': massa intents; diu quan es pot tornar a provar (alerta, el diàleg no es tanca)
// - 'missing': l'usuari no té PIN configurat
// - 'check-failed': el backend no ha pogut comprovar el PIN
export function classifyPinError(status, detail) {
  if (status === PIN_LOCKED_STATUS) return { kind: 'locked', message: detail }
  if (status === 403 && startsWith(detail, PIN_INCORRECT_ERROR)) return { kind: 'incorrect', message: detail }
  if (status === 403 && detail === PIN_NOT_CONFIGURED_ERROR) return { kind: 'missing', message: detail }
  if (status === 500 && PIN_SERVER_ERRORS.includes(detail)) return { kind: 'check-failed', message: PIN_CHECK_FAILED_ERROR }
  return null
}

// El PIN actual és incorrecte en canviar-lo al perfil (POST /profile/pin), amb o sense els intents que queden
export function isCurrentPinError(status, detail) {
  return status === 403 && startsWith(detail, PIN_CURRENT_ERROR)
}

const PIN_PATTERN =new RegExp(`^\\d{${PIN_LENGTH}}$`)

export function isValidPin(value) {
  return PIN_PATTERN.test(value ?? '')
}

// Errors de cada camp del formulari. Només es comprova el PIN actual quan es canvia un PIN existent
export function validatePinForm({ currentPin, newPin, repeatPin }, { changing }) {
  const errors = {}
  if (changing && !isValidPin(currentPin)) errors.currentPin = PIN_FORMAT_ERROR
  if (!isValidPin(newPin)) errors.newPin = PIN_FORMAT_ERROR
  else if (newPin !== repeatPin) errors.repeatPin = PIN_MISMATCH_ERROR
  return errors
}
