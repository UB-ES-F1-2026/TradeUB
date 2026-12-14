<script setup>
import { ref, watch } from 'vue'
import NewsCard from './NewsCard.vue'
import NewsDetailDialog from './NewsDetailDialog.vue'
import { UiCard } from './ui'
import { apiGet } from '../services/api'
import { assetHeadlines, newsCardData } from '../utils/news'

// Secció "Notícies" de la fitxa (US17.3): els titulars simulats de l'actiu (C1), amb la mateixa targeta que la cinta
// d'Actius (C2), en una graella de tres i sense rotació. Cada titular obre el seu detall (US17.4). Surten de
// GET /assets/news filtrats per l'actiu. Si no es poden llegir o l'actiu no en té, la secció no surt
const props = defineProps({
  assetId: { type: Number, required: true },
})

const headlines = ref([])
// Titular amb el detall obert, o null
const openNews = ref(null)

// Si es canvia de fitxa abans que arribi la resposta, la vella no s'aplica (com a la fitxa)
let lastRequest = 0

async function load(assetId) {
  const request = ++lastRequest
  headlines.value = []
  openNews.value = null
  try {
    const data = await apiGet('/assets/news')
    if (request === lastRequest) headlines.value = assetHeadlines(data, assetId).map(newsCardData)
  } catch {
    // Sense titulars, la fitxa es mostra igual, sense la secció
  }
}

watch(() => props.assetId, load, { immediate: true })
</script>

<template>
  <section
    v-if="headlines.length"
    class="asset-news"
    aria-labelledby="asset-news-title"
    data-test="asset-news"
  >
    <h2
      id="asset-news-title"
      class="eyebrow"
    >
      Notícies
    </h2>
    <ul class="asset-news__grid">
      <li
        v-for="headline in headlines"
        :key="headline.title"
        data-test="asset-news-item"
      >
        <UiCard
          padding="md"
          class="asset-news__card"
        >
          <button
            type="button"
            class="asset-news__open"
            aria-haspopup="dialog"
            data-test="asset-news-open"
            @click="openNews = headline"
          >
            <NewsCard :news="headline" />
          </button>
        </UiCard>
      </li>
    </ul>

    <!-- Ja som a la fitxa de l'actiu: el botó de la fitxa només tanca el detall (US17.4) -->
    <NewsDetailDialog
      :news="openNews"
      @close="openNews = null"
      @show-asset="openNews = null"
    />
  </section>
</template>

<style scoped>
.asset-news {
  display: grid;
  gap: var(--tub-space-3);
}
.asset-news h2 {
  margin: 0;
}
/* Tres columnes a tota l'amplada; les targetes d'una fila fan la mateixa alçada */
.asset-news__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--tub-space-5);
  margin: 0;
  padding: 0;
  list-style: none;
}
.asset-news__card {
  height: 100%;
}
/* Tota la targeta és un botó, com a la cinta d'Actius */
.asset-news__open {
  display: grid;
  align-content: start;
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
.asset-news__open:focus-visible {
  outline: 2px solid var(--tub-primary);
  outline-offset: 2px;
  border-radius: var(--tub-radius-sm);
}

@media (max-width: 900px) {
  .asset-news__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
