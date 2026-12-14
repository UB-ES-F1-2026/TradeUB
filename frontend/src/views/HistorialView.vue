<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import OrderDetailDialog from '../components/OrderDetailDialog.vue'
import VerificationRequired from '../components/VerificationRequired.vue'
import { UiAlert, UiBadge, UiButton, UiCard, UiInput, UiPage, UiSelect } from '../components/ui'
import { useAccountStore } from '../stores/account'
import { useMovementsStore } from '../stores/movements'
import { useVerificationStore } from '../stores/verification'
import { formatCurrency } from '../utils/currency'
import {
  MOVEMENT_STATUS_OPTIONS,
  MOVEMENT_TYPE_OPTIONS,
  formatMovementDate,
  formatMovementTime,
  formatSignedAmount,
  isIncoming,
  isPendingMovement,
  movementAssetOptions,
  movementStatus,
  movementTypeLabel,
} from '../utils/movements'
import {
  CANCEL_ORDER_LABEL,
  ORDER_STATUS,
  cancelOrderErrorMessage,
  isCancellable,
  isOrderOutdated,
  orderStatusLabel,
  orderStatusVariant,
} from '../utils/orders'

// L'historial només està disponible amb la identitat verificada i els termes acceptats (US2.4).
// El backend també ho comprova a GET /account/movements
const verification = useVerificationStore()
const movements = useMovementsStore()
const account = useAccountStore()

// Fins que no s'ha comprovat l'estat en aquesta visita no es mostra ni l'historial ni l'avís
const checked = ref(false)

onMounted(async () => {
  await verification.load()
  checked.value = true
  if (!verification.canOperate) return
  movements.fetchMovements()
  movements.fetchAssets()
})

// Qualsevol canvi de filtre recarrega des de la primera pàgina, també "Netejar filtres"
watch(() => ({ ...movements.filters }), () => movements.applyFilters())

// Filtre "Actiu" (US7.2): els actius que l'usuari ha comprat o venut
const assetOptions = computed(() => movementAssetOptions(movements.assets))

// Detall d'una compra o venda (US6.5). Només s'obren les files amb ordre: els ingressos, les retirades i les compres i
// vendes anteriors a la taula d'ordres no en tenen (C4). Obrir i tancar el detall no canvia de ruta ni torna a carregar
// la llista: el store conserva els filtres i la pàgina (C5)
const openOrderId = ref(null)

function openOrder(movement) {
  if (movement.order_id) openOrderId.value = movement.order_id
}

// Cancel·lació d'una ordre pendent des de la seva fila (US6.7), sense PIN ni cap pas de confirmació. Si va bé, la fila
// passa a "Cancel·lada" i el store account torna a llegir el saldo i les posicions. Si falla, es mostra l'error del
// backend; si l'ordre ja no era pendent (409), es torna a llegir la llista. El clic no obre el detall de la fila
const cancellingId = ref(null)
const cancelError = ref('')

const canCancel = (movement) => Boolean(movement.order_id) && isCancellable(movementStatus(movement))

async function cancelOrder(movement) {
  const id = movement.order_id
  cancelError.value = ''
  cancellingId.value = id
  try {
    await account.cancelOrder(id)
    movements.setOrderStatus(id, ORDER_STATUS.cancelled)
  } catch (e) {
    cancelError.value = cancelOrderErrorMessage(e)
    if (isOrderOutdated(e)) movements.fetchMovements()
  } finally {
    cancellingId.value = null
  }
}

// Des del detall: la fila canvia igual que si s'hagués cancel·lat des de la llista
function onOrderCancelled(id) {
  cancelError.value = ''
  movements.setOrderStatus(id, ORDER_STATUS.cancelled)
}

// Les ordres pendents (US6.6) van en un grup a dalt, que s'amaga si no n'hi ha cap. El backend ja les retorna
// primer; aquí només se separen. Sense pendents, la llista no porta títols de grup
const groups = computed(() => {
  const pending = movements.movements.filter(isPendingMovement)
  const rest = movements.movements.filter((movement) => !isPendingMovement(movement))
  return [
    { key: 'pending', title: 'Ordres pendents', rows: pending },
    { key: 'rest', title: pending.length ? 'Moviments' : '', rows: rest },
  ].filter((group) => group.rows.length)
})

