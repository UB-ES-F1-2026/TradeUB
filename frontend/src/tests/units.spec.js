import { describe, it, expect } from 'vitest'
import {
  formatUnits,
  parseScaled,
  scaledUnitsFrom,
  unitsInputText,
  unitsLabel,
  unitsToText,
} from '../utils/units'

describe('utils/units', () => {
  it('parseScaled escala un text amb coma o punt i rebutja els decimals de més', () => {
    expect(parseScaled('0,0125', 8)).toBe(1_250_000n)
    expect(parseScaled('50.5', 2)).toBe(5050n)
    expect(parseScaled('1,234', 2)).toBeNull()
    expect(parseScaled('1e-8', 8)).toBeNull()
  })

  it('scaledUnitsFrom llegeix les unitats del backend com a text o com a número', () => {
    expect(scaledUnitsFrom('3.00000000')).toBe(300_000_000n)
    expect(scaledUnitsFrom('0.0125')).toBe(1_250_000n)
    expect(scaledUnitsFrom(0.0125)).toBe(1_250_000n)
    // Un float JSON pot escriure 0,00000001 com a 1e-8
    expect(scaledUnitsFrom(1e-8)).toBe(1n)
    expect(scaledUnitsFrom(undefined)).toBe(0n)
    expect(scaledUnitsFrom(7n)).toBe(7n)
  })

  it("unitsToText torna el text per a l'API, amb punt i sense zeros de més", () => {
    expect(unitsToText(1_250_000n)).toBe('0.0125')
    expect(unitsToText(300_000_000n)).toBe('3')
    expect(unitsToText(1n)).toBe('0.00000001')
    expect(unitsToText(1_234_567_890_000n)).toBe('12345.6789')
  })

  it('unitsInputText les escriu al camp amb coma', () => {
    expect(unitsInputText(1_250_000n)).toBe('0,0125')
  })

  it('formatUnits les mostra sense zeros de més i amb coma (#218)', () => {
    expect(formatUnits('0.01250000')).toBe('0,0125')
    expect(formatUnits('3.00000000')).toBe('3')
    expect(formatUnits(3)).toBe('3')
    expect(formatUnits(1_250_000n)).toBe('0,0125')
    expect(formatUnits('0.00000001')).toBe('0,00000001')
    expect(formatUnits('1200')).toBe('1.200')
  })

  it('unitsLabel diu "unitat" o "unitats"', () => {
    expect(unitsLabel('1')).toBe('1 unitat')
    expect(unitsLabel(300_000_000n)).toBe('3 unitats')
    expect(unitsLabel('0.5')).toBe('0,5 unitats')
  })
})
