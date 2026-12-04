<script setup>
import { computed } from 'vue'
import { formatCloseTime } from '../utils/assets'

// "☾ Mercat tancat · 23:00" (US5.6): surt en lloc de l'hora del preu quan el mercat de l'actiu és tancat. El fan servir
// Actius, les targetes de compra i venda i la fitxa (US10.1)
const props = defineProps({
  // price_at de la cotització: l'últim segon de la sessió
  priceAt: { type: String, default: null },
})

const closeTime = computed(() => formatCloseTime(props.priceAt))
</script>

<template>
  <span
    class="market-closed"
    data-test="market-closed"
  >
    <svg
      class="market-closed__moon"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <path
        d="M10.5 1.5a6.5 6.5 0 1 0 4 11.6A5.5 5.5 0 0 1 10.5 1.5Z"
        fill="currentColor"
      />
    </svg>
    Mercat tancat · {{ closeTime }}
  </span>
</template>

<style scoped>
.market-closed {
  display: inline-flex;
  align-items: center;
  gap: var(--tub-space-1);
  color: var(--tub-text-muted);
  white-space: nowrap;
}
.market-closed__moon {
  width: 0.9em;
  height: 0.9em;
  flex: none;
}
</style>
