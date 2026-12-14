<script setup>
import { computed } from 'vue'
import { newsIllustration } from '../utils/news'

// Il·lustració d'un titular simulat (US17.2), una per sector. Són dibuixos propis i senzills, sense logos d'empreses ni
// fotografies (C2). Van en línia i no en fitxers .svg perquè els colors surtin de tokens.css: un SVG carregat amb <img>
// no pot llegir les variables CSS (decisió del PO, 5/12). És decorativa: el titular ja diu de què parla
const props = defineProps({
  // image_key de GET /assets/news
  sector: { type: String, required: true },
})

const art = computed(() => newsIllustration(props.sector))
</script>

<template>
  <span
    class="news-art"
    :data-sector="art"
    data-test="news-illustration"
    aria-hidden="true"
  >
    <svg
      viewBox="0 0 240 120"
      preserveAspectRatio="xMidYMid meet"
      focusable="false"
    >
      <!-- Tecnologia: una pantalla amb una gràfica -->
      <g v-if="art === 'tecnologia'">
        <rect
          class="art__stroke art__panel"
          x="70"
          y="22"
          width="100"
          height="64"
          rx="6"
        />
        <polyline
          class="art__accent-line"
          points="84,70 104,56 120,62 140,42 156,48"
        />
        <path
          class="art__stroke"
          d="M58 96h124M104 86v10M136 86v10"
        />
      </g>

      <!-- Semiconductors: un xip amb potes -->
      <g v-else-if="art === 'semiconductors'">
        <rect
          class="art__stroke art__panel"
          x="88"
          y="28"
          width="64"
          height="64"
          rx="8"
        />
        <rect
          class="art__accent"
          x="104"
          y="44"
          width="32"
          height="32"
          rx="4"
        />
        <path
          class="art__stroke"
          d="M100 28v-10M113 28v-10M127 28v-10M140 28v-10M100 92v10M113 92v10M127 92v10M140 92v10M88 40h-10M88 53h-10M88 67h-10M88 80h-10M152 40h10M152 53h10M152 67h10M152 80h10"
        />
      </g>

      <!-- Consum: una bossa de la compra -->
      <g v-else-if="art === 'consum'">
        <path
          class="art__stroke art__panel"
          d="M76 44h88l-8 54H84z"
        />
        <rect
          class="art__accent"
          x="80"
          y="56"
          width="80"
          height="8"
        />
        <path
          class="art__stroke"
          d="M100 44c0-26 40-26 40 0"
        />
      </g>

      <!-- Banca: un edifici amb columnes -->
      <g v-else-if="art === 'banca'">
        <path
          class="art__accent"
          d="M74 46l46-24 46 24z"
        />
        <path
          class="art__stroke art__panel"
          d="M84 52h10v34H84zM104 52h10v34h-10zM126 52h10v34h-10zM146 52h10v34h-10z"
        />
        <rect
          class="art__stroke art__panel"
          x="72"
          y="88"
          width="96"
          height="8"
          rx="2"
        />
      </g>

      <!-- Energia: un llamp dins d'un cercle -->
      <g v-else-if="art === 'energia'">
        <circle
          class="art__stroke art__panel"
          cx="120"
          cy="60"
          r="38"
        />
        <path
          class="art__accent"
          d="M128 30l-26 36h16l-6 26 28-38h-16z"
        />
      </g>

      <!-- Telecomunicacions: una antena amb ones -->
      <g v-else-if="art === 'telecomunicacions'">
        <path
          class="art__stroke"
          d="M120 54l-16 44M120 54l16 44M110 82h20M92 22a38 38 0 0 0 0 52M148 22a38 38 0 0 1 0 52"
        />
        <path
          class="art__accent-line"
          d="M104 34a22 22 0 0 0 0 28M136 34a22 22 0 0 1 0 28"
        />
        <circle
          class="art__accent"
          cx="120"
          cy="48"
          r="7"
        />
      </g>

      <!-- Cripto: una moneda amb un hexàgon -->
      <g v-else-if="art === 'cripto'">
        <circle
          class="art__stroke art__panel"
          cx="120"
          cy="60"
          r="38"
        />
        <circle
          class="art__stroke"
          cx="120"
          cy="60"
          r="27"
        />
        <path
          class="art__accent"
          d="M120 42l16 9v18l-16 9-16-9V51z"
        />
      </g>

      <!-- Indexats (i qualsevol clau desconeguda): barres que pugen amb una tendència -->
      <g v-else>
        <path
          class="art__stroke art__panel"
          d="M80 70h14v28H80zM100 58h14v40h-14zM120 50h14v48h-14zM140 36h14v62h-14z"
        />
        <polyline
          class="art__accent-line"
          points="74,62 98,48 118,42 146,24 166,18"
        />
        <path
          class="art__accent-line"
          d="M156 16l10 2-4 9"
        />
      </g>
    </svg>
  </span>
</template>

<style scoped>
/* Fons de marca i el dibuix a sobre, centrat. La proporció és fixa perquè totes les targetes facin la mateixa alçada */
/* És un span perquè pot anar dins del botó d'una targeta, que només admet contingut en línia */
.news-art {
  display: block;
  aspect-ratio: 2 / 1;
  width: 100%;
  border-radius: var(--tub-radius-md);
  background: var(--tub-gradient-brand);
  overflow: hidden;
}
.news-art svg {
  display: block;
  width: 100%;
  height: 100%;
}
.art__stroke {
  fill: none;
  stroke: var(--tub-text-on-dark-muted);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* Després de .art__stroke: una forma amb totes dues classes té contorn i un fons suau */
.art__panel {
  fill: var(--tub-border-on-dark);
}
.art__accent {
  fill: var(--tub-green-light);
}
.art__accent-line {
  fill: none;
  stroke: var(--tub-green-light);
  stroke-width: 3;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
