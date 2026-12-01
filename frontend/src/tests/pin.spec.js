import { describe, it, expect } from 'vitest'
import {
  classifyPinError,
  isCurrentPinError,
  isValidPin,
  validatePinForm,
  PIN_CHECK_FAILED_ERROR,
  PIN_FORMAT_ERROR,
  PIN_INCORRECT_ERROR,
  PIN_MISMATCH_ERROR,
  PIN_NOT_CONFIGURED_ERROR,
} from '../utils/pin'

describe('isValidPin', () => {
  it('accepta exactament 4 dígits', () => {
    expect(isValidPin('0123')).toBe(true)
  })

  it.each(['', '123', '12345', '12a4', ' 1234', '12 34', null, undefined])('rebutja %p', (value) => {
    expect(isValidPin(value)).toBe(false)
  })
})

describe('validatePinForm', () => {
  it('sense errors quan el PIN nou és vàlid i es repeteix igual', () => {
    expect(validatePinForm({ newPin: '1234', repeatPin: '1234' }, { changing: false })).toEqual({})
  })

  it('demana 4 dígits al PIN nou', () => {
    expect(validatePinForm({ newPin: '12', repeatPin: '12' }, { changing: false })).toEqual({ newPin: PIN_FORMAT_ERROR })
  })

  it('avisa si els dos PIN no coincideixen', () => {
    expect(validatePinForm({ newPin: '1234', repeatPin: '4321' }, { changing: false })).toEqual({
      repeatPin: PIN_MISMATCH_ERROR,
    })
  })

  it('en canviar-lo, també demana el PIN actual amb 4 dígits', () => {
    expect(validatePinForm({ currentPin: '', newPin: '1234', repeatPin: '1234' }, { changing: true })).toEqual({
      currentPin: PIN_FORMAT_ERROR,
    })
  })

  it('en crear-lo, no comprova el PIN actual', () => {
    expect(validatePinForm({ currentPin: '', newPin: '1234', repeatPin: '1234' }, { changing: false })).toEqual({})
  })
})

const LOCKED = "Has superat el nombre d'intents. Torna-ho a provar d'aquí a 15 minuts."

describe('classifyPinError', () => {
  it('reconeix el PIN incorrecte amb els intents que queden i el mostra sencer (US1.6)', () => {
    for (const detail of [
      `${PIN_INCORRECT_ERROR} Et queden 2 intents.`,
      `${PIN_INCORRECT_ERROR} Et queda 1 intent.`,
      PIN_INCORRECT_ERROR,
    ]) {
      expect(classifyPinError(403, detail)).toEqual({ kind: 'incorrect', message: detail })
    }
  })

  it('reconeix el PIN bloquejat pel 429 i en mostra el missatge', () => {
    expect(classifyPinError(429, LOCKED)).toEqual({ kind: 'locked', message: LOCKED })
  })

  it('tradueix la resta dels errors de require_pin', () => {
    expect(classifyPinError(403, PIN_NOT_CONFIGURED_ERROR)).toEqual({ kind: 'missing', message: PIN_NOT_CONFIGURED_ERROR })
    expect(classifyPinError(500, "No s'ha pogut comprovar el PIN")).toEqual({ kind: 'check-failed', message: PIN_CHECK_FAILED_ERROR })
    expect(classifyPinError(500, "No s'ha pogut recuperar el PIN")).toEqual({ kind: 'check-failed', message: PIN_CHECK_FAILED_ERROR })
  })

  it("no tracta com a error del PIN els altres errors de l'operació", () => {
    expect(classifyPinError(403, 'Cal verificar la identitat')).toBeNull()
    expect(classifyPinError(500, "No s'ha pogut processar la retirada. El teu saldo no ha canviat.")).toBeNull()
    expect(classifyPinError(422, `${PIN_INCORRECT_ERROR} Et queden 2 intents.`)).toBeNull()
  })
})

describe('isCurrentPinError', () => {
  it('reconeix el PIN actual incorrecte, amb o sense els intents', () => {
    expect(isCurrentPinError(403, 'El PIN actual és incorrecte.')).toBe(true)
    expect(isCurrentPinError(403, 'El PIN actual és incorrecte. Et queda 1 intent.')).toBe(true)
    expect(isCurrentPinError(403, 'Cal verificar la identitat')).toBe(false)
    expect(isCurrentPinError(500, 'El PIN actual és incorrecte.')).toBe(false)
  })
})
