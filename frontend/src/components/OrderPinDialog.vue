<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import OrderDetail from './OrderDetail.vue'
import OrderReceipt from './OrderReceipt.vue'
import PinDialog from './PinDialog.vue'
import { UiButton } from './ui'
import { PENDING_ORDER_NOTE, orderResult } from '../utils/orders'

// Diàleg del PIN de la compra i la venda amb el resultat (US6.3). Tot passa dins del mateix diàleg, mai dos alhora:
// 1. PIN: el de sempre (PinDialog), amb el resum de l'operació i l'avís de mercat tancat del pare.
// 2. Resultat: "Compra executada", "Venda executada" o "Ordre pendent", en forma de rebut.
// 3. Detall: "Veure detall" el substitueix pel detall de l'operació (US6.5).
// Si l'operació falla no hi ha resultat: l'error el rep el pare amb `error`, com fins ara
const props = defineProps({
  open: { type: Boolean, default: false },
  side: { type: String, required: true, validator: (side) => ['compra', 'venda'].includes(side) },
  // Unitats ("0.0125") i ticker de l'ordre que es confirma. En una ordre per import són l'estimació: el resultat mostra
  // les que retorna el backend
  units: { type: String, default: null },
  ticker: { type: String, required: true },
  // async (pin) => resposta de POST /orders/buy o /orders/sell
  confirm: { type: Function, required: true },
})
// cancel: s'ha tancat sense operar, i la targeta es queda oberta. close: l'operació s'ha fet i l'usuari tanca el
// resultat, així que la targeta també es tanca
const emit = defineEmits(['cancel', 'close', 'error'])

const result = ref(null)
const showDetail = ref(false)
const actions = ref(null)

const receipt = computed(() => result.value && orderResult(props.side, props.units, props.ticker, result.value))

const title = computed(() => {
  if (!receipt.value) return `Confirma la ${props.side}`
  return showDetail.value ? "Detall de l'operació" : receipt.value.title
})

// Cada cop que s'obre comença pel PIN
watch(() => props.open, (open) => {
  if (!open) return
  result.value = null
  showDetail.value = false
})

// En canviar el contingut, el focus va al botó principal: l'element que el tenia ja no hi és
async function focusMainAction() {
  await nextTick()
  actions.value?.querySelector('[data-test="order-result-close"]')?.focus()
}

function onDone(response) {
  result.value = response
  focusMainAction()
}

function openDetail() {
  showDetail.value = true
  focusMainAction()
}

// Esc: abans d'operar cancel·la; amb el resultat, és com "Tanca"
function onCancel() {
  emit(result.value ? 'close' : 'cancel')
}
</script>

<template>
  <PinDialog
    :open="open"
    :title="title"
    :confirm="confirm"
    :done="Boolean(receipt)"
    @cancel="onCancel"
    @done="onDone"
    @error="emit('error', $event)"
  >
    <slot />
    <template #notice>
      <slot name="notice" />
    </template>

    <template #result>
      <div
        class="order-result"
        data-test="order-result"
      >
        <OrderDetail
          v-if="showDetail"
          :order-id="result.order_id"
        />
        <OrderReceipt
          v-else
          :receipt="receipt"
        >
          <template #icon>
            <span
              class="order-result__icon"
              :class="receipt.executed ? 'order-result__icon--done' : 'order-result__icon--pending'"
              aria-hidden="true"
            >
              <svg
                v-if="receipt.executed"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
              <!-- La lluna del mercat tancat (MarketClosed) -->
              <svg
                v-else
                viewBox="0 0 16 16"
              >
                <path
                  d="M10.5 1.5a6.5 6.5 0 1 0 4 11.6A5.5 5.5 0 0 1 10.5 1.5Z"
                  fill="currentColor"
                />
              </svg>
            </span>
          </template>
          <template
            v-if="!receipt.executed"
            #note
          >
            <p
              class="order-result__note"
              data-test="order-result-note"
            >
              {{ PENDING_ORDER_NOTE }}
            </p>
          </template>
        </OrderReceipt>

        <div
          ref="actions"
          class="order-result__actions"
        >
          <UiButton
            v-if="!showDetail"
            variant="secondary"
            data-test="order-result-detail"
            @click="openDetail"
          >
            Veure detall
          </UiButton>
          <UiButton
            data-test="order-result-close"
            @click="emit('close')"
          >
            Tanca
          </UiButton>
        </div>
      </div>
    </template>
  </PinDialog>
</template>

<style scoped>
.order-result {
  display: grid;
  gap: var(--tub-space-5);
}
.order-result__icon {
  display: grid;
  place-items: center;
  width: 3rem;
  height: 3rem;
  margin-bottom: var(--tub-space-1);
  border-radius: var(--tub-radius-pill);
}
.order-result__icon svg {
  width: 1.4rem;
  height: 1.4rem;
}
.order-result__icon--done {
  background: var(--tub-green-soft);
  color: var(--tub-green-dark);
}
.order-result__icon--pending {
  background: var(--tub-warning-bg);
  color: var(--tub-warning-text);
}
.order-result__note {
  color: var(--tub-text-2);
}
/* "Veure detall" i "Tanca" a la dreta, com al mock */
.order-result__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--tub-space-3);
}
</style>
