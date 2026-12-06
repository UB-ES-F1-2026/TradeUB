<script setup>
import { UiBadge } from './ui'

// Rebut d'una compra o venda: a dalt l'import, el concepte i l'estat; a sota, les dades en caixes. El fan servir el
// detall de l'operació (US6.5) i el resultat que es mostra just després de confirmar-la (US6.3)
defineProps({
  // orderDetail() o orderResult() de utils/orders: headline, trend, concept, status, statusVariant i groups, cada un
  // amb key, title (opcional) i rows ({ key, label, value, numeric, strong, trend })
  receipt: { type: Object, required: true },
})
</script>

<template>
  <div class="order">
    <div class="order__head">
      <!-- Icona de l'estat, a sobre de l'import (resultat de US6.3) -->
      <slot name="icon" />
      <p
        class="order__headline tabular"
        :class="`order__headline--${receipt.trend}`"
        data-test="order-headline"
      >
        {{ receipt.headline }}
      </p>
      <p
        class="order__concept"
        data-test="order-concept"
      >
        {{ receipt.concept }}
      </p>
      <UiBadge
        :variant="receipt.statusVariant"
        data-test="order-status"
      >
        {{ receipt.status }}
      </UiBadge>
      <!-- Text sota l'estat, com el recordatori d'una ordre pendent -->
      <slot name="note" />
    </div>

    <section
      v-for="group in receipt.groups"
      :key="group.key"
      class="order__group"
    >
      <h3
        v-if="group.title"
        class="eyebrow"
      >
        {{ group.title }}
      </h3>
      <dl class="order__data">
        <div
          v-for="row in group.rows"
          :key="row.key"
          class="order__row"
          :class="{ 'order__row--strong': row.strong }"
          :data-test="`order-${row.key}`"
        >
          <dt class="order__label">
            {{ row.label }}
          </dt>
          <dd
            class="order__value"
            :class="[{ tabular: row.numeric }, row.trend && `order__value--${row.trend}`]"
          >
            {{ row.value }}
          </dd>
        </div>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.order {
  display: grid;
  gap: var(--tub-space-5);
}
.order__head {
  display: grid;
  justify-items: center;
  gap: var(--tub-space-2);
  text-align: center;
}
.order__headline {
  font-size: var(--tub-text-2xl);
  font-weight: 700;
  letter-spacing: var(--tub-tracking-tight);
}
.order__headline--down {
  color: var(--tub-danger-text);
}
.order__headline--up {
  color: var(--tub-green-dark);
}
/* Ordre pendent o rebutjada (US6.6): és un import estimat, no s'ha mogut cap diner */
.order__headline--neutral {
  color: var(--tub-text-muted);
}
.order__concept {
  font-weight: 600;
  color: var(--tub-text-2);
}
.order__group {
  display: grid;
  gap: var(--tub-space-2);
}
.order__group h3 {
  margin: 0;
}
.order__data {
  display: grid;
  margin: 0;
  padding: 0 var(--tub-space-4);
  border-radius: var(--tub-radius-md);
  background: var(--tub-surface-2);
}
.order__row {
  display: flex;
  justify-content: space-between;
  gap: var(--tub-space-4);
  padding: var(--tub-space-3) 0;
  border-bottom: 1px solid var(--tub-border);
}
.order__row:last-child {
  border-bottom: 0;
}
.order__label {
  color: var(--tub-text-muted);
}
.order__value {
  margin: 0;
  text-align: right;
  color: var(--tub-text);
}
/* Fila amb signe, com el guany o la pèrdua d'una venda (US8.8) */
.order__value--up {
  color: var(--tub-green-dark);
}
.order__value--down {
  color: var(--tub-danger-text);
}
.order__row--strong .order__label,
.order__row--strong .order__value {
  font-weight: 700;
  color: var(--tub-text);
}
</style>
