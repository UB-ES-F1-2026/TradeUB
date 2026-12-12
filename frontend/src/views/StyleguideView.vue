<script setup>
import { ref } from 'vue'
import { UiButton, UiInput, UiSelect, UiFileInput, UiCheckbox, UiCard, UiAlert, UiBadge, UiLogo, UiRadioGroup, UiPage, UiDialog, UiTabs } from '../components/ui'
import MarketFeed from '../components/MarketFeed.vue'

const text = ref('')
const dialogOpen = ref(false)
const tab = ref('tots')
const tabOptions = [
  { value: 'tots', label: 'Tots' },
  { value: 'accio', label: 'Accions' },
  { value: 'etf', label: 'ETF' },
  { value: 'cripto', label: 'Cripto' },
]
const fileName = ref('')
const bad = ref('hola')
const country = ref('')
const accepted = ref(false)
const countries = [
  { value: 'ES', label: 'Espanya' },
  { value: 'PT', label: 'Portugal' },
]
const choice = ref('mitja')
const choiceOptions = [
  { id: 'baix', label: 'No sé ben bé què són' },
  { id: 'mitja', label: 'Conec el funcionament bàsic' },
  { id: 'alt', label: 'Entenc bé els riscos' },
]
// Variant segmentada (US14.1): el selector Import (€) / Unitats de la compra i la venda
const orderMode = ref('amount')
const orderModeOptions = [
  { id: 'amount', label: 'Import (€)' },
  { id: 'units', label: 'Unitats' },
]
// Targetes d'exemple del carrusel (US17.1): els avisos de debò surten dels preus a Actius (#197)
const feedItems = [
  { id: 1, ticker: 'NVDA', title: 'NVIDIA puja un 2,83 %', trend: 'success' },
  { id: 2, ticker: 'TSLA', title: 'Tesla és el valor que més baixa: −3,67 %', trend: 'danger' },
  { id: 3, ticker: 'SAN', title: 'Banco Santander és el valor que més puja: +2,95 %', trend: 'success' },
  { id: 4, ticker: 'ASML', title: 'ASML Holding baixa un 2,14 %', trend: 'danger' },
  { id: 5, ticker: 'AAPL', title: 'Apple puja un 2,02 %', trend: 'success' },
]
const groups = [
  { name: 'Marca', tokens: ['navy', 'navy-2', 'navy-3', 'green', 'green-dark', 'green-light', 'green-soft'] },
  { name: 'Text i superfícies', tokens: ['text', 'text-2', 'text-muted', 'bg', 'surface', 'surface-2', 'border'] },
  { name: 'Estats', tokens: ['danger', 'danger-light', 'success-text', 'info-text', 'warning-text'] },
  { name: 'Gràfics', tokens: ['chart-1', 'chart-2', 'chart-3'] },
]
</script>

