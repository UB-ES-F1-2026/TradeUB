<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AssetSearch from '../components/AssetSearch.vue'
import MarketFeed from '../components/MarketFeed.vue'
import NewsCard from '../components/NewsCard.vue'
import { UiBadge, UiPage } from '../components/ui'
import { apiGet } from '../services/api'
import { feedItems } from '../utils/marketFeed'
import { NO_NOTES, marketNotes } from '../utils/marketNotes'

// Actius té l'actualitat del mercat (US17.1) i el cercador (US5.1), que surt a tots els usuaris registrats. Cada
// actiu s'obre a la seva fitxa (US10.1), que és on es compra i es ven
const router = useRouter()

// Actualitat del mercat (US17.1): avisos de preu del catàleg sencer, no de la llista filtrada pel cercador (si no, en
// prémer un avís canviarien els avisos). null mentre es carrega o si falla: llavors la secció no surt
const notes = ref(null)

// Es tornen a calcular cada vegada que la cinta comença una volta (C3), amb la variació que retorna l'API en aquell
// moment: el text d'una targeta no canvia mai mentre es llegeix. Si una recàrrega falla, es queden els que hi havia
async function loadNotes() {
  try {
    const assets = await apiGet('/assets')
    notes.value = marketNotes(Array.isArray(assets) ? assets : [])
  } catch {
    // Sense catàleg no hi ha avisos; el cercador ja mostra el seu error
  }
}

// Titulars simulats (US17.2). Es demanen una sola vegada: són els mateixos tot el dia, i no cal tornar-los a demanar
// a cada volta com els avisos. Si no es poden llegir, la cinta només porta els avisos (C1)
const headlines = ref([])

async function loadHeadlines() {
  try {
    const data = await apiGet('/assets/news')
    headlines.value = Array.isArray(data) ? data : []
  } catch {
    // Sense titulars, la cinta segueix amb els avisos
  }
}

// Avís, titular, avís… (C1). La cinta surt quan hi ha els avisos, com fins ara
const items = computed(() => notes.value && feedItems(notes.value, headlines.value))

// En prémer un avís o un titular s'obre la fitxa de l'actiu (US10.1 C7, US17.2 C4)
function showAsset(ticker) {
  router.push({ name: 'actiu', params: { ticker } })
}

onMounted(() => {
  loadNotes()
  loadHeadlines()
})
</script>

<template>
  <UiPage title="Actius">
    <!-- El catàleg és simulat: els preus no són de mercat (US5.3) -->
    <template #actions>
      <UiBadge data-test="simulated-prices">
        Preus simulats
      </UiBadge>
    </template>

    <MarketFeed
      v-if="items"
      :items="items"
      label="Actualitat del mercat"
      data-test="market-feed"
      @loop="loadNotes"
    >
      <template #item="{ item }">
        <button
          v-if="item.kind === 'news'"
          type="button"
          class="note"
          data-test="market-news"
          @click="showAsset(item.ticker)"
        >
          <NewsCard :news="item" />
        </button>
        <button
          v-else
          type="button"
          class="note"
          data-test="market-note"
          @click="showAsset(item.ticker)"
        >
          <UiBadge :variant="item.trend === 'up' ? 'success' : 'danger'">
            {{ item.ticker }}
          </UiBadge>
          <span
            class="note__icon"
            :class="`note__icon--${item.trend}`"
            aria-hidden="true"
          >
            {{ item.trend === 'up' ? '↑' : '↓' }}
          </span>
          <strong class="note__text">{{ item.text }}</strong>
          <span class="note__meta">Avís de preu · {{ item.name }}</span>
        </button>
      </template>
      <template #empty>
        {{ NO_NOTES }}
      </template>
    </MarketFeed>

    <AssetSearch />
  </UiPage>
</template>

<style scoped>
/* Tota la targeta de l'avís o del titular és un botó */
.note {
  display: grid;
  /* El contingut a dalt: les targetes fan totes la mateixa alçada, encara que el text ocupi més o menys línies */
  align-content: start;
  justify-items: start;
  gap: var(--tub-space-3);
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
/* El contorn va per dins: la cinta retalla el que sobresurt */
.note:focus-visible {
  outline: 2px solid var(--tub-primary);
  outline-offset: -2px;
  border-radius: var(--tub-radius-sm);
}
.note__icon {
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  border-radius: var(--tub-radius-pill);
  font-weight: 700;
}
.note__icon--up {
  background: var(--tub-green-soft);
  color: var(--tub-green-dark);
}
.note__icon--down {
  background: var(--tub-danger-bg);
  color: var(--tub-danger-text);
}
.note__text {
  color: var(--tub-text);
}
.note__meta {
  font-size: var(--tub-text-sm);
  color: var(--tub-text-muted);
}
</style>
