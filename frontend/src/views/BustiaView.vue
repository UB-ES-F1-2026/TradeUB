<script setup>
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import OrderDetailDialog from '../components/OrderDetailDialog.vue'
import { UiAlert, UiCard, UiPage } from '../components/ui'
import { useNotificationsStore } from '../stores/notifications'
import { formatMovementDate, formatMovementTime } from '../utils/movements'

// Bústia (US11.1): els avisos de l'usuari, del més nou al més antic. La veuen tots els usuaris registrats: els avisos
// de seguretat (contrasenya i PIN) també són per als que encara no s'han verificat
const inbox = useNotificationsStore()
const router = useRouter()

// En obrir-la es llegeixen els avisos i es marquen com a llegits; els que eren nous es veuen destacats fins que se
// surt de la pàgina (C4)
onMounted(() => inbox.openInbox())

// Els avisos d'una ordre obren el "Detall de l'operació" d'US6.5 (C3), i els d'una alerta de preu porten a la fitxa de
// l'actiu (US15.1). Els de seguretat no s'obren
const openOrderId = ref(null)

function kindOf(notification) {
  if (notification.order_id) return 'order'
  return notification.ticker ? 'alert' : 'security'
}

// Atributs de la fila segons què fa en prémer-la: obrir un diàleg, anar a la fitxa o res
const ROW_ATTRS = {
  order: { role: 'button', tabindex: 0, 'aria-haspopup': 'dialog' },
  alert: { role: 'link', tabindex: 0 },
  security: {},
}

function openNotification(notification) {
  const kind = kindOf(notification)
  if (kind === 'order') openOrderId.value = notification.order_id
  if (kind === 'alert') router.push({ name: 'actiu', params: { ticker: notification.ticker } })
}
</script>

<template>
  <UiPage title="Bústia">
    <UiAlert
      v-if="inbox.error"
      variant="error"
      data-test="notifications-error"
    >
      {{ inbox.error }}
    </UiAlert>

    <p
      v-else-if="inbox.loading"
      class="page__muted"
    >
      Carregant els avisos…
    </p>

    <!-- C5: sense cap avís -->
    <UiCard
      v-else-if="!inbox.notifications.length"
      padding="lg"
      class="empty"
      data-test="notifications-empty"
    >
      <svg
        class="empty__icon"
        viewBox="0 0 24 24"
        width="40"
        height="40"
        aria-hidden="true"
      >
        <path d="M4 13h4l1.5 3h5l1.5-3h4" />
        <path d="M6.5 5h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5z" />
      </svg>
      <p class="empty__text">
        No tens cap missatge.
      </p>
    </UiCard>

    <template v-else>
      <UiCard
        padding="sm"
        class="inbox"
      >
        <ul
          class="inbox__list"
          aria-label="Avisos"
        >
          <li
            v-for="notification in inbox.notifications"
            :key="notification.id"
            class="inbox__item"
            :class="{ 'inbox__item--unread': !notification.read }"
            data-test="notification"
          >
            <!-- Un avís d'ordre o d'alerta s'obre amb el clic o el teclat (Retorn i espai), com les files de l'Historial;
                 un de seguretat només es llegeix -->
            <div
              class="inbox__row"
              :class="{ 'inbox__row--openable': kindOf(notification) !== 'security' }"
              v-bind="ROW_ATTRS[kindOf(notification)]"
              @click="openNotification(notification)"
              @keydown.enter.prevent="openNotification(notification)"
              @keydown.space.prevent="openNotification(notification)"
            >
              <span
                class="inbox__icon"
                :class="`inbox__icon--${kindOf(notification)}`"
                aria-hidden="true"
              >
                <!-- Ordre: dues fletxes (compra i venda). Alerta de preu: una campana. Seguretat: un cadenat -->
                <svg
                  v-if="kindOf(notification) === 'order'"
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                >
                  <path d="M7 4v14M3.5 7.5 7 4l3.5 3.5M17 20V6M13.5 16.5 17 20l3.5-3.5" />
                </svg>
                <svg
                  v-else-if="kindOf(notification) === 'alert'"
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                >
                  <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4" />
                </svg>
                <svg
                  v-else
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                >
                  <rect
                    x="5"
                    y="11"
                    width="14"
                    height="9"
                    rx="2"
                  />
                  <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                </svg>
              </span>
              <span class="inbox__body">
                <span
                  class="inbox__text"
                  data-test="notification-text"
                >{{ notification.text }}</span>
                <span
                  class="inbox__date tabular"
                  data-test="notification-date"
                >{{ formatMovementDate(notification.created_at) }} · {{ formatMovementTime(notification.created_at) }}</span>
              </span>
              <span
                v-if="!notification.read"
                class="inbox__new"
                data-test="notification-unread"
              >
                <span
                  class="inbox__dot"
                  aria-hidden="true"
                />
                <span class="inbox__sr">No llegit</span>
              </span>
              <!-- Sempre hi és, buida als de seguretat, perquè el punt de "No llegit" quedi alineat a totes les files -->
              <span
                class="inbox__chevron"
                aria-hidden="true"
              >{{ kindOf(notification) === 'security' ? '' : '›' }}</span>
            </div>
          </li>
        </ul>
      </UiCard>

      <OrderDetailDialog
        :order-id="openOrderId"
        @close="openOrderId = null"
      />
    </template>
  </UiPage>
