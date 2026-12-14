<script setup>
import { computed, onMounted, ref } from 'vue'
import { useAccountStore } from '../stores/account'
import { ApiError, apiGet, apiPost, apiPut } from '../services/api'
import { UiAlert, UiBadge, UiButton, UiCard, UiInput, UiLogo, UiSelect } from './ui'
import { formatCurrency } from '../utils/currency'
import { parseAmount } from '../utils/deposit'
import {
  CARD_ACTIVATE_ERROR,
  CARD_ASSET_REQUIRED_ERROR,
  CARD_LOAD_ERROR,
  MERCHANT_REQUIRED_ERROR,
  PAYMENT_FAILED_ERROR,
  ROUND_UP_INVEST_THRESHOLD,
  cardAssetOptions,
  investmentMessage,
  paymentAmountError,
} from '../utils/card'

// Targeta simulada amb arrodoniment (US20.1): s'activa triant l'actiu on s'inverteixen els arrodoniments (C1) i
// després es simulen pagaments (C2). El backend descompta el pagament, acumula la diferència fins a l'euro següent
// i, en arribar a 1 €, compra l'actiu (C3). No hi ha cap número de targeta: tot és simulat
const account = useAccountStore()

const status = ref('loading') // loading | error | ready
const asset = ref(null)
const roundUpPending = ref(0)
const assets = ref([])

const isActive = computed(() => asset.value !== null)
const assetOptions = computed(() => cardAssetOptions(assets.value))

function setCard(data) {
  asset.value = data.asset
  // PostgREST pot retornar els numeric com a text
  roundUpPending.value = Number(data.round_up_pending)
}

onMounted(async () => {
  try {
    const [card, catalog] = await Promise.all([apiGet('/card'), apiGet('/assets')])
    setCard(card)
    assets.value = catalog ?? []
    status.value = 'ready'
  } catch {
    status.value = 'error'
  }
})

// --- Activar (C1) ----------------------------------------------------------------------------------------
const ticker = ref('')
const activateSubmitted = ref(false)
const activating = ref(false)
const activateError = ref('')

const tickerError = computed(() => (activateSubmitted.value && !ticker.value ? CARD_ASSET_REQUIRED_ERROR : ''))

async function activate() {
  activateSubmitted.value = true
  activateError.value = ''
  if (tickerError.value) return

  activating.value = true
  try {
    setCard(await apiPut('/card', { ticker: ticker.value }))
  } catch (e) {
    activateError.value = e instanceof ApiError && e.status !== 500 ? e.message : CARD_ACTIVATE_ERROR
  } finally {
    activating.value = false
  }
}

// --- Pagament (C2, C3) -----------------------------------------------------------------------------------
const merchant = ref('')
const amount = ref('')
const paymentSubmitted = ref(false)
const paying = ref(false)
const paymentError = ref('')
const success = ref('')
const investment = ref('')
// Una clau per pagament, com a la compra: si la resposta es perd i l'usuari torna a enviar, el backend no el cobra
// dues vegades
const idempotencyKey = ref(null)

const merchantError = computed(() =>
  paymentSubmitted.value && !merchant.value.trim() ? MERCHANT_REQUIRED_ERROR : ''
)
const amountError = computed(() => (paymentSubmitted.value ? paymentAmountError(amount.value) : ''))

function clearMessages() {
  paymentError.value = ''
  success.value = ''
  investment.value = ''
}

// Si l'usuari canvia el comerç o l'import, és un altre pagament i porta una clau nova, com a la compra. No pot anar a
// clearMessages, que també es crida en pagar: tornar a enviar el mateix pagament ha de conservar la clau
function onPaymentEdited() {
  clearMessages()
  idempotencyKey.value = null
}

// Els 422 (saldo insuficient, targeta sense activar) i el 403 porten el missatge en català; la resta vol dir que
// el saldo no ha canviat
function serverMessage(e) {
  if (e instanceof ApiError && (e.status === 403 || e.status === 422)) return e.message
  return PAYMENT_FAILED_ERROR
}

async function pay() {
  paymentSubmitted.value = true
  clearMessages()
  if (merchantError.value || amountError.value) return

  idempotencyKey.value ??= crypto.randomUUID()
  paying.value = true
  try {
    const data = await apiPost(
      '/card/payments',
      { merchant: merchant.value.trim(), amount: parseAmount(amount.value) },
      { 'Idempotency-Key': idempotencyKey.value }
    )
    account.balance = Number(data.balance)
    roundUpPending.value = Number(data.round_up_pending)
    success.value = `Pagament de ${formatCurrency(Number(data.amount))} a ${data.merchant}. Arrodoniment: ${formatCurrency(Number(data.round_up))}.`
    investment.value = investmentMessage(data.investment, asset.value.ticker)
    idempotencyKey.value = null
    merchant.value = ''
    amount.value = ''
    paymentSubmitted.value = false
  } catch (e) {
    paymentError.value = serverMessage(e)
  } finally {
    paying.value = false
  }
}
</script>

