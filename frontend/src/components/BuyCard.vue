<script setup>
import { computed, onMounted, ref, useId } from 'vue'
import { useAccountStore } from '../stores/account'
import { ApiError } from '../services/api'
import MarketClosedNotice from './MarketClosedNotice.vue'
import OrderPinDialog from './OrderPinDialog.vue'
import UnitPrice from './UnitPrice.vue'
import { UiAlert, UiBadge, UiButton, UiCard, UiInput, UiRadioGroup } from './ui'
import { assetTypeLabel } from '../utils/assets'
import { formatCurrency } from '../utils/currency'
import {
  AMOUNT_FORMAT_ERROR,
  BUY_FAILED_ERROR,
  BUY_INSUFFICIENT_BALANCE_ERROR,
  MIN_AMOUNT_ERROR,
  ORDER_MODE,
  ORDER_MODE_OPTIONS,
  UNITS_FORMAT_ERROR,
  amountError,
  amountText,
  buyQuote,
  buyQuoteForAmount,
  parseAmountCents,
  parseUnits,
  unitsError,
} from '../utils/buy'
import { formatUnits, unitsLabel, unitsToText } from '../utils/units'
import { insufficientBalanceError } from '../utils/withdrawal'

// Targeta "Comprar" (US6.1): s'obre des de la fitxa de l'actiu. L'usuari tria quant compra, veu el cost, la comissió, el
// total i el saldo que li quedarà, i confirma amb el PIN. Es pot comprar per import en euros o per unitats, amb fins a 8
// decimals (US14.1); s'obre en Import. El càlcul d'aquí és només la revisió: el cobrament el fa el backend amb el seu
// preu en confirmar (US5.6). Si la compra va bé, la targeta es tanca quan l'usuari tanca el resultat
const props = defineProps({
  // Fila de la cerca amb el preu en directe (US5.6): id, name, ticker, type, price, price_at, daily_change_pct i
  // market_open. La fitxa la torna a passar a cada actualització, i la revisió es recalcula amb el preu nou
  asset: { type: Object, required: true },
})
const emit = defineEmits(['close'])

const account = useAccountStore()
const modeName = `buy-mode-${useId()}`

const format = (amount) => formatCurrency(amount, account.currency)

// El saldo pot no estar carregat si l'usuari no ha passat per Compte d'efectiu
onMounted(() => {
  if (!account.hasBalance) account.fetchBalance()
})

// Avís a dalt de la targeta: error de base de dades, actiu inexistent o usuari sense permís
const serverError = ref('')

// --- Import o unitats i revisió del cost ---------------------------------------------------------------------
// Cada mode té el seu camp: en canviar de mode no es perd el que s'havia escrit a l'altre
const mode = ref(ORDER_MODE.amount)
const byAmount = computed(() => mode.value === ORDER_MODE.amount)
const amountInput = ref('')
const unitsInput = ref('')
const submitted = ref(false)
const fieldServerError = ref('')

const amountCents = computed(() => parseAmountCents(amountInput.value))
const units = computed(() => parseUnits(unitsInput.value))

// Sense preu (no hauria de passar) no hi ha revisió
const hasPrice = computed(() => Number.isFinite(Number.parseFloat(props.asset.price)))

// Es compara amb el saldo disponible, sense el reservat per les compres pendents (US6.6). Amb el saldo desconegut no
// es bloqueja: ho comprova el backend
const balance = computed(() => (account.hasBalance ? account.available : null))

// Amb un import vàlid (d'1 € com a mínim) o unes unitats vàlides es mostra la revisió
const quote = computed(() => {
  if (!hasPrice.value) return null
  if (byAmount.value) {
    if (amountError(amountInput.value)) return null
    const result = buyQuoteForAmount(amountCents.value, props.asset.price, balance.value)
    return result.units > 0n ? result : null
  }
  return units.value === null ? null : buyQuote(units.value, props.asset.price, balance.value)
})

// Els errors del camp surten en prémer "Continua". En Unitats, el mínim d'1 € depèn del preu: es mira a la revisió
const fieldError = computed(() => {
  if (fieldServerError.value) return fieldServerError.value
  if (!submitted.value) return ''
  if (byAmount.value) return amountError(amountInput.value) || (quote.value?.belowMinimum ? MIN_AMOUNT_ERROR : '')
  return unitsError(unitsInput.value) || (quote.value?.belowMinimum ? MIN_AMOUNT_ERROR : '')
})

// En Import, la pista diu quantes unitats en resulten amb el preu en directe
const amountHint = computed(() =>
  quote.value ? `Mínim 1 €. Rebràs ≈ ${formatUnits(quote.value.units)} ${props.asset.ticker}.` : 'Mínim 1 €.'
)

