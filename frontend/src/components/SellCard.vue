<script setup>
import { computed, ref, useId } from 'vue'
import { useAccountStore } from '../stores/account'
import { ApiError } from '../services/api'
import MarketClosedNotice from './MarketClosedNotice.vue'
import OrderPinDialog from './OrderPinDialog.vue'
import UnitPrice from './UnitPrice.vue'
import { UiAlert, UiBadge, UiButton, UiCard, UiInput, UiRadioGroup } from './ui'
import { assetTypeLabel } from '../utils/assets'
import {
  AMOUNT_FORMAT_ERROR,
  ORDER_MODE,
  ORDER_MODE_OPTIONS,
  UNITS_FORMAT_ERROR,
  amountText,
  parseAmountCents,
  parseUnits,
} from '../utils/buy'
import { formatCurrency } from '../utils/currency'
import {
  SELL_FAILED_ERROR,
  SELL_INSUFFICIENT_UNITS_ERROR,
  sellAmountError,
  sellQuote,
  sellQuoteError,
  sellQuoteForAmount,
  sellUnitsError,
} from '../utils/sell'
import { formatUnits, scaledUnitsFrom, unitsInputText, unitsLabel, unitsToText } from '../utils/units'

// Targeta "Vendre" (US6.2): s'obre des de la fitxa de l'actiu quan l'usuari en té unitats. Tria quant ven (com a màxim,
// les unitats lliures), veu l'import, la comissió i l'import net que rebrà, i confirma amb el PIN. Es pot vendre per
// unitats, amb fins a 8 decimals, o per import en euros (US14.1); s'obre en Unitats, i "Ven-ho tot" hi posa totes les
// lliures. El càlcul d'aquí és només la revisió: l'import el decideix el backend amb el seu preu en confirmar (US5.6).
// Si la venda va bé, la targeta es tanca quan l'usuari tanca el resultat
const props = defineProps({
  // Fila de la cerca amb el preu en directe (US5.6): id, name, ticker, type, price, price_at, daily_change_pct i
  // market_open. La fitxa la torna a passar a cada actualització, i la revisió es recalcula amb el preu nou
  asset: { type: Object, required: true },
})
const emit = defineEmits(['close'])

const account = useAccountStore()
const modeName = `sell-mode-${useId()}`

const format = (amount) => formatCurrency(amount, account.currency)

// Unitats de la posició i, d'aquestes, les lliures (US6.6): les que no estan compromeses en vendes pendents. Només
// es poden vendre les lliures. En enter escalat (units.js), per comparar-les sense floats
const held = computed(() => scaledUnitsFrom(account.unitsHeld(props.asset.id)))
const free = computed(() => scaledUnitsFrom(account.unitsAvailable(props.asset.id)))

const unitsHint = computed(() => {
  const freeText = `Tens ${formatUnits(free.value)} ${props.asset.ticker} lliures`
  const pending = held.value - free.value
  if (pending <= 0n) return `${freeText}. Fins a 8 decimals.`
  return `${freeText}, ${formatUnits(pending)} en ordres pendents. Fins a 8 decimals.`
})

// Avís a dalt de la targeta: error de base de dades, actiu inexistent o usuari sense permís
const serverError = ref('')

// --- Unitats o import i import net ---------------------------------------------------------------------------
// Cada mode té el seu camp: en canviar de mode no es perd el que s'havia escrit a l'altre
const mode = ref(ORDER_MODE.units)
const byAmount = computed(() => mode.value === ORDER_MODE.amount)
const unitsInput = ref('')
const amountInput = ref('')
const submitted = ref(false)
const fieldServerError = ref('')

const units = computed(() => parseUnits(unitsInput.value))
const amountCents = computed(() => parseAmountCents(amountInput.value))

// Sense preu (no hauria de passar) no hi ha revisió
const hasPrice = computed(() => Number.isFinite(Number.parseFloat(props.asset.price)))

// Error del text escrit, sense mirar el preu
const inputError = computed(() =>
  byAmount.value ? sellAmountError(amountInput.value) : sellUnitsError(unitsInput.value, free.value)
)

const quote = computed(() => {
  if (!hasPrice.value) return null
  if (byAmount.value) return inputError.value ? null : sellQuoteForAmount(amountCents.value, props.asset.price)
  return units.value === null ? null : sellQuote(units.value, props.asset.price)
})

// Com a la compra sense saldo, "Continua" queda desactivat mentre es demanen més unitats de les lliures
const tooManyUnits = computed(() => quote.value !== null && quote.value.units > free.value)

