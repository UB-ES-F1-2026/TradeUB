<script setup>
defineProps({
  options: { type: Array, required: true }, // [{ id, label }]
  name: { type: String, required: true },
  label: { type: String, default: '' }, // nom accessible del grup si no hi ha un <legend> a fora
  // default: una opció per fila, amb el botó de ràdio (qüestionari). segmented: les opcions en una sola peça, com el
  // selector Import (€) / Unitats de la compra i la venda (US14.1). El botó de ràdio s'amaga, però continua sent el
  // control: el tabulador hi entra i les fletxes canvien d'opció
  variant: { type: String, default: 'default', validator: (variant) => ['default', 'segmented'].includes(variant) },
})
const model = defineModel({ type: String, default: '' })
</script>

<template>
  <div
    class="ui-radio-group"
    :class="`ui-radio-group--${variant}`"
    role="radiogroup"
    :aria-label="label || undefined"
  >
    <label
      v-for="option in options"
      :key="option.id"
      class="ui-radio"
      :class="{ 'ui-radio--selected': model === option.id }"
    >
      <input
        v-model="model"
        type="radio"
        class="ui-radio__input"
        :name="name"
        :value="option.id"
      >
      <span>{{ option.label }}</span>
    </label>
  </div>
</template>

<style scoped>
.ui-radio-group {
  display: grid;
  gap: var(--tub-space-2);
}
.ui-radio {
  display: flex;
  align-items: center;
  gap: var(--tub-space-3);
  padding: var(--tub-space-3) var(--tub-space-4);
  border: 1px solid var(--tub-border);
  border-radius: var(--tub-radius-md);
  background: var(--tub-surface);
  color: var(--tub-text-2);
  cursor: pointer;
  transition:
    border-color var(--tub-duration) var(--tub-ease),
    background var(--tub-duration) var(--tub-ease);
}
.ui-radio:hover {
  background: var(--tub-surface-hover);
}
.ui-radio--selected {
  border-color: var(--tub-primary);
  background: var(--tub-primary-soft);
  color: var(--tub-text);
}
.ui-radio:focus-within {
  box-shadow: 0 0 0 4px var(--tub-ring);
}
.ui-radio__input {
  flex: none;
  margin: 0;
  accent-color: var(--tub-primary);
}

/* --- Segmentat ------------------------------------------------------------------------------------------- */
.ui-radio-group--segmented {
  display: inline-flex;
  justify-self: start;
  gap: var(--tub-space-1);
  padding: var(--tub-space-1);
  border-radius: var(--tub-radius-md);
  background: var(--tub-surface-2);
}
.ui-radio-group--segmented .ui-radio {
  position: relative;
  gap: 0;
  padding: var(--tub-space-2) var(--tub-space-4);
  border: 0;
  border-radius: var(--tub-radius-sm);
  background: none;
  color: var(--tub-text-muted);
  font-size: var(--tub-text-sm);
  font-weight: 600;
}
.ui-radio-group--segmented .ui-radio:hover {
  color: var(--tub-text);
}
.ui-radio-group--segmented .ui-radio--selected {
  background: var(--tub-surface);
  color: var(--tub-text);
  box-shadow: var(--tub-shadow-sm);
}
/* Amagat a la vista, però accessible: el focus i les fletxes hi continuen funcionant */
.ui-radio-group--segmented .ui-radio__input {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  opacity: 0;
}
.ui-radio-group--segmented .ui-radio:focus-within {
  box-shadow: 0 0 0 3px var(--tub-ring);
}
</style>