const insufficientMessage = computed(() => {
  if (!quote.value || quote.value.enough) return ''
  return insufficientBalanceError(quote.value.missing, account.currency)
})

// Canviar l'import, les unitats o el mode és una operació nova: necessita una clau d'idempotència nova
function clearMessages() {
  fieldServerError.value = ''
  serverError.value = ''
  idempotencyKey.value = null
}

function changeMode(value) {
  mode.value = value
  submitted.value = false
  clearMessages()
}

// --- PIN -----------------------------------------------------------------------------------------------------
// "Continua" obre el diàleg del PIN (OrderPinDialog, issue 130) amb el resum de la compra, com a la retirada. Els errors
// del PIN els resol el diàleg; la resta els rep showBuyError. Si la compra va bé, el diàleg en mostra el resultat (US6.3)
const pinOpen = ref(false)

// Clau d'idempotència de la compra (US6.6). Es genera en prémer "Continua" i es reutilitza si l'usuari torna a
// confirmar la mateixa compra després d'un error: si la primera petició s'havia fet, el backend retorna la mateixa
// ordre en lloc de comprar dues vegades
const idempotencyKey = ref(null)

// Amb el mercat tancat, l'ordre queda pendent i el diàleg del PIN ho avisa
const marketClosed = computed(() => props.asset.market_open === false)

// Unitats de l'ordre per al resultat: en Import, l'estimació (el resultat mostra les que retorna el backend)
const orderUnits = computed(() => (quote.value ? unitsToText(quote.value.units) : null))

function continueToPin() {
  submitted.value = true
  fieldServerError.value = ''
  serverError.value = ''
  if (fieldError.value || insufficientMessage.value || !quote.value) return
  idempotencyKey.value ??= crypto.randomUUID()
  pinOpen.value = true
}

// Cancel·lar no executa res i el formulari conserva el que s'havia escrit
function cancelPin() {
  pinOpen.value = false
}

// El diàleg la crida amb el PIN escrit. L'import o les unitats van com a text, perquè el backend els llegeixi exactes
function buy(pin) {
  const size = byAmount.value ? { amount: amountText(amountCents.value) } : { units: unitsToText(units.value) }
  return account.buy(props.asset.id, size, pin, idempotencyKey.value)
}

// El saldo nou (o el reservat, si l'ordre ha quedat pendent) i la posició ja són al store. La targeta es tanca quan
// l'usuari tanca el resultat
function onBought() {
  pinOpen.value = false
  idempotencyKey.value = null
  emit('close')
}

// Els errors que no són del PIN tanquen el diàleg i es mostren a la targeta. Els 422 del backend ja porten el text
// per a l'usuari (import mínim, decimals); si no, el genèric del mode
function showBuyError(e) {
  pinOpen.value = false
  const message = e instanceof ApiError ? e.message : ''
  if (message === BUY_INSUFFICIENT_BALANCE_ERROR) {
    // El saldo ha canviat des d'una altra pestanya: es torna a llegir perquè la revisió mostri el que falta
    serverError.value = message
    account.fetchBalance()
  } else if (e instanceof ApiError && e.status === 422) {
    const fallback = byAmount.value ? AMOUNT_FORMAT_ERROR : UNITS_FORMAT_ERROR
    fieldServerError.value = message && message !== 'Error del servidor' ? message : fallback
  } else if (e instanceof ApiError && [403, 404].includes(e.status)) {
    serverError.value = message
  } else {
    serverError.value = BUY_FAILED_ERROR
  }
}
</script>

