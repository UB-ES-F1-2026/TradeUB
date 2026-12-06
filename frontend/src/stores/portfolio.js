import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { apiGet } from '../services/api';
import { useAuthStore } from './auth';

export const PORTFOLIO_LOAD_ERROR = "No s'han pogut carregar les posicions de la teva cartera. Torna-ho a provar més tard.";

// Posicions de la Cartera (US8.2) amb l'actiu i els preus, tal com les retorna GET /account/positions. El store
// account en guarda només les unitats per a la venda; aquest no el toca
export const usePortfolioStore = defineStore('portfolio', () => {
    const authStore = useAuthStore();

    const positions = ref([]);
    const loading = ref(false);
    const error = ref('');

    const fetchPositions = async () => {
        error.value = '';
        loading.value = true;
        try {
            positions.value = (await apiGet('/account/positions')) ?? [];
        } catch {
            positions.value = [];
            error.value = PORTFOLIO_LOAD_ERROR;
        } finally {
            loading.value = false;
        }
    };

    // Guany o pèrdua realitzat de les vendes (US8.8): { realized_pnl, sales } de GET /account/realized-pnl. Si falla
    // queda a null i la Cartera no el mostra, sense amagar les posicions
    const realized = ref(null);

    const fetchRealized = async () => {
        try {
            realized.value = await apiGet('/account/realized-pnl');
        } catch {
            realized.value = null;
        }
    };

    const reset = () => {
        positions.value = [];
        loading.value = false;
        error.value = '';
        realized.value = null;
    };

    // En tancar sessió o canviar d'usuari no es poden quedar les posicions de l'anterior
    watch(() => authStore.user?.id, (id, previousId) => {
        if (id !== previousId) reset();
    });

    return { positions, loading, error, realized, fetchPositions, fetchRealized, reset };
});
