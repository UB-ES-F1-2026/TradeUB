import { describe, it, expect, vi } from 'vitest'

// ApiError és a services/api, que carrega el client de Supabase: a la CI no hi ha .env
vi.mock('../services/supabase', () => ({ supabase: { auth: {} } }))

import { ApiError } from '../services/api'
import {
  CANCEL_ORDER_ERROR,
  cancelOrderErrorMessage,
  formatOrderPrice,
  isCancellable,
  isOrderOutdated,
  orderDetail,
  orderResult,
  orderSideLabel,
  orderStatusLabel,
  orderStatusVariant,
} from '../utils/orders'

const rowsOf = (order) => [...orderDetail(order).operation, ...orderDetail(order).amounts]

// Intl separa la xifra i el símbol (€) amb un espai no separable: es normalitza per comparar
const plain = (text) => text.replace(/\s/g, ' ')

const BUY = {
  id: '6f1c2b8e-0000-4000-8000-000000000001',
  side: 'compra',
  status: 'executada',
  asset: { id: 7, name: 'Apple Inc.', ticker: 'AAPL' },
  units: '3.00000000',
  price: '212.400000',
  amount: '637.20',
  commission: '1.00',
  total: '638.20',
  created_at: '2026-11-26T09:42:00+00:00',
  executed_at: '2026-11-26T09:42:00+00:00',
  balance_after: '9361.80',
}

const SELL = { ...BUY, side: 'venda', total: '636.20', balance_after: '9998.00' }