<template>
  <UiCard
    class="buy"
    data-test="buy-card"
  >
    <div class="buy__header">
      <div class="buy__asset">
        <p class="eyebrow">
          Comprar
        </p>
        <p class="buy__name">
          {{ asset.name }}
        </p>
        <p class="buy__muted buy__ticker">
          <span class="tabular">{{ asset.ticker }}</span> ·
          <UiBadge>{{ assetTypeLabel(asset.type) }}</UiBadge>
        </p>
      </div>
      <UnitPrice :asset="asset" />
    </div>

    <UiAlert
      v-if="serverError"
      variant="error"
      data-test="buy-error"
    >
      {{ serverError }}
    </UiAlert>

    <form
      class="buy__form"
      novalidate
      data-test="buy-units-form"
      @submit.prevent="continueToPin"
    >
      <UiRadioGroup
        :model-value="mode"
        variant="segmented"
        :name="modeName"
        label="Comprar per"
        :options="ORDER_MODE_OPTIONS"
        data-test="buy-mode"
        @update:model-value="changeMode"
      />

      <UiInput
        v-if="byAmount"
        v-model="amountInput"
        label="Import a invertir"
        inputmode="decimal"
        placeholder="0,00"
        :hint="amountHint"
        :error="fieldError"
        data-test="buy-amount"
        @update:model-value="clearMessages"
      >
        <template #trailing>
          €
        </template>
      </UiInput>
      <UiInput
        v-else
        v-model="unitsInput"
        label="Unitats"
        inputmode="decimal"
        placeholder="0"
        hint="Fins a 8 decimals."
        :error="fieldError"
        data-test="buy-units"
        @update:model-value="clearMessages"
      />

      <dl
        v-if="quote && !fieldError"
        class="buy__summary"
        aria-live="polite"
        data-test="buy-summary"
      >
        <div
          v-if="byAmount"
          class="buy__row"
        >
          <dt>Unitats resultants</dt>
          <dd
            class="tabular"
            data-test="buy-result-units"
          >
            {{ formatUnits(quote.units) }} {{ asset.ticker }}
          </dd>
        </div>
        <div class="buy__row">
          <dt>{{ byAmount ? 'Import' : `Import (${unitsLabel(quote.units)})` }}</dt>
          <dd
            class="tabular"
            data-test="buy-cost"
          >
            {{ format(quote.cost) }}
          </dd>
        </div>
        <div class="buy__row">
          <dt>Comissió</dt>
          <dd
            class="tabular"
            data-test="buy-commission"
          >
            {{ format(quote.commission) }}
          </dd>
        </div>
        <div class="buy__row buy__row--total">
          <dt>Total</dt>
          <dd
            class="tabular"
            data-test="buy-total"
          >
            {{ format(quote.total) }}
          </dd>
        </div>
        <!-- Sense saldo suficient no hi ha saldo restant: ho explica l'avís de sota -->
        <div
          v-if="quote.remaining !== null && quote.enough"
          class="buy__row"
        >
          <dt>Saldo disponible restant</dt>
          <dd
            class="tabular"
            data-test="buy-remaining"
          >
            {{ format(quote.remaining) }}
          </dd>
        </div>
      </dl>

      <UiAlert
        v-if="insufficientMessage"
        variant="warning"
        data-test="buy-insufficient"
      >
        {{ insufficientMessage }}
      </UiAlert>

      <div class="buy__actions">
        <UiButton
          type="submit"
          :disabled="Boolean(insufficientMessage)"
          data-test="buy-continue"
        >
          Continua
        </UiButton>
        <UiButton
          variant="ghost"
          data-test="buy-cancel"
          @click="emit('close')"
        >
          Cancel·la
        </UiButton>
      </div>
    </form>

    <OrderPinDialog
      :open="pinOpen"
      side="compra"
      :units="orderUnits"
      :ticker="asset.ticker"
      :confirm="buy"
      @cancel="cancelPin"
      @close="onBought"
      @error="showBuyError"
    >
      <template v-if="quote">
        {{ byAmount ? '≈ ' : '' }}{{ unitsLabel(quote.units) }} de {{ asset.ticker }} per
        <span class="tabular">{{ format(quote.total) }}</span>
      </template>
      <template
        v-if="marketClosed"
        #notice
      >
        <MarketClosedNotice />
      </template>
    </OrderPinDialog>
  </UiCard>
</template>

<style scoped>
.buy,
.buy__form {
  display: grid;
  gap: var(--tub-space-4);
}
.buy__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--tub-space-4);
}
.buy__asset {
  min-width: 0;
}
.buy__name {
  font-weight: 600;
  color: var(--tub-text);
  overflow-wrap: anywhere;
}
.buy__muted {
  color: var(--tub-text-muted);
}
.buy__ticker {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--tub-space-2);
}
.buy__summary {
  display: grid;
  gap: var(--tub-space-2);
  margin: 0;
  padding: var(--tub-space-4);
  border-radius: var(--tub-radius-md);
  background: var(--tub-surface-2);
}
.buy__row {
  display: flex;
  justify-content: space-between;
  gap: var(--tub-space-4);
  color: var(--tub-text-2);
}
.buy__row dd {
  margin: 0;
  /* Unes unitats amb 8 decimals i el ticker no es parteixen en dues línies */
  white-space: nowrap;
}
.buy__row--total {
  padding-top: var(--tub-space-2);
  border-top: 1px solid var(--tub-border);
  font-weight: 600;
  color: var(--tub-text);
}
.buy__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tub-space-3);
}
</style>
