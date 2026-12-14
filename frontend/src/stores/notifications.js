import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { apiGet, apiPost } from '../services/api';
import { useAuthStore } from './auth';

export const NOTIFICATIONS_LOAD_ERROR = "No s'han pogut carregar els avisos. Torna-ho a provar.";

// Avisos de la Bústia (US11.1): el comptador de la pestanya i la llista de GET /notifications. Els avisos els genera
// el backend quan una ordre pendent s'executa, es rebutja o es cancel·la, quan una alerta de preu (US15.1) arriba a
// l'objectiu i quan canvia la contrasenya o el PIN
export const useNotificationsStore = defineStore('notifications', () => {
    const authStore = useAuthStore();

    // { id, created_at, text, order_id, ticker, read }, del més nou al més antic
    const notifications = ref([]);
    const unreadCount = ref(0);
    const loading = ref(false);
    const error = ref('');

    // Cada petició té un número: si arriba una resposta més vella que l'última, s'ignora. Al comptador, marcar els
    // avisos com a llegits també compta com a petició: un comptador demanat abans no pot tornar a posar els vells
    let countRequest = 0;
    let listRequest = 0;

    // Comptador de la pestanya. Si no es pot llegir, es manté el que hi havia: no és prou greu per mostrar un error
    const fetchUnreadCount = async () => {
        const request = ++countRequest;
        try {
            const data = await apiGet('/notifications/unread-count');
            if (request === countRequest) unreadCount.value = Number(data?.unread_count) || 0;
        } catch {
            // Es tornarà a demanar en el proper canvi de ruta
        }
    };

    // Marca tots els avisos com a llegits (C4). Si falla, el comptador es queda com estava i els avisos es tornaran a
    // marcar en tornar a obrir la Bústia
    const markAllRead = async () => {
        try {
            await apiPost('/notifications/read', {});
            countRequest += 1;
            unreadCount.value = 0;
        } catch {
            // Sense error a la vista: la llista ja s'ha pogut llegir
        }
    };

    // En obrir la Bústia: es llegeix la llista i, després, es marquen els avisos com a llegits. La llista es queda amb
    // el read que tenia en llegir-la, perquè els que eren nous es continuïn veient destacats durant la visita
    const openInbox = async () => {
        const request = ++listRequest;
        notifications.value = [];
        error.value = '';
        loading.value = true;
        try {
            const data = await apiGet('/notifications');
            if (request !== listRequest) return;
            notifications.value = Array.isArray(data?.notifications) ? data.notifications : [];
        } catch {
            if (request !== listRequest) return;
            error.value = NOTIFICATIONS_LOAD_ERROR;
            return;
        } finally {
            if (request === listRequest) loading.value = false;
        }
        if (notifications.value.some((notification) => !notification.read)) {
            await markAllRead();
        } else {
            // Cap de nou: no cal cridar el backend, però el comptador ha de quadrar amb la llista
            countRequest += 1;
            unreadCount.value = 0;
        }
    };

    const reset = () => {
        countRequest += 1;
        listRequest += 1;
        notifications.value = [];
        unreadCount.value = 0;
        loading.value = false;
        error.value = '';
    };

    // En tancar sessió o canviar d'usuari no es poden quedar els avisos de l'anterior
    watch(() => authStore.user?.id, (id, previousId) => {
        if (id !== previousId) reset();
    });

    return { notifications, unreadCount, loading, error, fetchUnreadCount, markAllRead, openInbox, reset };
});
