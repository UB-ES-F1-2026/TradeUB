<script setup>
import { computed } from 'vue'
import { formatCurrency } from '../utils/currency'
import { formatGainLoss, formatGainLossPct, gainLossTrend, portfolioSummary } from '../utils/portfolio'

// Resum de la Cartera (US8.1): valor total, import invertit i guany o pèrdua de les posicions, sense l'efectiu.
// Rep les posicions amb el preu en directe, així que es recalcula amb cada preu nou
// realized: guany o pèrdua de les vendes ja fetes (US8.8), en euros; null si no n'hi ha cap o no s'ha pogut carregar
const props = defineProps({
  positions: { type: Array, required: true },
  realized: { type: Number, default: null },
})

const summary = computed(() => portfolioSummary(props.positions))
const trend = computed(() => gainLossTrend(summary.value.amount))
const realizedTrend = computed(() => gainLossTrend(props.realized ?? 0))
</script>

<template>
  <section
    class="summary tub-on-dark"
    aria-label="Resum de la cartera"
    data-test="portfolio-summary"
  >
    <div>
      <p class="summary__label">
        Valor total
      </p>
      <p
        class="summary__total tabular"
        data-test="summary-value"
      >
        {{ formatCurrency(summary.value) }}
      </p>
    </div>
    <dl class="summary__split">
      <div>
        <dt class="summary__label">
          Import invertit
        </dt>
        <dd
          class="summary__amount tabular"
          data-test="summary-invested"
        >
          {{ formatCurrency(summary.invested) }}
        </dd>
      </div>
      <div>
        <dt class="summary__label">
          Guany o pèrdua
        </dt>
        <dd
          class="summary__amount summary__result tabular"
          :class="`summary__result--${trend}`"
          data-test="summary-result"
        >
          {{ formatGainLoss(summary.amount) }}
          <span class="summary__pct">{{ formatGainLossPct(summary.pct, summary.amount) }}</span>
        </dd>
      </div>
      <div v-if="realized !== null">
        <dt class="summary__label">
          Guany o pèrdua realitzat
        </dt>
        <dd
          class="summary__amount summary__result tabular"
          :class="`summary__result--${realizedTrend}`"
          data-test="summary-realized"
        >
          {{ formatGainLoss(realized) }}
        </dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.summary {
  display: grid;
  gap: var(--tub-space-4);
  padding: var(--tub-space-5) var(--tub-space-6);
  border-radius: var(--tub-radius-xl);
  background: var(--tub-gradient-brand);
  box-shadow: var(--tub-shadow-card);
}
.summary__label {
  color: var(--tub-text-on-dark-muted);
  font-size: var(--tub-text-sm);
}
.summary__total {
  margin-top: var(--tub-space-1);
  font-size: var(--tub-text-2xl);
  font-weight: var(--tub-display-weight);
  letter-spacing: var(--tub-tracking-tight);
}
/* Import invertit i guany junts a l'esquerra, no repartits a mig ample */
.summary__split {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tub-space-4) var(--tub-space-7);
  margin: 0;
  padding-top: var(--tub-space-4);
  border-top: 1px solid var(--tub-border-on-dark);
}
/* Sense el marge esquerre que el navegador posa als <dd> */
.summary__split dd {
  margin: var(--tub-space-1) 0 0;
}
.summary__amount {
  font-size: var(--tub-text-lg);
  font-weight: 700;
}
.summary__pct {
  margin-left: var(--tub-space-2);
  font-size: var(--tub-text-sm);
}
.summary__result--up {
  color: var(--tub-green-light);
}
.summary__result--down {
  color: var(--tub-danger-light);
}

@media (max-width: 900px) {
  .summary {
    padding: var(--tub-space-4) var(--tub-space-5);
  }
  .summary__total {
    font-size: var(--tub-text-xl);
  }
}
</style>
