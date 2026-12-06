<script setup>
import NewsIllustration from './NewsIllustration.vue'
import { UiBadge } from './ui'
import { formatNewsDate } from '../utils/news'

// Targeta d'un titular simulat (US17.2, C2), com la variant A dels mocks: la il·lustració a dalt i, a sota, el ticker,
// l'etiqueta "Notícia simulada", la data i el títol. Només és el contingut: qui la fa servir decideix què passa en
// prémer-la (a Actius, obrir la fitxa de l'actiu). Són spans perquè pot anar dins d'un botó
defineProps({
  // { ticker, title, imageKey, date }: newsCardData() d'un titular de GET /assets/news
  news: { type: Object, required: true },
})
</script>

<template>
  <span
    class="news"
    data-test="news-card"
  >
    <NewsIllustration :sector="news.imageKey" />
    <span class="news__meta">
      <UiBadge>{{ news.ticker }}</UiBadge>
      <UiBadge
        variant="info"
        data-test="news-simulated"
      >
        Notícia simulada
      </UiBadge>
      <span
        class="news__date tabular"
        data-test="news-date"
      >{{ formatNewsDate(news.date) }}</span>
    </span>
    <strong
      class="news__title"
      data-test="news-title"
    >{{ news.title }}</strong>
  </span>
</template>

<style scoped>
.news {
  display: grid;
  align-content: start;
  gap: var(--tub-space-3);
  width: 100%;
}
.news__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--tub-space-2);
}
.news__date {
  font-size: var(--tub-text-sm);
  color: var(--tub-text-muted);
}
.news__title {
  color: var(--tub-text);
}
</style>
