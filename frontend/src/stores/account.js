import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { apiGet, apiPost, apiPut } from '../services/api';
import { useAuthStore } from './auth';

// Estat d'una ordre que no s'ha executat perquè el mercat era tancat (US6.6)
export const PENDING_STATUS = 'pendent';

// Saldo simulat del compte virtual. El backend el llegeix de la taula accounts (només lectura per a l'usuari)
export const useAccountStore = defineStore('account', () => {
    const authStore = useAuthStore();

    const balance = ref(null);
    // Saldo reservat per les compres pendents (US6.6): no es pot gastar fins que s'executin a l'obertura
    const reserved = ref(0);
    const currency = ref('EUR');
    const updatedAt = ref(null);
    const loading = ref(false);
    const error = ref('');
    // IBAN vinculat per a les retirades (US3.3), sempre emmascarat: el backend no retorna mai el complet
    const ibanMasked = ref(null);
    // Posicions de l'usuari (US6.2): unitats per id d'actiu, amb fins a 8 decimals (US14.1). Un actiu sense posició no
    // hi és
    const positions = ref({});
    // Unitats lliures de cada posició (US6.6): les de la posició menys les de les vendes pendents. Només es poden
    // vendre aquestes
    const availablePositions = ref({});

    const hasBalance = computed(() => balance.value !== null);

    // Saldo disponible (US6.6): el saldo menys el reservat. És el que es pot gastar en una compra o retirar
    const available = computed(() => (balance.value === null ? null : balance.value - reserved.value));

    const unitsHeld = (assetId) => positions.value[assetId] ?? 0;

    const unitsAvailable = (assetId) => availablePositions.value[assetId] ?? unitsHeld(assetId);

    // Les unitats que retorna una compra o una venda executada són les de la posició després de l'operació; 0 vol
    // dir que s'ha venut tot i el backend ha esborrat la posició. Les unitats compromeses en vendes pendents no
    // canvien, així que les lliures varien igual que la posició
    const setPosition = (assetId, units) => {
        const pending = unitsHeld(assetId) - unitsAvailable(assetId);
        const rest = { ...positions.value };
        const restAvailable = { ...availablePositions.value };
        delete rest[assetId];
        delete restAvailable[assetId];
        positions.value = units > 0 ? { ...rest, [assetId]: units } : rest;
        availablePositions.value = units > 0 ? { ...restAvailable, [assetId]: units - pending } : restAvailable;
    };

    const reset = () => {
        balance.value = null;
        reserved.value = 0;
        currency.value = 'EUR';
        updatedAt.value = null;
        loading.value = false;
        error.value = '';
        ibanMasked.value = null;
        positions.value = {};
        availablePositions.value = {};
    };

    // Demana el saldo al backend, amb el reservat per les ordres pendents (US6.6); si falla es manté l'últim valor
    // conegut
    const fetchBalance = async () => {
        error.value = '';
        loading.value = true;
        try {
            const data = await apiGet('/account/balance');
            // PostgREST pot retornar els numeric com a text
            balance.value = Number(data.balance);
            reserved.value = Number(data.reserved ?? 0);
            currency.value = data.currency ?? 'EUR';
            updatedAt.value = data.updated_at ?? null;
        } catch (e) {
            // Sense identitat verificada ni termes acceptats el backend no dona el saldo
            if (e.status === 403) {
                balance.value = null;
                error.value = e.message;
                return;
            }
            error.value = e.status === 404
                ? 'Encara no tens cap compte virtual.'
                : "No s'ha pogut carregar el saldo. Torna-ho a provar.";
        } finally {
            loading.value = false;
        }
    };

    // Ingressa diners ficticis (US3.2). L'import arriba com a text ("50.25") perquè el backend el llegeixi exacte.
    // El saldo nou és el que retorna el backend; si falla, llança l'ApiError i el saldo no canvia
    const deposit = async (amount) => {
        const data = await apiPost('/account/deposits', { amount });
        balance.value = Number(data.balance);
        error.value = '';
    };

    // Llegeix l'IBAN emmascarat del perfil (GET /users/me). Si falla, llança l'error i no es toca el que hi havia
    const loadIban = async () => {
        const data = await apiGet('/users/me');
        ibanMasked.value = data?.perfil?.iban_emmascarat ?? null;
    };

    // Vincula l'IBAN o substitueix el que hi havia (PUT /profile/iban). Si el backend el rebutja, llança l'ApiError
    const linkIban = async (iban) => {
        const data = await apiPut('/profile/iban', { iban });
        ibanMasked.value = data.iban_emmascarat;
    };

    // Retira diners ficticis cap a l'IBAN vinculat (US3.3). El PIN va a la capçalera X-PIN (require_pin al backend).
    // El saldo nou és el que retorna el backend; si falla, llança l'ApiError i el saldo no canvia
    const withdraw = async (amount, pin) => {
        const data = await apiPost('/account/withdrawals', { amount }, { 'X-PIN': pin });
        balance.value = Number(data.balance);
        error.value = '';
    };

    // Capçaleres d'una compra o una venda: el PIN (require_pin al backend) i la clau d'idempotència (US6.6). La
    // targeta genera la clau en prémer "Continua" i la repeteix si torna a enviar la mateixa operació: així una
    // resposta perduda no fa comprar ni vendre dues vegades
    const orderHeaders = (pin, idempotencyKey) => ({ 'X-PIN': pin, 'Idempotency-Key': idempotencyKey });

    // Compra d'un actiu (US6.1). `size` és { units } o { amount } (US14.1), com a text ("0.0125", "50.00") perquè el
    // backend el llegeixi exacte. El backend cobra el cost amb el preu del motor i retorna el saldo nou, les unitats de
    // la posició, les de l'ordre (order_units) i el que s'ha cobrat (cost, commission i total). Amb el mercat tancat
    // (US6.6) l'ordre queda pendent: el saldo no canvia, però una part passa a reservada, així que es torna a llegir.
    // Si falla, llança l'ApiError i el saldo no canvia
    const buy = async (assetId, size, pin, idempotencyKey) => {
        const data = await apiPost(
            '/orders/buy', { asset_id: assetId, ...size }, orderHeaders(pin, idempotencyKey)
        );
        balance.value = Number(data.balance);
        setPosition(assetId, Number(data.units));
        error.value = '';
        if (data.status === PENDING_STATUS) await fetchBalance();
        return data;
    };

    // Llegeix les posicions (GET /account/positions), amb les unitats lliures (US6.6). Si falla, llança l'error i no
    // es toca el que hi havia
    const fetchPositions = async () => {
        const data = await apiGet('/account/positions');
        positions.value = Object.fromEntries((data ?? []).map((p) => [p.asset_id, Number(p.units)]));
        availablePositions.value = Object.fromEntries(
            (data ?? []).map((p) => [p.asset_id, Number(p.available_units ?? p.units)])
        );
    };

    // Ven unitats d'una posició (US6.2). `size` és { units } o { amount } (US14.1), com a la compra. El backend
    // ingressa l'import net amb el preu del motor i retorna el saldo nou, les unitats venudes (order_units) i l'import
    // (amount, commission i net). Amb el mercat tancat (US6.6) l'ordre queda pendent: el saldo i la
    // posició no canvien, però les unitats deixen de ser lliures. En tots dos casos es tornen a llegir les
    // posicions; si aquesta lectura falla, la venda ja s'ha fet i no es llança cap error. Si la venda falla, llança
    // l'ApiError i ni el saldo ni la posició canvien
    const sell = async (assetId, size, pin, idempotencyKey) => {
        const data = await apiPost(
            '/orders/sell', { asset_id: assetId, ...size }, orderHeaders(pin, idempotencyKey)
        );
        balance.value = Number(data.balance);
        error.value = '';
        // En una executada, units són les que queden a la posició; en una pendent, les lliures
        if (data.status !== PENDING_STATUS) setPosition(assetId, Number(data.units));
        await fetchPositions().catch(() => {});
        return data;
    };

    // Cancel·la una ordre pendent (US6.7), sense PIN. La reserva del saldo o de les unitats s'allibera al backend, així
    // que es tornen a llegir el saldo i les posicions; si alguna d'aquestes lectures falla, la cancel·lació ja s'ha fet
    // i no es llança cap error. Si la cancel·lació falla, llança l'ApiError i no es toca res
    const cancelOrder = async (orderId) => {
        const data = await apiPost(`/orders/${encodeURIComponent(orderId)}/cancel`, {});
        await Promise.all([fetchBalance(), fetchPositions().catch(() => {})]);
        return data;
    };

    // En tancar sessió o canviar d'usuari no es pot quedar el saldo de l'anterior
    watch(() => authStore.user?.id, (id, previousId) => {
        if (id !== previousId) reset();
    });

    return {
        balance, reserved, available, currency, updatedAt, loading, error, ibanMasked, positions, hasBalance,
        fetchBalance, deposit, loadIban, linkIban, withdraw, buy, fetchPositions, unitsHeld, unitsAvailable, sell,
        cancelOrder, reset,
    };
});
