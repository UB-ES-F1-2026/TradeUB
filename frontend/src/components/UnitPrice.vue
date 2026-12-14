<script setup>
import MarketClosed from './MarketClosed.vue'
import { dailyChangeTrend, formatDailyChange, formatPrice, formatPriceTime } from '../utils/assets'

// Preu per unitat en directe de les targetes "Comprar" i "Vendre" (US5.6): el preu, la variació diària i l'hora del
// preu o, amb el mercat tancat, la lluna amb l'hora del tancament
defineProps({
  // Fila de la cerca amb la cotització: price, price_at, daily_change_pct i market_open
  asset: { type: Object, required: true },
})
</script>

<template>
  <div
    class="unit-price tabular"
    data-test="unit-price"
  >
    <p
      class="unit-price__value"
      data-test="unit-price-value"
    >
      {{ formatPrice(asset.price) }}
    </p>
    <p class="unit-price__muted">
      per unitat
    </p>
    <p class="unit-price__muted">
      <span
        :class="`unit-price__change--${dailyChangeTrend(asset.daily_change_pct)}`"
        data-test="unit-price-change"
      >{{ formatDailyChange(asset.daily_change_pct) }}</span>
      ·
      <MarketClosed
        v-if="asset.market_open === false"
        :price-at="asset.price_at"
      />
      <span
        v-else
        data-test="unit-price-time"
      >{{ formatPriceTime(asset.price_at) }}</span>
    </p>
  </div>
</template>

<style scoped>
.unit-price {
  text-align: right;
  white-space: nowrap;
}
.unit-price__value {
  font-size: var(--tub-text-xl);
  font-weight: 700;
  color: var(--tub-text);
}
.unit-price__muted {
  font-size: var(--tub-text-sm);
  color: var(--tub-text-muted);
}
.unit-price__change--up {
  color: var(--tub-green-dark);
}
.unit-price__change--down {
  color: var(--tub-danger-text);
}
</style>