describe('utils/orders', () => {
  it('tradueix el tipus i l\'estat', () => {
    expect(orderSideLabel('compra')).toBe('Compra')
    expect(orderSideLabel('venda')).toBe('Venda')
    expect(orderStatusLabel('executada')).toBe('Executada')
  })

  it('mostra el preu amb dos decimals com a mínim i els que calguin fins a sis', () => {
    expect(plain(formatOrderPrice('212.400000'))).toBe('212,40 €')
    expect(plain(formatOrderPrice('0.081234'))).toBe('0,081234 €')
  })

  it('la compra mostra el rebut amb l\'import carregat, la caixa Operació i la caixa Imports', () => {
    const detail = orderDetail(BUY)

    expect(plain(detail.headline)).toBe('−638,20 €')
    expect(detail.concept).toBe('Compra de 3 AAPL')
    expect(detail.status).toBe('Executada')
    expect(detail.operation.map((r) => r.label)).toEqual(['Tipus', 'Actiu', 'Unitats', "Preu d'execució", 'Data i hora'])
    // C2: "Import (unitats × preu)"
    expect(detail.amounts.map((r) => plain(r.label))).toEqual([
      'Import (3 × 212,40 €)', 'Comissió', 'Total carregat', 'Saldo resultant',
    ])
    const rows = rowsOf(BUY)
    const value = (key) => plain(rows.find((r) => r.key === key).value)
    expect(value('side')).toBe('Compra')
    expect(value('asset')).toBe('Apple Inc. · AAPL')
    expect(value('units')).toBe('3')
    expect(value('total')).toBe('638,20 €')
    expect(value('balance')).toBe('9.361,80 €')
    expect(value('date')).toMatch(/^26\/11\/2026 · \d{2}:42$/)
  })

  it('a la venda, l\'import entra al saldo, la comissió resta i el total és l\'import net abonat', () => {
    const detail = orderDetail(SELL)
    const total = rowsOf(SELL).find((r) => r.key === 'total')

    expect(plain(detail.headline)).toBe('+636,20 €')
    expect(detail.concept).toBe('Venda de 3 AAPL')
    expect(plain(rowsOf(SELL).find((r) => r.key === 'commission').value)).toBe('−1,00 €')
    expect(total.label).toBe('Import net abonat')
    expect(plain(total.value)).toBe('636,20 €')
  })

  it('sense saldo resultant mostra un guió', () => {
    const balance = rowsOf({ ...BUY, balance_after: null }).find((r) => r.key === 'balance')

    expect(balance.value).toBe('—')
  })

  // US6.6: ordres pendents i rebutjades
  const PENDING_BUY = {
    ...BUY,
    status: 'pendent',
    price: null,
    amount: null,
    commission: null,
    total: null,
    executed_at: null,
    balance_after: null,
    estimated_price: '212.400000',
    estimated_total: '638.20',
    rejection_reason: null,
  }

  it("tradueix els estats nous i en dona la variant de l'insígnia", () => {
    expect(orderStatusLabel('pendent')).toBe('Pendent')
    expect(orderStatusLabel('rebutjada')).toBe('Rebutjada')
    expect(orderStatusVariant('executada')).toBe('success')
    expect(orderStatusVariant('pendent')).toBe('warning')
    expect(orderStatusVariant('rebutjada')).toBe('danger')
  })

  it('una ordre pendent mostra el preu i el total estimats, sense saldo resultant', () => {
    const detail = orderDetail(PENDING_BUY)
    const rows = Object.fromEntries(rowsOf(PENDING_BUY).map((row) => [row.key, row]))

    expect(detail.status).toBe('Pendent')
    expect(detail.statusVariant).toBe('warning')
    expect(detail.trend).toBe('neutral')
    expect(plain(detail.headline)).toBe('−638,20 €')
    expect(rows.price.label).toBe('Preu estimat')
    expect(plain(rows.price.value)).toBe('212,40 €')
    expect(rows.date.label).toBe("Data de l'ordre")
    expect(rows.total.label).toBe('Total estimat')
    expect(plain(rows.total.value)).toBe('638,20 €')
    expect(rows.balance).toBeUndefined()
    expect(rows.commission).toBeUndefined()
  })

  it('una ordre rebutjada mostra el motiu', () => {
    const rejected = { ...PENDING_BUY, status: 'rebutjada', rejection_reason: "Saldo insuficient en el moment de l'execució." }
    const rows = Object.fromEntries(rowsOf(rejected).map((row) => [row.key, row]))

    expect(orderDetail(rejected).statusVariant).toBe('danger')
    expect(rows.reason.label).toBe('Motiu')
    expect(rows.reason.value).toBe("Saldo insuficient en el moment de l'execució.")
  })

  it("una ordre executada a l'obertura mostra el preu real, l'hora d'execució i la data de l'ordre", () => {
    const executed = {
      ...BUY,
      price: '213.000000',
      created_at: '2026-11-27T22:30:00+00:00',
      executed_at: '2026-11-30T06:30:00+00:00',
      estimated_price: '212.400000',
      estimated_total: '638.20',
    }
    const rows = Object.fromEntries(rowsOf(executed).map((row) => [row.key, row]))

    expect(rows.price.label).toBe("Preu d'execució")
    expect(plain(rows.price.value)).toBe('213,00 €')
    expect(rows.date.value).toContain('30/11/2026')
    expect(rows.created.label).toBe("Data de l'ordre")
    expect(rows.created.value).toContain('27/11/2026')
    expect(rows.balance).toBeDefined()
  })

  it('una ordre executada sense passar per pendent no mostra la data de l\'ordre', () => {
    const rows = Object.fromEntries(rowsOf(BUY).map((row) => [row.key, row]))

    expect(rows.created).toBeUndefined()
  })
})

