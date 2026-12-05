<script setup>
import OrderDetail from './OrderDetail.vue'
import { UiButton, UiDialog } from './ui'

// Detall d'una compra o venda de l'historial (US6.5), també de les pendents i les rebutjades (US6.6). S'obre amb l'id de l'ordre de la fila i el tanca el pare
// (orderId a null). Obrir-lo i tancar-lo no canvia de ruta ni toca la llista de l'historial (C5)
defineProps({
  orderId: { type: String, default: null },
})
const emit = defineEmits(['close'])
</script>

<template>
  <UiDialog
    :open="Boolean(orderId)"
    title="Detall de l'operació"
    size="md"
    @close="emit('close')"
  >
    <!-- UiDialog només munta el contingut mentre és obert -->
    <OrderDetail
      v-if="orderId"
      :order-id="orderId"
    />

    <template #footer>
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
