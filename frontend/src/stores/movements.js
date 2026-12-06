import { defineStore } from 'pinia';
import { computed, reactive, ref, watch } from 'vue';
import { apiGet } from '../services/api';
import { ALL_MOVEMENT_TYPES } from '../utils/movements';
import { useAuthStore } from './auth';

export const MOVEMENTS_PAGE_SIZE = 20;
export const DATE_RANGE_ERROR = "La data d'inici no pot ser posterior a la data de fi.";
const LOAD_ERROR = "No s'ha pogut carregar l'historial. Torna-ho a provar.";

// Valor per defecte dels filtres: sense dates i "Tots" a la resta
const defaultFilters = () => ({
    from: '', to: '', type: ALL_MOVEMENT_TYPES, asset: ALL_MOVEMENT_TYPES, status: ALL_MOVEMENT_TYPES,
});

// Historial de moviments d'efectiu (US3.5): filtres, pàgina actual i files de GET /account/movements.
// El backend ordena del més nou al més antic i diu amb has_more si hi ha pàgina següent
export const useMovementsStore = defineStore('movements', () => {
    const authStore = useAuthStore();

    const movements = ref([]);
    const hasMore = ref(false);
    const page = ref(1);
    // Les dates són "AAAA-MM-DD" (el valor d'un input type="date"), el format que espera el backend. L'actiu (l'id en
    // text) i l'estat són de US7.2
    const filters = reactive(defaultFilters());
    // Actius del filtre "Actiu" (US7.2): els de les ordres de l'usuari, de GET /orders/assets
    const assets = ref([]);
    const loading = ref(false);
    const error = ref('');

    // Les dates en format ISO es poden comparar com a text
    const dateRangeError = computed(() =>
        filters.from && filters.to && filters.from > filters.to ? DATE_RANGE_ERROR : ''
    );

    // Cada petició té un número: si els filtres canvien abans que arribi la resposta, la vella s'ignora
    let lastRequest = 0;

    const buildQuery = () => {
        const params = new URLSearchParams({
            limit: String(MOVEMENTS_PAGE_SIZE),
            offset: String((page.value - 1) * MOVEMENTS_PAGE_SIZE),
        });
        if (filters.from) params.set('from', filters.from);
        if (filters.to) params.set('to', filters.to);
        if (filters.type !== ALL_MOVEMENT_TYPES) params.set('type', filters.type);
        if (filters.asset !== ALL_MOVEMENT_TYPES) params.set('asset_id', filters.asset);
        if (filters.status !== ALL_MOVEMENT_TYPES) params.set('status', filters.status);
        return params.toString();
    };

    const fetchMovements = async () => {
        const request = ++lastRequest;
        error.value = '';
        // Amb el rang de dates invertit no es crida el backend; l'error es mostra al camp
        if (dateRangeError.value) {
            movements.value = [];
            hasMore.value = false;
            loading.value = false;
            return;
        }
        loading.value = true;
        try {
            const data = await apiGet(`/account/movements?${buildQuery()}`);
            if (request !== lastRequest) return;
            movements.value = data.movements ?? [];
            hasMore.value = Boolean(data.has_more);
        } catch (e) {
            if (request !== lastRequest) return;
            movements.value = [];
            hasMore.value = false;
            // 422 (dates) i 403 (no verificat) porten un missatge pensat per a l'usuari
            error.value = e.status === 422 || e.status === 403 ? e.message : LOAD_ERROR;
        } finally {
            if (request === lastRequest) loading.value = false;
        }
    };

    // Cada canvi de filtre torna a la primera pàgina
    const applyFilters = () => {
        page.value = 1;
        return fetchMovements();
    };

    // "Netejar filtres" (US7.2): tots els filtres al valor per defecte. La vista ho detecta i torna a carregar
    const clearFilters = () => {
        Object.assign(filters, defaultFilters());
    };

    // Si no es poden llegir, el filtre "Actiu" només té "Tots" i l'historial funciona igual
    const fetchAssets = async () => {
        try {
            const data = await apiGet('/orders/assets');
            assets.value = Array.isArray(data) ? data : [];
        } catch {
            assets.value = [];
        }
    };

    const nextPage = () => {
        if (!hasMore.value || loading.value) return;
        page.value += 1;
        return fetchMovements();
    };

    const prevPage = () => {
        if (page.value <= 1 || loading.value) return;
        page.value -= 1;
        return fetchMovements();
    };

    // Canvia l'estat de la fila d'una ordre sense tornar a carregar la pàgina (US6.7): en cancel·lar-la, la fila passa a
    // "Cancel·lada" i surt del grup de pendents, però es queda on és i es conserven els filtres i la pàgina
    const setOrderStatus = (orderId, status) => {
        movements.value = movements.value.map((movement) =>
            movement.order_id === orderId ? { ...movement, status } : movement
        );
    };

    const reset = () => {
        lastRequest += 1;
        movements.value = [];
        hasMore.value = false;
        page.value = 1;
        Object.assign(filters, defaultFilters());
        assets.value = [];
        loading.value = false;
        error.value = '';
    };

    // En tancar sessió o canviar d'usuari no es poden quedar els moviments de l'anterior
    watch(() => authStore.user?.id, (id, previousId) => {
        if (id !== previousId) reset();
    });

    return {
        movements, hasMore, page, filters, assets, loading, error, dateRangeError,
        fetchMovements, applyFilters, clearFilters, fetchAssets, nextPage, prevPage, setOrderStatus, reset,
    };
});