<template>
  <UiCard
    class="card"
    data-test="card"
  >
    <div class="card__header">
      <p class="eyebrow">
        Targeta
      </p>
      <UiBadge variant="info">
        Targeta simulada
      </UiBadge>
    </div>
    <p class="card__intro">
      Cada pagament s'arrodoneix a l'euro següent i la diferència s'inverteix en l'actiu que triïs quan arriba a
      {{ formatCurrency(ROUND_UP_INVEST_THRESHOLD) }}.
    </p>

    <!-- Dibuix de la targeta, sense número real: és simulada -->
    <div
      class="card__visual tub-on-dark"
      :class="{ 'card__visual--inactive': !isActive }"
      aria-hidden="true"
      data-test="card-visual"
    >
      <div class="card__visual-top">
        <!-- Decoratiu: la mateixa informació surt al resum de sota -->
        <UiLogo
          size="sm"
          tabindex="-1"
        />
        <svg
          class="card__visual-contactless"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path d="M8 7a7 7 0 0 1 0 10M12 4a11 11 0 0 1 0 16M16 1.5a14 14 0 0 1 0 21" />
        </svg>
      </div>
      <span class="card__visual-chip" />
      <p class="card__visual-number tabular">
        •••• •••• •••• ••••
      </p>
      <div class="card__visual-bottom">
        <span>{{ isActive ? `Arrodoniments · ${asset.ticker}` : 'Sense activar' }}</span>
        <span class="card__visual-brand">Simulada</span>
      </div>
    </div>

    <p
      v-if="status === 'loading'"
      class="card__muted"
    >
      Carregant la targeta…
    </p>

    <UiAlert
      v-else-if="status === 'error'"
      variant="error"
    >
      {{ CARD_LOAD_ERROR }}
    </UiAlert>

    <form
      v-else-if="!isActive"
      class="card__form"
      novalidate
      data-test="card-activate"
      @submit.prevent="activate"
    >
      <UiSelect
        v-model="ticker"
        label="Actiu on s'inverteixen els arrodoniments"
        :options="assetOptions"
        :error="tickerError"
        data-test="card-asset"
      />
      <UiAlert
        v-if="activateError"
        variant="error"
      >
        {{ activateError }}
      </UiAlert>
      <UiButton
        type="submit"
        :loading="activating"
      >
        {{ activating ? 'Activant…' : 'Activar targeta' }}
      </UiButton>
    </form>

    <template v-else>
      <dl class="card__summary">
        <div>
          <dt>Actiu dels arrodoniments</dt>
          <dd data-test="card-asset-name">
            {{ asset.name }} ({{ asset.ticker }})
          </dd>
        </div>
        <div>
          <dt>Arrodoniment acumulat</dt>
          <dd
            class="tabular"
            data-test="card-round-up"
          >
            {{ formatCurrency(roundUpPending) }}
          </dd>
        </div>
      </dl>

      <form
        class="card__form"
        novalidate
        data-test="card-payment"
        @submit.prevent="pay"
      >
        <UiInput
          v-model="merchant"
          label="Comerç"
          placeholder="Cafeteria de la facultat"
          :error="merchantError"
          data-test="card-merchant"
          @update:model-value="onPaymentEdited"
        />
        <UiInput
          v-model="amount"
          label="Import"
          inputmode="decimal"
          placeholder="0,00"
          :error="amountError"
          data-test="card-amount"
          @update:model-value="onPaymentEdited"
        >
          <template #trailing>
            €
          </template>
        </UiInput>

        <UiAlert
          v-if="paymentError"
          variant="error"
        >
          {{ paymentError }}
        </UiAlert>
        <UiAlert
          v-if="success"
          variant="success"
        >
          {{ success }}
        </UiAlert>
        <UiAlert
          v-if="investment"
          variant="info"
          data-test="card-investment"
        >
          {{ investment }}
        </UiAlert>

        <UiButton
          type="submit"
          :loading="paying"
        >
          {{ paying ? 'Pagant…' : 'Pagar amb la targeta' }}
        </UiButton>
      </form>
    </template>
  </UiCard>
</template>

<style scoped>
.card,
.card__form {
  display: grid;
  gap: var(--tub-space-4);
}
.card__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--tub-space-3);
}
.card__header .eyebrow {
  margin: 0;
}
.card__intro,
.card__muted {
  margin: 0;
  color: var(--tub-text-muted);
  font-size: var(--tub-text-sm);
}
.card__summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--tub-space-4);
  margin: 0;
}
.card__summary dt {
  font-size: var(--tub-text-sm);
  color: var(--tub-text-muted);
}
.card__summary dd {
  margin: 0;
  font-weight: 600;
}
/* Proporció d'una targeta real (ISO/IEC 7810 ID-1) */
.card__visual {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  width: 100%;
  max-width: 340px;
  aspect-ratio: 1.586;
  padding: var(--tub-space-5);
  border-radius: var(--tub-radius-lg);
  background: var(--tub-gradient-brand);
  box-shadow: var(--tub-shadow-card);
}
.card__visual--inactive {
  opacity: 0.6;
}
.card__visual-top,
.card__visual-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--tub-space-3);
}
/* Una mica més petit que UiLogo sm, com al logotip d'una targeta */
.card__visual :deep(.ui-logo) {
  --h: 22px;
}
.card__visual-contactless {
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
}
.card__visual-chip {
  width: 42px;
  height: 32px;
  border-radius: var(--tub-radius-sm);
  background: linear-gradient(135deg, var(--tub-text-on-dark-muted), var(--tub-text-on-dark-faint));
}
.card__visual-number {
  margin: 0;
  font-size: var(--tub-text-lg);
  letter-spacing: var(--tub-tracking-wide);
}
.card__visual-bottom {
  font-size: var(--tub-text-xs);
  color: var(--tub-text-on-dark-muted);
  text-transform: uppercase;
  letter-spacing: var(--tub-tracking-wide);
}
.card__visual-brand {
  font-weight: 700;
  font-style: italic;
  color: var(--tub-text-on-dark);
}

@media (max-width: 900px) {
  .card__summary {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
