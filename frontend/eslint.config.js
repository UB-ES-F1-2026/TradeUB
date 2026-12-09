import js from '@eslint/js';
import globals from 'globals';
import pluginVue from 'eslint-plugin-vue';

export default [
    // Fitxers generats: no es revisen
    { ignores: ['dist/**', 'coverage/**', 'playwright-report/**', 'test-results/**'] },
    // Regles base de JavaScript (variables no definides o sense fer servir, codi inabastable...)
    js.configs.recommended,
    ...pluginVue.configs['flat/recommended'],
    {
        languageOptions: { globals: globals.browser },
    },
    // Configuració i scripts que s'executen amb Node
    {
        files: ['*.config.js', 'e2e/**'],
        languageOptions: { globals: globals.node },
    },
    // Vitest amb globals: true
    {
        files: ['src/tests/**'],
        languageOptions: { globals: globals.vitest },
    },
];
