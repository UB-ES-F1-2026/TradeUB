<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { apiGet, ApiError } from '../services/api'
import OrderReceipt from './OrderReceipt.vue'
import { UiAlert } from './ui'
import { ORDER_LOAD_ERROR, orderDetail } from '../utils/orders'

// Detall d'una compra o venda (US6.5), també de les pendents i les rebutjades (US6.6): el demana per id i el mostra com
// a rebut. Va dins d'un diàleg: el de l'historial (OrderDetailDialog) o el del resultat d'una operació (US6.3)
const props = defineProps({
  orderId: { type: String, required: true },
})
// loaded: l'ordre tal com arriba del backend, perquè el pare en conegui l'estat (US6.7)
const emit = defineEmits(['loaded'])

const order = ref(null)
const detail = ref(null)
const loading = ref(false)
const error = ref('')

// Les dues caixes del rebut
const receipt = computed(() => detail.value && {
  ...detail.value,
  groups: [
    { key: 'operation', title: 'Operació', rows: detail.value.operation },
    { key: 'amounts', title: 'Imports', rows: detail.value.amounts },
  ],
})

// Si canvia l'ordre o es tanca abans que arribi la resposta, la resposta vella no s'aplica
let lastRequest = 0

async function load(id) {
  const request = ++lastRequest
  order.value = null
  detail.value = null
  error.value = ''
  loading.value = true
  try {
    const data = await apiGet(`/orders/${encodeURIComponent(id)}`)
    if (request !== lastRequest) return
    order.value = data
    detail.value = orderDetail(data)
    emit('loaded', data)
  } catch (e) {
    if (request !== lastRequest) return
    // 404 ("Operació no trobada") i 403 porten un missatge pensat per a l'usuari
    error.value = e instanceof ApiError && [403, 404].includes(e.status) ? e.message : ORDER_LOAD_ERROR
  } finally {
    if (request === lastRequest) loading.value = false
  }
}

watch(() => props.orderId, load, { immediate: true })

// Per al diàleg de l'historial (US6.7): en cancel·lar l'ordre, el rebut passa a l'estat nou sense tornar-la a demanar;
// si ja no era pendent, es torna a llegir
function setStatus(status) {
  if (!order.value) return
  order.value = { ...order.value, status }
  detail.value = orderDetail(order.value)
  emit('loaded', order.value)
}

defineExpose({ reload: () => load(props.orderId), setStatus })
onBeforeUnmount(() => {
  lastRequest += 1
})
</script>

<template>
  <p
    v-if="loading"
    class="order-detail__muted"
  >
    Carregant el detall…
  </p>

  <UiAlert
    v-else-if="error"
    variant="error"
    data-test="order-error"
  >
    {{ error }}
  </UiAlert>

  <OrderReceipt
    v-else-if="receipt"
    :receipt="receipt"
  />
</template>

<style scoped>
.order-detail__muted {
  color: var(--tub-text-muted);
}
</style>