// L'excés d'unitats s'avisa mentre s'escriu; la resta d'errors (format, mínim d'1 €, comissió), en prémer "Continua"
const fieldError = computed(() => {
  if (fieldServerError.value) return fieldServerError.value
  if (tooManyUnits.value) return SELL_INSUFFICIENT_UNITS_ERROR
  if (!submitted.value) return ''
  if (inputError.value) return inputError.value
  return quote.value ? sellQuoteError(quote.value, free.value) : ''
})

// En Import, la pista diu quantes unitats es vendran amb el preu en directe
const amountHint = computed(() =>
  quote.value && !tooManyUnits.value
    ? `Mínim 1 €. Vendràs ≈ ${formatUnits(quote.value.units)} ${props.asset.ticker}.`
    : 'Mínim 1 €.'
)

// Canviar les unitats, l'import o el mode és una operació nova: necessita una clau d'idempotència nova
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

// "Ven-ho tot": passa a Unitats i hi posa totes les lliures, amb coma ("0,0125"). Així no té el mínim d'1 €
function sellAll() {
  changeMode(ORDER_MODE.units)
  unitsInput.value = unitsInputText(free.value)
}

// --- PIN -----------------------------------------------------------------------------------------------------
// "Continua" obre el diàleg del PIN (OrderPinDialog, issue 130) amb el resum de la venda. Els errors del PIN els resol el
// diàleg; la resta els rep showSellError. Si la venda va bé, el diàleg en mostra el resultat (US6.3)
const pinOpen = ref(false)

// Clau d'idempotència de la venda (US6.6), com a la compra: es genera en prémer "Continua" i es reutilitza si
// l'usuari torna a confirmar la mateixa venda després d'un error
const idempotencyKey = ref(null)

// Amb el mercat tancat, l'ordre queda pendent i el diàleg del PIN ho avisa
const marketClosed = computed(() => props.asset.market_open === false)

// Unitats de l'ordre per al resultat: en Import, l'estimació (el resultat mostra les que retorna el backend)
const orderUnits = computed(() => (quote.value ? unitsToText(quote.value.units) : null))

function continueToPin() {
  submitted.value = true
  fieldServerError.value = ''
  serverError.value = ''
  if (fieldError.value || !quote.value) return
  idempotencyKey.value ??= crypto.randomUUID()
  pinOpen.value = true
}

// Cancel·lar no executa res i el formulari conserva el que s'havia escrit
function cancelPin() {
  pinOpen.value = false
}

// El diàleg la crida amb el PIN escrit. Les unitats o l'import van com a text, perquè el backend els llegeixi exactes
function sell(pin) {
  const size = byAmount.value ? { amount: amountText(amountCents.value) } : { units: unitsToText(units.value) }
  return account.sell(props.asset.id, size, pin, idempotencyKey.value)
}

// El saldo nou i la posició ja són al store. La targeta es tanca quan l'usuari tanca el resultat
function onSold() {
  pinOpen.value = false
  idempotencyKey.value = null
  emit('close')
}

// Els errors que no són del PIN tanquen el diàleg i es mostren a la targeta. Els 422 del backend ja porten el text
// per a l'usuari (import mínim, decimals); si no, el genèric del mode
function showSellError(e) {
  pinOpen.value = false
  const message = e instanceof ApiError ? e.message : ''
  if (message === SELL_INSUFFICIENT_UNITS_ERROR) {
    // La posició ha canviat des d'una altra pestanya: es torna a llegir perquè el màxim sigui el real
    fieldServerError.value = message
    account.fetchPositions().catch(() => {})
  } else if (e instanceof ApiError && e.status === 422) {
    const fallback = byAmount.value ? AMOUNT_FORMAT_ERROR : UNITS_FORMAT_ERROR
    fieldServerError.value = message && message !== 'Error del servidor' ? message : fallback
  } else if (e instanceof ApiError && [403, 404].includes(e.status)) {
    serverError.value = message
  } else {
    serverError.value = SELL_FAILED_ERROR
  }
}
</script>

