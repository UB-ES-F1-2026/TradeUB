<script setup>
import { MARKET_CLOSED_NOTICE } from '../utils/orders'

// Avís del diàleg del PIN quan el mercat de l'actiu és tancat (US6.6): la compra o la venda no s'executa ara, sinó a
// l'obertura i al preu d'aquell moment. Franja blau marí amb la lluna, com l'indicador "Mercat tancat" (US5.6)
</script>

<template>
  <p
    class="market-notice tub-on-dark"
    role="note"
    data-test="market-closed-notice"
  >
    <svg
      class="market-notice__moon"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <path
        d="M10.5 1.5a6.5 6.5 0 1 0 4 11.6A5.5 5.5 0 0 1 10.5 1.5Z"
        fill="currentColor"
      />
    </svg>
    <span>{{ MARKET_CLOSED_NOTICE }}</span>
  </p>
</template>

<style scoped>
.market-notice {
  display: flex;
  align-items: flex-start;
  gap: var(--tub-space-3);
  margin: 0;
  padding: var(--tub-space-3) var(--tub-space-4);
  border-radius: var(--tub-radius-md);
  background: var(--tub-navy);
  font-size: var(--tub-text-sm);
  line-height: 1.5;
}
.market-notice__moon {
  width: 1rem;
  height: 1rem;
  margin-top: 0.15rem;
  flex: none;
  color: var(--tub-text-on-dark-muted);
}
</style>