// Una ordre pendent o rebutjada no ha mogut diners: l'import és el total estimat i no té saldo resultant
const hasBalanceAfter = (movement) => movement.balance_after !== null && movement.balance_after !== undefined
const isEstimated = (movement) => {
  const status = movementStatus(movement)
  return status !== null && status !== 'executada'
}
</script>

<template>
  <UiPage title="Historial">
    <p
      v-if="!checked || verification.loading"
      class="page__muted"
    >
      Comprovant l'estat del compte…
    </p>

    <UiAlert
      v-else-if="verification.error"
      variant="error"
    >
      {{ verification.error }}
    </UiAlert>

    <template v-else-if="verification.canOperate">
      <UiCard
        padding="md"
        class="filters"
        data-test="movement-filters"
      >
        <UiInput
          v-model="movements.filters.from"
          label="Data inici"
          type="date"
          data-test="filter-from"
        />
        <UiInput
          v-model="movements.filters.to"
          label="Data fi"
          type="date"
          :error="movements.dateRangeError"
          data-test="filter-to"
        />
        <UiSelect
          v-model="movements.filters.type"
          label="Tipus"
          :options="MOVEMENT_TYPE_OPTIONS"
          data-test="filter-type"
        />
        <UiSelect
          v-model="movements.filters.asset"
          label="Actiu"
          :options="assetOptions"
          data-test="filter-asset"
        />
        <UiSelect
          v-model="movements.filters.status"
          label="Estat"
          :options="MOVEMENT_STATUS_OPTIONS"
          data-test="filter-status"
        />
        <div class="filters__actions">
          <UiButton
            variant="ghost"
            size="sm"
            data-test="filters-clear"
            @click="movements.clearFilters()"
          >
            Netejar filtres
          </UiButton>
        </div>
      </UiCard>

      <UiAlert
        v-if="movements.error"
        variant="error"
      >
        {{ movements.error }}
      </UiAlert>

      <p
        v-else-if="movements.loading && !movements.movements.length"
        class="page__muted"
      >
        Carregant els moviments…
      </p>

      <UiCard
        v-else-if="!movements.movements.length && !movements.dateRangeError"
        padding="lg"
        class="empty"
        data-test="movements-empty"
      >
        <svg
          class="empty__icon"
          viewBox="0 0 24 24"
          width="40"
          height="40"
          aria-hidden="true"
        >
          <circle
            cx="11"
            cy="11"
            r="7"
          />
          <path d="M8 11h6M16.5 16.5L21 21" />
        </svg>
        <p class="empty__text">
          No s'han trobat moviments per als filtres seleccionats.
        </p>
      </UiCard>

      <template v-else-if="movements.movements.length">
        <UiAlert
          v-if="cancelError"
          variant="error"
          data-test="cancel-error"
        >
          {{ cancelError }}
        </UiAlert>

        <UiCard
          padding="md"
          class="list"
          :class="{ 'list--loading': movements.loading }"
          :aria-busy="movements.loading"
        >
          <table class="movements">
            <thead>
              <tr class="eyebrow">
                <th scope="col">
                  Data
                </th>
                <th scope="col">
                  Concepte
                </th>
                <th scope="col">
                  Estat
                </th>
                <th
                  scope="col"
                  class="movements__num"
                >
                  Import
                </th>
                <th
                  scope="col"
                  class="movements__num"
                >
                  Saldo resultant
                </th>
                <th
                  scope="col"
                  class="movements__chevron"
                  aria-label="Detall"
                />
              </tr>
            </thead>
            <tbody
              v-for="group in groups"
              :key="group.key"
              :data-test="`movements-group-${group.key}`"
            >
              <tr
                v-if="group.title"
                class="movements__group"
              >
                <th
                  colspan="6"
                  scope="colgroup"
                  class="eyebrow"
                >
                  {{ group.title }}
                </th>
              </tr>
              <tr
                v-for="(movement, index) in group.rows"
                :key="`${group.key}-${movement.created_at}-${index}`"
                class="movements__row"
                :class="{ 'movements__row--openable': movement.order_id }"
                :tabindex="movement.order_id ? 0 : undefined"
                :aria-haspopup="movement.order_id ? 'dialog' : undefined"
                data-test="movement-row"
                @click="openOrder(movement)"
                @keydown.enter.prevent="openOrder(movement)"
                @keydown.space.prevent="openOrder(movement)"
              >
                <td class="movements__date">
                  <span class="movements__main tabular">{{ formatMovementDate(movement.created_at) }}</span>
                  <span class="movements__sub tabular">{{ formatMovementTime(movement.created_at) }}</span>
                </td>
                <td class="movements__concept">
                  <span class="movements__main">{{ movement.concept }}</span>
                  <span
                    class="movements__sub"
                    data-test="movement-type"
                  >{{ movementTypeLabel(movement.type) }}</span>
                  <!-- El contenidor atura el clic i les tecles perquè no obrin el detall de la fila -->
                  <div
                    v-if="canCancel(movement)"
                    class="movements__actions"
                    @click.stop
                    @keydown.stop
                  >
                    <UiButton
                      variant="secondary"
                      size="sm"
                      :loading="cancellingId === movement.order_id"
                      :disabled="cancellingId !== null"
                      :aria-label="`${CANCEL_ORDER_LABEL}: ${movement.concept}`"
                      data-test="movement-cancel"
                      @click="cancelOrder(movement)"
                    >
                      {{ CANCEL_ORDER_LABEL }}
                    </UiButton>
                  </div>
                </td>
                <td
                  class="movements__status"
                  data-test="movement-status"
                >
                  <UiBadge
                    v-if="movementStatus(movement)"
                    :variant="orderStatusVariant(movementStatus(movement))"
                  >
                    {{ orderStatusLabel(movementStatus(movement)) }}
                  </UiBadge>
                </td>
                <td
                  class="movements__num movements__amount tabular"
                  :class="isEstimated(movement)
                    ? 'movements__amount--estimated'
                    : isIncoming(movement.amount) ? 'movements__amount--in' : 'movements__amount--out'"
                  data-test="movement-amount"
                >
                  {{ formatSignedAmount(movement.amount) }}
                </td>
                <td
                  class="movements__num movements__balance tabular"
                  data-test="movement-balance"
                >
                  <template v-if="hasBalanceAfter(movement)">
                    <span class="movements__balance-label">Saldo </span>{{ formatCurrency(Number(movement.balance_after)) }}
                  </template>
                </td>
                <td
                  class="movements__chevron"
                  aria-hidden="true"
                >
                  <span v-if="movement.order_id">›</span>
                </td>
              </tr>
            </tbody>
          </table>
        </UiCard>

        <OrderDetailDialog
          :order-id="openOrderId"
          @close="openOrderId = null"
          @cancelled="onOrderCancelled"
          @outdated="movements.fetchMovements()"
        />

        <nav
          class="pagination"
          aria-label="Paginació de l'historial"
        >
          <UiButton
            variant="secondary"
            size="sm"
            :disabled="movements.page <= 1 || movements.loading"
            data-test="page-prev"
            @click="movements.prevPage()"
          >
            Anterior
          </UiButton>
          <span
            class="pagination__page"
            data-test="page-number"
          >Pàgina {{ movements.page }}</span>
          <UiButton
            variant="secondary"
            size="sm"
            :disabled="!movements.hasMore || movements.loading"
            data-test="page-next"
            @click="movements.nextPage()"
          >
            Següent
          </UiButton>
        </nav>
      </template>
    </template>

    <VerificationRequired
      v-else
      message="Verifica la teva identitat i accepta els termes i condicions per consultar l'historial de moviments."
    />
  </UiPage>