</template>

<style scoped>
.page__muted {
  color: var(--tub-text-muted);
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
  stroke-linejoin: round;
}
.empty__text {
  font-size: var(--tub-text-lg);
  font-weight: 600;
  color: var(--tub-text);
}

.inbox__list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.inbox__item + .inbox__item {
  border-top: 1px solid var(--tub-border);
}
.inbox__row {
  display: flex;
  align-items: center;
  gap: var(--tub-space-4);
  padding: var(--tub-space-4);
  border-radius: var(--tub-radius-md);
}
/* Avisos nous (C4): fons suau del color primari i el text en negreta */
.inbox__item--unread .inbox__row {
  background: var(--tub-primary-soft);
}
.inbox__row--openable {
  cursor: pointer;
}
.inbox__row--openable:hover {
  background: var(--tub-surface-2);
}
.inbox__row--openable:focus-visible {
  outline: 2px solid var(--tub-primary);
  outline-offset: -2px;
}

.inbox__icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  border-radius: var(--tub-radius-pill);
}
.inbox__icon svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.inbox__icon--order {
  background: var(--tub-info-bg);
  color: var(--tub-info-text);
}
.inbox__icon--alert {
  background: var(--tub-success-bg);
  color: var(--tub-success-text);
}
.inbox__icon--security {
  background: var(--tub-warning-bg);
  color: var(--tub-warning-text);
}

.inbox__body {
  display: grid;
  flex: 1;
  gap: var(--tub-space-1);
  min-width: 0;
}
.inbox__text {
  color: var(--tub-text);
  overflow-wrap: anywhere;
}
.inbox__item--unread .inbox__text {
  font-weight: 600;
}
.inbox__date {
  font-size: var(--tub-text-sm);
  color: var(--tub-text-muted);
}

.inbox__new {
  display: flex;
  flex: none;
}
.inbox__dot {
  width: 0.6rem;
  height: 0.6rem;
  border-radius: var(--tub-radius-pill);
  background: var(--tub-primary);
}
/* Text només per al lector de pantalla */
.inbox__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.inbox__chevron {
  flex: none;
  width: 0.75rem;
  color: var(--tub-text-muted);
  font-size: var(--tub-text-lg);
}

@media (max-width: 900px) {
  .inbox__row {
    gap: var(--tub-space-3);
    padding: var(--tub-space-3);
  }
  .inbox__icon {
    width: 2rem;
    height: 2rem;
  }
}
</style>
