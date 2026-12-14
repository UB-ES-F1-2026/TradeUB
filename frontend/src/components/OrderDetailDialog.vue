<script setup>
import { computed, ref, watch } from 'vue'
import { useAccountStore } from '../stores/account'
import OrderDetail from './OrderDetail.vue'
import { UiAlert, UiButton, UiDialog } from './ui'
import {
  CANCEL_ORDER_LABEL,
  ORDER_STATUS,
  cancelOrderErrorMessage,
  isCancellable,
  isOrderOutdated,
} from '../utils/orders'

// Detall d'una compra o venda de l'historial (US6.5), també de les pendents i les rebutjades (US6.6). Una pendent es
// pot cancel·lar des del peu (US6.7). S'obre amb l'id de l'ordre de la fila i el tanca el pare (orderId a null).
// Obrir-lo i tancar-lo no canvia de ruta ni toca la llista de l'historial (C5)
const props = defineProps({
  orderId: { type: String, default: null },
})
// cancelled: l'ordre s'ha cancel·lat (US6.7), amb el seu id; outdated: ja no era pendent i la llista s'ha de tornar a
// llegir
const emit = defineEmits(['close', 'cancelled', 'outdated'])

const account = useAccountStore()

// L'ordre carregada per OrderDetail: el botó només surt si és pendent
const detailRef = ref(null)
const order = ref(null)
const cancelling = ref(false)
const cancelError = ref('')
const canCancel = computed(() => Boolean(order.value) && isCancellable(order.value.status))

watch(() => props.orderId, () => {
  order.value = null
  cancelError.value = ''
})

// Cancel·lació d'una ordre pendent (US6.7): sense PIN ni cap pas de confirmació. Si va bé, el detall passa a
// "Cancel·lada" i el botó desapareix. Si l'ordre ja no era pendent (409), es torna a llegir i es manté l'error
async function cancel() {
  const id = props.orderId
  cancelError.value = ''
  cancelling.value = true
  try {
    await account.cancelOrder(id)
    if (props.orderId !== id) return
    detailRef.value?.setStatus(ORDER_STATUS.cancelled)
    emit('cancelled', id)
  } catch (e) {
    if (props.orderId !== id) return
    if (isOrderOutdated(e)) {
      emit('outdated')
      await detailRef.value?.reload()
    }
    cancelError.value = cancelOrderErrorMessage(e)
  } finally {
    cancelling.value = false
  }
}
</script>

<template>
  <UiDialog
    :open="Boolean(orderId)"
    title="Detall de l'operació"
    size="md"
    @close="emit('close')"
  >
    <UiAlert
      v-if="cancelError"
      variant="error"
      class="order-dialog__error"
      data-test="order-cancel-error"
    >
      {{ cancelError }}
    </UiAlert>

    <!-- UiDialog només munta el contingut mentre és obert -->
    <OrderDetail
      v-if="orderId"
      ref="detailRef"
      :order-id="orderId"
      @loaded="order = $event"
    />

    <template #footer>
      <UiButton
        v-if="canCancel"
        variant="secondary"
        :loading="cancelling"
        data-test="order-cancel"
        @click="cancel"
      >
        {{ CANCEL_ORDER_LABEL }}
      </UiButton>
      <UiButton
        variant="secondary"
        data-test="order-close"
        @click="emit('close')"
      >
        Tanca
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.order-dialog__error {
  margin-bottom: var(--tub-space-4);
}
</style>
