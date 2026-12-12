---
name: tradeub-ui
description: Aplica el sistema visual de TradeUB quan es modifica una vista, component, formulari, alerta, color o marca.
---

---
name: tradeub-ui
description: Sistema de disseny del frontend de TradeUB (Vue 3 + Vite). Usa-la quan es modifiqui una vista, component, formulari, alerta, color o marca.
---

# /tradeub-ui — estil unificat del frontend

Tot el frontend ha de tenir el mateix aspecte sense que cada vista reinventi
colors i mides. Aquesta skill explica la font de veritat visual i com
modificar-la.

## On viu cada cosa

| Què | Fitxer | Regla |
|---|---|---|
| Colors, tipografia, espais, radis, ombres | `frontend/src/styles/tokens.css` | Variables CSS `--tub-*`; únic lloc amb valors hex |
| Reset i estils globals | `frontend/src/styles/base.css` | Només consumeix tokens |
| Components base | `frontend/src/components/ui/` | `UiButton`, `UiInput`, `UiSelect`, `UiFileInput`, `UiCheckbox`, `UiCard`, `UiAlert`, `UiBadge`, `UiLogo`, `UiRadioGroup`, `UiPage`, `UiDialog`, `UiTabs` |
| Mostra visual | `frontend/src/views/StyleguideView.vue` | Ruta `/ui` |

## Regles

1. No hardcodegis colors a les vistes. Si falta un color, afegeix un token
   semàntic `--tub-*` a `tokens.css`.
2. Abans de crear un botó, input, card o alerta, usa el component `Ui*`
   existent. Si no cobreix el cas, amplia'l amb una prop o variant.
3. Els estils scoped de les vistes són només per layout. Colors, radis i mides
   de text venen dels tokens.
4. Usa Inter, `.tabular`, `.eyebrow` i `.tub-on-dark` quan correspongui.
5. Accions, links i focus usen `--tub-primary*`; pujades, èxit i gràfiques
   usen `--tub-green*`; errors i baixades usen `--tub-danger*`. Sobre fons de
   marca, pujades amb `--tub-green-light` i baixades amb `--tub-danger-light`.
   Les categories dels gràfics usen `--tub-chart-1` (Accions), `--tub-chart-2`
   (ETF) i `--tub-chart-3` (Cripto); no s'hi fa servir el verd.
6. L'idioma de la UI és el català.
7. Les vistes han de funcionar a 900 px i menys.
8. Les pantalles amb la barra de navegació fan servir `UiPage` com a contenidor: no es
   defineix cap amplada ni marge de pàgina a la vista.

## API dels components

```vue
<UiButton variant="primary|secondary|ghost|dark" size="sm|md|lg" type="submit" :loading="bool" :disabled="bool" block>Text</UiButton>

<UiInput v-model="email" label="Correu electrònic" type="email" autocomplete="email"
         placeholder="nom@exemple.com" :error="errors.email" hint="Opcional" />

<UiSelect v-model="country" label="País de residència fiscal" placeholder="Selecciona un país"
          :options="[{ value: 'ES', label: 'Espanya' }]" :error="errors.country" hint="Opcional" />

<!-- Emet el File a "change"; el pare el valida i passa el nom a file-name. El slot és per a una previsualització -->
<UiFileInput label="Selecciona una imatge" accept=".jpg,.png" :file-name="file?.name"
             :error="errors.file" hint="JPG o PNG." @change="onFile"><img :src="preview"></UiFileInput>
<UiCheckbox v-model="accepted" label="Accepto els termes i condicions" :disabled="bool"
            :error="errors.terms" hint="Opcional" />  <!-- o el text de l'etiqueta al slot per defecte -->

<UiCard variant="default|glass" padding="sm|md|lg">...</UiCard>
<UiAlert variant="info|success|warning|error">Missatge</UiAlert>
<!-- warning: estat "Pendent" de les ordres (US6.6); success i danger, "Executada" i "Rebutjada" -->
<UiBadge variant="neutral|success|danger|info|warning|on-dark">+4,82 %</UiBadge>
<UiLogo to="/" size="sm|md|lg" :mark-only="bool" />

<!-- Resposta tancada (una sola opció). Si va dins d'un <fieldset> amb <legend>, no cal label.
     variant="segmented": les opcions en una sola peça, per triar un mode curt com Import (€) / Unitats (US14.1) -->
<UiRadioGroup v-model="resposta" name="pregunta-1" label="Nom accessible del grup" variant="default|segmented"
              :options="[{ id: 'a', label: 'Opció A' }, { id: 'b', label: 'Opció B' }]" />

<!-- Contenidor de les pantalles amb barra: centrat, 1120 px com a màxim. El títol és el de la barra.
     Acció opcional a la dreta; si el títol no és un text fix, es passa pel slot "title" -->
<UiPage title="Actius">
  <template #actions><UiBadge>Preus simulats</UiBadge></template>
  ...
</UiPage>

<!-- Diàleg modal (<dialog> amb showModal). Esc i "×" emeten close: el pare posa open a false.
     size="sm" (uns 420 px, PIN) | "md" (uns 480 px, detall). Mai dos diàlegs alhora -->
<UiDialog :open="obert" title="Detall de l'operació" size="md" :closable="true" @close="obert = false">
  ...
  <template #footer><UiButton variant="secondary" @click="obert = false">Tanca</UiButton></template>
</UiDialog>

<!-- Pestanyes subratllades: role="tablist", fletxes, Inici i Fi. controls = id del panell que canvia -->
<UiTabs v-model="tipus" label="Tipus d'actiu" controls="resultats"
        :options="[{ value: 'tots', label: 'Tots' }, { value: 'etf', label: 'ETF' }]" />

<!-- Cinta de targetes (components/MarketFeed.vue, no és un Ui*): el contingut va al slot "item".
     Es desplaça de manera contínua (seconds-per-card); s'atura amb el ratolí, el focus del teclat o "Atura";
     amb moviment reduït no es mou sola i es desplaça a mà -->
<MarketFeed :items="[{ id: 1, ... }]" label="Actualitat del mercat" :seconds-per-card="6">
  <template #item="{ item }">...</template>
</MarketFeed>

<!-- Gràfic de línia (components/PriceChart.vue, no és un Ui*; fa servir Chart.js). No demana dades: rep els
     punts [{ at, price }], la referència (línia discontínua) i els formats del tooltip. Els colors es llegeixen
     dels tokens amb getComputedStyle; no s'hi posen hex. Sense animació, alçada fixa (18rem, 13rem a 900 px) -->
<PriceChart :points="punts" :reference-price="200" trend="up" label="Preu d'Apple Inc. · 1 dia"
            :format-title="(at) => ..." :format-value="formatPrice" />
```

## Com canviar l'estil de tota l'app

- Per canviar un color o mida global, edita només `tokens.css`.
- Per canviar un component compartit, edita `frontend/src/components/ui/`.
- Per afegir un component, usa el prefix `Ui`, classes BEM, tokens CSS,
  exporta'l a `components/ui/index.js` i afegeix-lo a `/ui`.
- Els canvis grans de tema o de components compartits requereixen una branca,
  revisió visual i PR cap a `develop`.

## Procediment abans d'editar frontend

1. Llegeix aquesta skill, `tokens.css` i `components/ui/index.js`.
2. Construeix la vista amb components `Ui*` i tokens.
3. Si afegeixes tokens o components, actualitza aquesta skill i `/ui`.
4. No introdueixis Tailwind, Vuetify ni cap llibreria visual nova sense acord
   explícit de l'equip.