<template>
  <div class="sg">
    <header class="sg__head">
      <UiLogo size="lg" />
      <p class="sg__intro">
        Guia d'estil de TradeUB. Font de veritat:
        <code>src/styles/tokens.css</code> i <code>src/components/ui/</code>.
      </p>
    </header>

    <section class="sg__section">
      <p class="eyebrow">
        01
      </p>
      <h2>Colors</h2>
      <div
        v-for="g in groups"
        :key="g.name"
        class="sg__group"
      >
        <p class="sg__group-name">
          {{ g.name }}
        </p>
        <div class="sg__swatches">
          <div
            v-for="t in g.tokens"
            :key="t"
            class="sg__swatch"
          >
            <span
              class="sg__chip"
              :style="{ background: `var(--tub-${t})` }"
            />
            <code>--tub-{{ t }}</code>
          </div>
        </div>
      </div>
    </section>

    <section class="sg__section">
      <p class="eyebrow">
        02
      </p>
      <h2>Tipografia</h2>
      <div class="sg__type">
        <h1 class="sg__h1">
          Comença a invertir amb diners simulats.
        </h1>
        <p class="sg__lead">
          Titulars amb <code>--tub-font-display</code>, cos amb <code>--tub-font</code>, preus amb <code>.tabular</code>.
        </p>
        <p class="tabular sg__num">
          10.482,35 € <UiBadge variant="success">
            +4,82 %
          </UiBadge>
        </p>
      </div>
    </section>

    <section class="sg__section">
      <p class="eyebrow">
        03
      </p>
      <h2>Botons</h2>
      <div class="sg__row">
        <UiButton>Primary</UiButton>
        <UiButton variant="secondary">
          Secondary
        </UiButton>
        <UiButton variant="ghost">
          Ghost
        </UiButton>
        <UiButton loading>
          Carregant
        </UiButton>
        <UiButton disabled>
          Disabled
        </UiButton>
      </div>
      <div class="sg__row">
        <UiButton size="sm">
          Petit
        </UiButton>
        <UiButton size="md">
          Mitjà
        </UiButton>
        <UiButton size="lg">
          Gran
        </UiButton>
      </div>
    </section>

    <section class="sg__section">
      <p class="eyebrow">
        04
      </p>
      <h2>Badges</h2>
      <div class="sg__row">
        <UiBadge>Neutral</UiBadge>
        <UiBadge variant="success">
          +4,82 %
        </UiBadge>
        <UiBadge variant="danger">
          −1,20 %
        </UiBadge>
        <UiBadge variant="info">
          ETF
        </UiBadge>
        <UiBadge variant="warning">
          Pendent
        </UiBadge>
      </div>
    </section>

    <section class="sg__section">
      <p class="eyebrow">
        05
      </p>
      <h2>Formulari</h2>
      <UiCard class="sg__card">
        <h3 class="sg__card-title">
          Crea el teu compte
        </h3>
        <p class="sg__card-sub">
          Només et portarà un minut.
        </p>
        <UiInput
          v-model="text"
          label="Correu electrònic"
          type="email"
          placeholder="nom@exemple.com"
          hint="Fes servir el correu de la UB."
        />
        <UiInput
          v-model="bad"
          label="Contrasenya"
          error="La contrasenya no compleix els requisits."
        >
          <template #trailing>
            <UiButton
              variant="ghost"
              size="sm"
            >
              Mostrar
            </UiButton>
          </template>
        </UiInput>
        <UiSelect
          v-model="country"
          label="País de residència fiscal"
          placeholder="Selecciona un país"
          :options="countries"
        />
        <UiFileInput
          class="sg__file"
          label="Selecciona una imatge"
          accept=".jpg,.jpeg,.png"
          hint="JPG o PNG."
          :file-name="fileName"
          @change="(file) => (fileName = file.name)"
        />
        <UiCheckbox
          v-model="accepted"
          label="Accepto els termes i condicions"
          hint="Cal acceptar-los per continuar."
        />
        <UiCheckbox
          label="Opció desactivada"
          disabled
        />
        <p class="sg__card-sub">
          Resposta tancada (<code>UiRadioGroup</code>)
        </p>
        <UiRadioGroup
          v-model="choice"
          name="sg-choice"
          label="Coneixement sobre accions i ETFs"
          :options="choiceOptions"
          class="sg__radio"
        />
        <p class="sg__card-sub">
          Selector segmentat (<code>UiRadioGroup variant="segmented"</code>)
        </p>
        <UiRadioGroup
          v-model="orderMode"
          variant="segmented"
          name="sg-order-mode"
          label="Comprar per"
          :options="orderModeOptions"
          class="sg__radio"
        />
        <UiButton
          type="submit"
          size="lg"
          block
        >
          Crear compte
        </UiButton>
      </UiCard>
    </section>

    <section class="sg__section">
      <p class="eyebrow">
        06
      </p>
      <h2>Alertes</h2>
      <div class="sg__alerts">
        <UiAlert variant="info">
          Hem enviat un enllaç de verificació al teu correu.
        </UiAlert>
        <UiAlert variant="success">
          Correu reenviat. Revisa també la carpeta de correu brossa.
        </UiAlert>
        <UiAlert variant="warning">
          La sessió caducarà d'aquí a 5 minuts.
        </UiAlert>
        <UiAlert variant="error">
          Aquest correu ja està registrat.
        </UiAlert>
      </div>
    </section>

    <section class="sg__section">
      <p class="eyebrow">
        07
      </p>
      <h2>Panell de marca</h2>
      <div class="sg__brand tub-on-dark">
        <UiLogo />
        <h3 class="sg__brand-title">
          Practica amb accions i ETFs<br>sense risc.
        </h3>
        <div class="sg__row">
          <UiBadge variant="on-dark">
            +4,82 %
          </UiBadge>
          <UiBadge variant="danger">
            −1,20 %
          </UiBadge>
        </div>
        <p class="sg__brand-lead">
          Fons <code>--tub-gradient-brand</code>, text <code>--tub-text-on-dark*</code>, cards <code>variant="glass"</code>.
        </p>
        <UiCard
          variant="glass"
          padding="md"
          class="sg__glass"
        >
          <div class="sg__glass-head">
            <div>
              <span class="sg__glass-label">Cartera simulada</span>
              <strong class="tabular sg__glass-value">10.482,35 €</strong>
            </div>
            <UiBadge variant="on-dark">
              +4,82 %
            </UiBadge>
          </div>
          <svg
            viewBox="0 0 300 80"
            preserveAspectRatio="none"
            class="sg__chart"
            aria-hidden="true"
          >
            <defs>
              <linearGradient
                id="sg-fill"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stop-color="#34d399"
                  stop-opacity="0.35"
                />
                <stop
                  offset="100%"
                  stop-color="#34d399"
                  stop-opacity="0"
                />
              </linearGradient>
            </defs>
            <path
              d="M0 62 L30 56 L60 60 L90 44 L120 48 L150 34 L180 40 L210 24 L240 28 L270 12 L300 16 L300 80 L0 80 Z"
              fill="url(#sg-fill)"
            />
            <path
              d="M0 62 L30 56 L60 60 L90 44 L120 48 L150 34 L180 40 L210 24 L240 28 L270 12 L300 16"
              fill="none"
              stroke="#34d399"
              stroke-width="2.5"
              stroke-linejoin="round"
              stroke-linecap="round"
            />
          </svg>
        </UiCard>
        <div class="sg__row">
          <UiButton>Comença ara</UiButton>
          <UiButton variant="dark">
            Saber-ne més
          </UiButton>
        </div>
      </div>
    </section>

    <section class="sg__section">
      <p class="eyebrow">
        08
      </p>
      <h2>Pàgina</h2>
      <p class="sg__lead">
        <code>UiPage</code>: contenidor de les pantalles amb la barra de navegació, centrat i de 1120 px com a màxim.
        La capçalera té el títol, igual que l'etiqueta de la barra, i una acció opcional a la dreta.
      </p>
      <div class="sg__frame">
        <UiPage title="Actius">
          <template #actions>
            <UiBadge>Preus simulats</UiBadge>
          </template>
          <UiCard padding="md">
            Contingut de la pàgina
          </UiCard>
        </UiPage>
      </div>
    </section>

    <section class="sg__section">
      <p class="eyebrow">
        09
      </p>
      <h2>Diàleg</h2>
      <p class="sg__lead">
        <code>UiDialog</code>: diàleg modal amb el fons fosc de <code>--tub-overlay</code>. Esc i "×" demanen tancar-lo, el
        focus queda a dins i, en tancar-se, torna al botó que l'ha obert. És la base del PIN i del detall d'una operació.
      </p>
      <div class="sg__row">
        <UiButton
          variant="secondary"
          @click="dialogOpen = true"
        >
          Obre el diàleg
        </UiButton>
      </div>
      <UiDialog
        :open="dialogOpen"
        title="Detall de l'operació"
        @close="dialogOpen = false"
      >
        <p>Contingut del diàleg.</p>
        <template #footer>
          <UiButton
            variant="secondary"
            @click="dialogOpen = false"
          >
            Tanca
          </UiButton>
        </template>
      </UiDialog>
    </section>

    <section class="sg__section">
      <p class="eyebrow">
        10
      </p>
      <h2>Carrusel</h2>
      <p class="sg__lead">
        <code>MarketFeed</code>: es desplaça de manera contínua (una targeta cada 6 segons) i s'atura amb el
        ratolí, el focus del teclat o "Atura". Amb moviment reduït no es mou sola: es desplaça a mà.
      </p>
      <MarketFeed
        :items="feedItems"
        label="Actualitat del mercat"
      >
        <template #item="{ item }">
          <div class="sg__feed-card">
            <UiBadge :variant="item.trend">
              {{ item.ticker }}
            </UiBadge>
            <strong>{{ item.title }}</strong>
          </div>
        </template>
      </MarketFeed>
    </section>

    <section class="sg__section">
      <p class="eyebrow">
        11
      </p>
      <h2>Pestanyes</h2>
      <p class="sg__lead">
        <code>UiTabs</code>: tria una opció d'una llista curta, com el tipus d'actiu o el rang d'un gràfic. Les fletxes,
        Inici i Fi canvien de pestanya.
      </p>
      <UiTabs
        v-model="tab"
        :options="tabOptions"
        label="Tipus d'actiu"
      />
    </section>
  </div>
