<script setup>
import { computed, onMounted, ref } from 'vue'
import { UiAlert, UiButton, UiCard, UiInput } from './ui'
import { ApiError, apiDelete, apiGet, apiPost } from '../services/api'
import {
  ALERTS_LOAD_ERROR,
  ALERT_CREATE_ERROR,
  ALERT_DELETE_ERROR,
  NO_ALERTS,
  alertCondition,
  alertsPath,
  targetDirection,
  targetError,
} from '../utils/alerts'
import { formatPrice } from '../utils/assets'
import { amountText, parseAmountCents } from '../utils/buy'

// Secció "Alertes de preu" de la fitxa (US15.1): crear una alerta amb un preu objectiu (C1) i veure i esborrar les
// actives de l'actiu (C3). Quan el preu hi arriba, el backend crea l'avís a la Bústia i l'alerta deixa d'estar activa (C2)
const props = defineProps({
  // Actiu de la fitxa amb el preu en directe: ticker i price
  asset: { type: Object, required: true },
})

// --- Alertes actives -----------------------------------------------------------------------------------------
const alerts = ref([])
const loading = ref(true)
const loadError = ref('')

// Es torna a llegir després de crear-ne o esborrar-ne una. Si hi ha dues lectures alhora, només compta l'última
let lastRequest = 0

async function load() {
  const request = ++lastRequest
  try {
    const data = await apiGet(alertsPath(props.asset.ticker))
    if (request !== lastRequest) return
    alerts.value = data?.alerts ?? []
    loadError.value = ''
  } catch {
    if (request === lastRequest) loadError.value = ALERTS_LOAD_ERROR
  } finally {
    if (request === lastRequest) loading.value = false
  }
}

onMounted(load)

// Error de crear o d'esborrar que no és del camp
const actionError = ref('')

// --- Crear (C1) ----------------------------------------------------------------------------------------------
const target = ref('')
const submitted = ref(false)
const creating = ref(false)
const fieldServerError = ref('')

const currentError = computed(() => targetError(target.value, props.asset.price))
// Els errors del camp surten en prémer "Crear alerta"
const fieldError = computed(() => fieldServerError.value || (submitted.value ? currentError.value : ''))

// Amb un preu vàlid, diu quan arribarà l'avís segons el preu en directe
const hint = computed(() => {
  if (currentError.value) return `Preu actual: ${formatPrice(props.asset.price)}`
  const cents = parseAmountCents(target.value)
  return `T'avisarem ${alertCondition(targetDirection(cents, props.asset.price), cents / 100)}.`
})

function changeTarget(value) {
  target.value = value
  submitted.value = false
  fieldServerError.value = ''
  actionError.value = ''
}

// Els textos del backend ja són per a l'usuari; si no n'hi ha (error de xarxa), el genèric
const messageOf = (e, fallback) => (e instanceof ApiError && e.message !== 'Error del servidor' ? e.message : fallback)

async function create() {
  if (creating.value) return
  submitted.value = true
  fieldServerError.value = ''
  actionError.value = ''
  if (currentError.value) return

  creating.value = true
  try {
    // El preu va com a text, perquè el backend el llegeixi exacte
    await apiPost('/alerts', {
      ticker: props.asset.ticker,
      target_price: amountText(parseAmountCents(target.value)),
    })
    changeTarget('')
    await load()
  } catch (e) {
    const message = messageOf(e, ALERT_CREATE_ERROR)
    if (e instanceof ApiError && e.status === 422) fieldServerError.value = message
    else actionError.value = message
  } finally {
    creating.value = false
  }
}

// --- Esborrar (C3) -------------------------------------------------------------------------------------------
const deletingId = ref(null)

async function remove(alert) {
  if (deletingId.value) return
  deletingId.value = alert.id
  actionError.value = ''
  try {
    await apiDelete(`/alerts/${alert.id}`)
    await load()
  } catch (e) {
    // 404: ja s'ha disparat o s'ha esborrat des d'una altra pestanya. La llista es torna a llegir i ja no hi surt
    if (e instanceof ApiError && e.status === 404) await load()
    else actionError.value = messageOf(e, ALERT_DELETE_ERROR)
  } finally {
    deletingId.value = null
  }
}
</script>

<template>
  <UiCard
    padding="md"
    class="alerts"
    data-test="price-alerts"
  >
    <h2 class="eyebrow">
      Alertes de preu
    </h2>

    <UiAlert
      v-if="actionError"
      variant="error"
      class="alerts__error"
      data-test="alert-action-error"
    >
      {{ actionError }}
    </UiAlert>

    <div class="alerts__columns">
      <form
        novalidate
        data-test="alert-form"
        @submit.prevent="create"
      >
        <UiInput
          :model-value="target"
          label="Preu objectiu (€)"
          placeholder="0,00"
          inputmode="decimal"
          :hint="hint"
          :error="fieldError"
          data-test="alert-target"
          @update:model-value="changeTarget"
        />
        <UiButton
          type="submit"
          :loading="creating"
          data-test="alert-create"
        >
          Crear alerta
        </UiButton>
      </form>

      <div class="alerts__active">
        <h3 class="alerts__subtitle">
          Alertes actives
        </h3>
        <p
          v-if="loading"
          class="alerts__muted"
        >
          Carregant les alertes…
        </p>
        <UiAlert
          v-else-if="loadError"
          variant="error"
          data-test="alerts-error"
        >
          {{ loadError }}
        </UiAlert>
        <p
          v-else-if="!alerts.length"
          class="alerts__muted"
          data-test="alerts-empty"
        >
          {{ NO_ALERTS }}
        </p>
        <ul
          v-else
          class="alerts__list"
        >
          <li
            v-for="alert in alerts"
            :key="alert.id"
            class="alerts__item"
            data-test="alert-item"
          >
            <span
              class="alerts__condition tabular"
              data-test="alert-condition"
            >{{ alertCondition(alert.direction, alert.target_price) }}</span>
            <UiButton
              variant="ghost"
              size="sm"
              :loading="deletingId === alert.id"
              :aria-label="`Esborra l'alerta ${alertCondition(alert.direction, alert.target_price)}`"
              data-test="alert-delete"
              @click="remove(alert)"
            >
              Esborra
            </UiButton>
          </li>
        </ul>
      </div>
    </div>
  </UiCard>
</template>

<style scoped>
.alerts {
  display: grid;
  gap: var(--tub-space-4);
}
.alerts h2 {
  margin: 0;
}
.alerts__error {
  margin: 0;
}
/* El formulari a l'esquerra i les alertes actives a la dreta; a 900 px o menys, una sota l'altra */
.alerts__columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--tub-space-6);
  align-items: start;
}
.alerts__subtitle {
  margin: 0 0 var(--tub-space-2);
  font-size: var(--tub-text-sm);
  font-weight: 600;
  color: var(--tub-text-2);
}
.alerts__muted {
  margin: 0;
  color: var(--tub-text-muted);
}
.alerts__list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.alerts__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--tub-space-4);
  padding: var(--tub-space-2) 0;
  border-bottom: 1px solid var(--tub-border);
}
.alerts__item:last-child {
  border-bottom: 0;
}
.alerts__condition {
  color: var(--tub-text);
}
.alerts__condition::first-letter {
  text-transform: uppercase;
}

@media (max-width: 900px) {
  .alerts__columns {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