</template>

<style scoped>
.page__muted {
  color: var(--tub-text-muted);
}

.filters {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: var(--tub-space-4);
  /* Els camps porten marge inferior propi; es compensa perquè la targeta quedi equilibrada */
  padding-bottom: var(--tub-space-2);
}
/* "Netejar filtres" a sota dels camps, a la dreta */
.filters__actions {
  display: flex;
  grid-column: 1 / -1;
  justify-content: flex-end;
  /* Els camps ja porten marge inferior: el botó queda just a sota */
  margin-top: calc(-1 * var(--tub-space-4));
  margin-bottom: var(--tub-space-2);
}

.empty {
  display: grid;
  justify-items: center;
  gap: var(--tub-space-3);
  text-align: center;
}
.empty__icon {
  fill: none;
  stroke: var(--tub-text-muted);
  stroke-width: 2;
  stroke-linecap: round;
}
.empty__text {
  font-size: var(--tub-text-lg);
  font-weight: 600;
  color: var(--tub-text);
}

.list--loading {
  opacity: 0.6;
}

.movements {
  width: 100%;
  border-collapse: collapse;
}
.movements th {
  padding: var(--tub-space-3) var(--tub-space-3);
  border-bottom: 1px solid var(--tub-border);
  color: var(--tub-text-muted);
  text-align: left;
}
.movements td {
  padding: var(--tub-space-4) var(--tub-space-3);
  border-bottom: 1px solid var(--tub-border);
  vertical-align: middle;
}
.movements__row:last-child td {
  border-bottom: 0;
}
/* Títol de grup ("Ordres pendents" i "Moviments") quan hi ha ordres pendents (US6.6) */
.movements .movements__group th {
  padding-top: var(--tub-space-5);
  border-bottom: 1px solid var(--tub-border);
  color: var(--tub-text-muted);
}
.movements tbody:first-of-type .movements__group th {
  padding-top: var(--tub-space-3);
}
/* Compres i vendes amb detall: fons en passar el ratolí i "›" a la dreta. Els ingressos i les retirades, no */
.movements__row--openable {
  cursor: pointer;
}
.movements__row--openable:hover td {
  background: var(--tub-surface-2);
}
.movements__row--openable:focus-visible {
  outline: 2px solid var(--tub-primary);
  outline-offset: -2px;
}
.movements .movements__chevron {
  width: 1.5rem;
  padding-left: 0;
  color: var(--tub-text-muted);
  font-size: var(--tub-text-lg);
  text-align: right;
}
.movements .movements__num {
  text-align: right;
  white-space: nowrap;
}
/* Les cel·les es queden com a table-cell; només el text de dins s'apila */
.movements__main,
.movements__sub {
  display: block;
}
.movements__main {
  font-weight: 600;
  color: var(--tub-text);
}
.movements__sub {
  margin-top: var(--tub-space-1);
  font-size: var(--tub-text-sm);
  color: var(--tub-text-muted);
}
/* "Cancel·la l'ordre" sota el concepte d'una ordre pendent (US6.7) */
.movements__actions {
  margin-top: var(--tub-space-2);
}
.movements__amount {
  font-weight: 600;
}
.movements__amount--in {
  color: var(--tub-green-dark);
}
.movements__amount--out {
  color: var(--tub-danger-text);
}
/* Total estimat d'una ordre pendent o rebutjada: no és un moviment de diners */
.movements__amount--estimated {
  color: var(--tub-text-muted);
}
.movements__balance {
  color: var(--tub-text);
}
.movements__balance-label {
  display: none;
}

.pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--tub-space-3);
}
.pagination__page {
  color: var(--tub-text-muted);
  font-size: var(--tub-text-sm);
}

@media (max-width: 900px) {
  .filters {
    grid-template-columns: 1fr;
    gap: 0;
  }
  .filters__actions {
    margin-top: 0;
  }

  /* Cada moviment passa a ser un bloc: concepte i import a dalt, data i saldo a sota */
  .movements thead {
    display: none;
  }
  /* El títol del grup s'alinea amb les files, que en mòbil no tenen marge lateral */
  .movements .movements__group th {
    display: block;
    padding-right: 0;
    padding-left: 0;
  }
  .movements__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    grid-template-areas:
      'concept amount chevron'
      'date balance chevron'
      'status status chevron';
    gap: var(--tub-space-1) var(--tub-space-3);
    padding: var(--tub-space-3) 0;
    border-bottom: 1px solid var(--tub-border);
  }
  .movements__row:last-child {
    border-bottom: 0;
  }
  .movements td,
  .movements__row:last-child td {
    padding: 0;
    border-bottom: 0;
  }
  .movements td {
    display: block;
  }
  .movements__concept {
    grid-area: concept;
  }
  .movements__amount {
    grid-area: amount;
  }
  .movements .movements__status {
    grid-area: status;
  }
  /* Els ingressos i les retirades no tenen estat: sense la tercera fila */
  .movements .movements__status:empty {
    display: none;
  }
  .movements .movements__date {
    grid-area: date;
    display: flex;
    gap: var(--tub-space-2);
  }
  .movements__date .movements__sub {
    margin-top: 0;
  }
  .movements__date .movements__main {
    font-size: var(--tub-text-sm);
    font-weight: 400;
    color: var(--tub-text-muted);
  }
  .movements .movements__chevron {
    grid-area: chevron;
    align-self: center;
    width: auto;
  }
  .movements__balance {
    grid-area: balance;
    font-size: var(--tub-text-sm);
    color: var(--tub-text-muted);
  }
  .movements__balance-label {
    display: inline;
  }
}
</style>