// US6.7: cancel·lar una ordre pendent
describe('utils/orders: cancel·lació (US6.7)', () => {
  it("tradueix l'estat cancel·lada amb punt volat i la insígnia neutra", () => {
    expect(orderStatusLabel('cancellada')).toBe('Cancel·lada')
    expect(orderStatusVariant('cancellada')).toBe('neutral')
  })

  it('només es pot cancel·lar una ordre pendent', () => {
    expect(isCancellable('pendent')).toBe(true)
    for (const status of ['executada', 'rebutjada', 'cancellada', null]) {
      expect(isCancellable(status)).toBe(false)
    }
  })

  it("mostra el missatge del backend i, si no n'hi ha, un de general", () => {
    expect(cancelOrderErrorMessage(new ApiError(409, 'Aquesta ordre ja no es pot cancel·lar.')))
      .toBe('Aquesta ordre ja no es pot cancel·lar.')
    expect(cancelOrderErrorMessage(new ApiError(404, 'Operació no trobada'))).toBe('Operació no trobada')
    expect(cancelOrderErrorMessage(new TypeError('Failed to fetch'))).toBe(CANCEL_ORDER_ERROR)
    expect(cancelOrderErrorMessage(new ApiError(401, 'Cal iniciar sessió'))).toBe(CANCEL_ORDER_ERROR)
  })

  it("un 409 vol dir que l'ordre ja no és pendent", () => {
    expect(isOrderOutdated(new ApiError(409, 'Aquesta ordre ja no es pot cancel·lar.'))).toBe(true)
    expect(isOrderOutdated(new ApiError(500, 'Error'))).toBe(false)
    expect(isOrderOutdated(new Error('x'))).toBe(false)
  })
})

// Resultat en confirmar una compra o venda (US6.3), a partir de la resposta de POST /orders/buy o /orders/sell
describe('orderResult', () => {
  const rows = (result) => Object.fromEntries(result.groups[0].rows.map((row) => [row.key, plain(`${row.label}: ${row.value}`)]))

  it('una compra executada mostra el total carregat amb signe i les dades del criteri', () => {
    const result = orderResult('compra', 3, 'AAPL', {
      status: 'executada', price: '212.870000', units: '5', cost: '638.61', commission: '1.00', total: '639.61',
    })

    expect(result.title).toBe('Compra executada')
    expect(plain(result.headline)).toBe('−639,61 €')
    expect(result.concept).toBe('Compra de 3 AAPL')
    expect([result.status, result.statusVariant]).toEqual(['Executada', 'success'])
    expect(rows(result)).toEqual({
      units: 'Unitats: 3 AAPL',
      price: "Preu d'execució: 212,87 €",
      commission: 'Comissió: 1,00 €',
      total: 'Total carregat: 639,61 €',
    })
  })

  it("una venda executada mostra l'import net abonat i la comissió en negatiu", () => {
    const result = orderResult('venda', 2, 'BTC', {
      status: 'executada', price: '90250.450000', amount: '180500.90', commission: '1.00', net: '180499.90',
    })

    expect(result.title).toBe('Venda executada')
    expect(plain(result.headline)).toBe('+180.499,90 €')
    expect(rows(result).commission).toBe('Comissió: −1,00 €')
    expect(rows(result).total).toBe('Import net abonat: 180.499,90 €')
  })

  it('una compra per import mostra les unitats que retorna el backend (order_units), no les estimades (#218)', () => {
    const result = orderResult('compra', '0.23489617', 'AAPL', {
      status: 'executada', price: '212.900000', order_units: '0.23485204', units: '1.23485204', cost: '50.00',
      commission: '0.50', total: '50.50',
    })

    expect(result.concept).toBe('Compra de 0,23485204 AAPL')
    expect(rows(result).units).toBe('Unitats: 0,23485204 AAPL')
  })

  it("una ordre pendent mostra l'import aproximat, el preu i el total estimats", () => {
    const result = orderResult('compra', 3, 'AAPL', {
      status: 'pendent', price: '212.860000', commission: '1.00', total: '639.58',
    })

    expect(result.title).toBe('Ordre pendent')
    expect(result.executed).toBe(false)
    expect(plain(result.headline)).toBe('≈ 639,58 €')
    expect(result.trend).toBe('neutral')
    expect([result.status, result.statusVariant]).toEqual(['Pendent', 'warning'])
    expect(rows(result).price).toBe('Preu estimat: 212,86 €')
    expect(rows(result).total).toBe('Total estimat: 639,58 €')
  })
})