</template>

<style scoped>
.sg {
  max-width: 920px;
  margin: 0 auto;
  padding: var(--tub-space-8) var(--tub-space-4) var(--tub-space-8);
  display: grid;
  gap: var(--tub-space-8);
}
.sg__head {
  display: grid;
  gap: var(--tub-space-3);
}
.sg__intro {
  color: var(--tub-text-muted);
  max-width: 560px;
}
code {
  font-family: var(--tub-font-mono);
  font-size: 0.85em;
  padding: 0.1em 0.4em;
  border-radius: 6px;
  background: var(--tub-surface-2);
  color: var(--tub-text-2);
}
.sg__section {
  display: grid;
  gap: var(--tub-space-4);
}
.sg__section h2 {
  font-size: var(--tub-text-xl);
  margin-top: calc(-1 * var(--tub-space-2));
}
.sg__group {
  display: grid;
  gap: var(--tub-space-2);
}
.sg__group-name {
  font-size: var(--tub-text-sm);
  font-weight: 600;
  color: var(--tub-text-2);
}
.sg__swatches {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: var(--tub-space-3);
}
.sg__swatch {
  display: flex;
  align-items: center;
  gap: var(--tub-space-2);
}
.sg__swatch code {
  background: transparent;
  padding: 0;
  color: var(--tub-text-muted);
}
.sg__chip {
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: 10px;
  box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.08);
}
.sg__type {
  display: grid;
  gap: var(--tub-space-3);
}
.sg__h1 {
  font-size: var(--tub-text-2xl);
  max-width: 560px;
}
.sg__lead {
  color: var(--tub-text-muted);
  max-width: 560px;
}
.sg__num {
  display: flex;
  align-items: center;
  gap: var(--tub-space-3);
  font-size: var(--tub-text-xl);
  font-weight: 700;
}
.sg__feed-card {
  display: grid;
  justify-items: start;
  gap: var(--tub-space-3);
}
.sg__row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tub-space-3);
  align-items: center;
}
.sg__frame {
  border: 1px dashed var(--tub-border);
  border-radius: var(--tub-radius-lg);
  background: var(--tub-bg);
}
.sg__card {
  max-width: 460px;
}
.sg__card-title {
  font-size: var(--tub-text-xl);
}
.sg__card-sub {
  color: var(--tub-text-muted);
  margin: var(--tub-space-1) 0 var(--tub-space-5);
}
.sg__file {
  margin-bottom: 1.1rem;
}
.sg__radio {
  margin-bottom: var(--tub-space-5);
}
.sg__alerts {
  max-width: 560px;
}
.sg__alerts > * {
  margin-bottom: var(--tub-space-3);
}
.sg__brand {
  display: grid;
  gap: var(--tub-space-5);
  padding: var(--tub-space-7) var(--tub-space-8);
  border-radius: var(--tub-radius-xl);
  background: var(--tub-gradient-brand);
  color: var(--tub-text-on-dark);
}
.sg__brand-title {
  font-size: var(--tub-text-2xl);
}
.sg__brand-lead {
  color: var(--tub-text-on-dark-muted);
  max-width: 520px;
}
.sg__brand code {
  background: var(--tub-surface-on-dark);
  color: var(--tub-text-on-dark);
}
.sg__glass {
  max-width: 420px;
}
.sg__glass-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: var(--tub-space-2);
}
.sg__glass-label {
  display: block;
  font-size: var(--tub-text-xs);
  color: var(--tub-text-on-dark-faint);
}
.sg__glass-value {
  font-size: 1.5rem;
}
.sg__chart {
  display: block;
  width: 100%;
  height: 80px;
}
@media (max-width: 640px) {
  .sg__brand {
    padding: var(--tub-space-5) var(--tub-space-4);
  }
}
</style>