<template>
  <UiCard
    class="sell"
    data-test="sell-card"
  >
    <div class="sell__header">
      <div class="sell__asset">
        <p class="eyebrow">
          Vendre
        </p>
        <p class="sell__name">
          {{ asset.name }}
        </p>
        <p class="sell__muted sell__ticker">
          <span class="tabular">{{ asset.ticker }}</span> ·
          <UiBadge>{{ assetTypeLabel(asset.type) }}</UiBadge>
        </p>
      </div>
      <UnitPrice :asset="asset" />
    </div>

    <UiAlert
      v-if="serverError"
      variant="error"
      data-test="sell-error"
    >
      {{ serverError }}
    </UiAlert>

    <form
      class="sell__form"
      novalidate
      data-test="sell-units-form"
      @submit.prevent="continueToPin"
    >
      <UiRadioGroup
        :model-value="mode"
        variant="segmented"
        :name="modeName"
        label="Vendre per"
        :options="ORDER_MODE_OPTIONS"
        data-test="sell-mode"
        @update:model-value="changeMode"
      />

      <UiInput
        v-if="byAmount"
        v-model="amountInput"
        label="Import a vendre (€)"
        inputmode="decimal"
        placeholder="0,00"
        :hint="amountHint"
        :error="fieldError"
        data-test="sell-amount-input"
        @update:model-value="clearMessages"
      >
        <!-- "Ven-ho tot" també des d'Import: passa a Unitats. Aquí el botó ocupa el lloc del símbol €, que va a l'etiqueta -->
        <template #trailing>
          <UiButton
            variant="secondary"
            size="sm"
            data-test="sell-all"
            @click="sellAll"
          >
            Ven-ho tot
          </UiButton>
        </template>
      </UiInput>
      <UiInput
        v-else
        v-model="unitsInput"
        label="Unitats"
        inputmode="decimal"
        placeholder="0"
        :hint="unitsHint"
        :error="fieldError"
        data-test="sell-units"
        @update:model-value="clearMessages"
      >
        <template #trailing>
          <UiButton
            variant="secondary"
            size="sm"
            data-test="sell-all"
            @click="sellAll"
          >
            Ven-ho tot
          </UiButton>
        </template>
      </UiInput>

      <dl
        v-if="quote && !fieldError"
        class="sell__summary"
        aria-live="polite"
        data-test="sell-summary"
      >
        <div
          v-if="byAmount"
          class="sell__row"
        >
          <dt>Unitats a vendre</dt>
          <dd
            class="tabular"
            data-test="sell-result-units"
          >
            {{ formatUnits(quote.units) }} {{ asset.ticker }}
          </dd>
        </div>
        <div class="sell__row">
          <dt>{{ byAmount ? 'Import' : `Import (${formatUnits(quote.units)} ${asset.ticker})` }}</dt>
          <dd
            class="tabular"
            data-test="sell-amount"
          >
            {{ format(quote.amount) }}
          </dd>
        </div>
        <div class="sell__row">
          <dt>Comissió</dt>
          <!-- Es descompta de l'import: es mostra amb el signe menys tipogràfic -->
          <dd
            class="tabular"
            data-test="sell-commission"
          >
            −{{ format(quote.commission) }}
          </dd>
        </div>
        <div class="sell__row sell__row--total">
          <dt>Import net</dt>
          <dd
            class="tabular"
            data-test="sell-net"
          >
            {{ format(quote.net) }}
          </dd>
        </div>
      </dl>

      <div class="sell__actions">
        <UiButton
          type="submit"
          :disabled="tooManyUnits"
          data-test="sell-continue"
        >
          Continua
        </UiButton>
        <UiButton
          variant="ghost"
          data-test="sell-cancel"
          @click="emit('close')"
        >
          Cancel·la
        </UiButton>
      </div>
    </form>

    <OrderPinDialog
      :open="pinOpen"
      side="venda"
      :units="orderUnits"
      :ticker="asset.ticker"
      :confirm="sell"
      @cancel="cancelPin"
      @close="onSold"
      @error="showSellError"
    >
      <template v-if="quote">
        {{ byAmount ? '≈ ' : '' }}{{ unitsLabel(quote.units) }} de {{ asset.ticker }}. Rebràs
        <span class="tabular">{{ format(quote.net) }}</span>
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
.sell,
.sell__form {
  display: grid;
  gap: var(--tub-space-4);
}
.sell__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--tub-space-4);
}
.sell__asset {
  min-width: 0;
}
.sell__name {
  font-weight: 600;
  color: var(--tub-text);
  overflow-wrap: anywhere;
}
.sell__muted {
  color: var(--tub-text-muted);
}
.sell__ticker {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--tub-space-2);
}
.sell__summary {
  display: grid;
  gap: var(--tub-space-2);
  margin: 0;
  padding: var(--tub-space-4);
  border-radius: var(--tub-radius-md);
  background: var(--tub-surface-2);
}
.sell__row {
  display: flex;
  justify-content: space-between;
  gap: var(--tub-space-4);
  color: var(--tub-text-2);
}
.sell__row dd {
  margin: 0;
  /* Unes unitats amb 8 decimals i el ticker no es parteixen en dues línies */
  white-space: nowrap;
}
.sell__row--total {
  padding-top: var(--tub-space-2);
  border-top: 1px solid var(--tub-border);
  font-weight: 600;
  color: var(--tub-text);
}
.sell__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tub-space-3);
}
</style>
