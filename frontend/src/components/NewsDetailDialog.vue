<script setup>
import { ref, watch } from 'vue'
import NewsIllustration from './NewsIllustration.vue'
import { UiAlert, UiBadge, UiButton, UiDialog } from './ui'
import { apiGet } from '../services/api'
import { NEWS_DETAIL_ERROR, formatNewsDate, newsDetailPath, newsParagraphs } from '../utils/news'

// Detall d'una notícia simulada (US17.4): la il·lustració, el títol, la data i "Notícia simulada" ja són al titular, i
// el cos es demana en obrir-lo (C1). Si falla, el titular es veu igual, amb un missatge d'error. El tanca el pare
// (news a null), i també decideix què fa el botó de la fitxa (C2): des d'Actius hi va, i des de la mateixa fitxa
// només tanca el diàleg
const props = defineProps({
  // newsCardData() del titular, o null si és tancat
  news: { type: Object, default: null },
})
// show-asset: s'ha premut el botó de la fitxa, amb el ticker de l'actiu
const emit = defineEmits(['close', 'show-asset'])

const paragraphs = ref([])
const loading = ref(false)
const error = ref('')

// Si es tanca o s'obre un altre titular abans que arribi la resposta, la vella no s'aplica
let lastRequest = 0

async function load(newsId) {
  const request = ++lastRequest
  paragraphs.value = []
  error.value = ''
  loading.value = Boolean(newsId)
  if (!newsId) return
  try {
    const data = await apiGet(newsDetailPath(newsId))
    if (request === lastRequest) paragraphs.value = newsParagraphs(data?.body)
  } catch {
    if (request === lastRequest) error.value = NEWS_DETAIL_ERROR
  } finally {
    if (request === lastRequest) loading.value = false
  }
}

watch(() => props.news?.newsId, load, { immediate: true })
</script>

<template>
  <UiDialog
    :open="Boolean(news)"
    :title="news?.title ?? ''"
    @close="emit('close')"
  >
    <!-- UiDialog només munta el contingut mentre és obert -->
    <div
      v-if="news"
      class="news-detail"
      data-test="news-detail"
    >
      <NewsIllustration :sector="news.imageKey" />
      <p class="news-detail__meta">
        <UiBadge>{{ news.ticker }}</UiBadge>
        <UiBadge
          variant="info"
          data-test="news-detail-simulated"
        >
          Notícia simulada
        </UiBadge>
        <span
          class="news-detail__date tabular"
          data-test="news-detail-date"
        >{{ formatNewsDate(news.date) }}</span>
      </p>

      <p
        v-if="loading"
        class="news-detail__muted"
        role="status"
      >
        Carregant la notícia…
      </p>
      <UiAlert
        v-else-if="error"
        variant="error"
        data-test="news-detail-error"
      >
        {{ error }}
      </UiAlert>
      <div
        v-else
        class="news-detail__body"
        data-test="news-detail-body"
      >
        <p
          v-for="(paragraph, i) in paragraphs"
          :key="i"
        >
          {{ paragraph }}
        </p>
      </div>
    </div>

    <template #footer>
      <UiButton
        v-if="news"
        data-test="news-detail-asset"
        @click="emit('show-asset', news.ticker)"
      >
        Ves a la fitxa de l'actiu
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.news-detail,
.news-detail__body {
  display: grid;
  gap: var(--tub-space-3);
}
.news-detail p {
  margin: 0;
}
.news-detail__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--tub-space-2);
}
.news-detail__date,
.news-detail__muted {
  font-size: var(--tub-text-sm);
  color: var(--tub-text-muted);
}
.news-detail__body {
  color: var(--tub-text-2);
  line-height: 1.6;
}
</style>
