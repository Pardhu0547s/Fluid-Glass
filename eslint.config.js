// ESLint for Fluid Glass: the recommended rules with the globals GJS and
// GNOME Shell provide. Run with `npx eslint fluid-glass tests` (tests/run-all.sh does).
import js from '@eslint/js';
import globals from 'globals';
import stylistic from '@stylistic/eslint-plugin';

const gjs = {
    ARGV: 'readonly',
    global: 'readonly',
    globalThis: 'readonly',
    imports: 'readonly',
    log: 'readonly',
    logError: 'readonly',
    print: 'readonly',
    printerr: 'readonly',
    console: 'readonly',
    TextDecoder: 'readonly',
    TextEncoder: 'readonly',
    setTimeout: 'readonly',
    clearTimeout: 'readonly',
    setInterval: 'readonly',
    clearInterval: 'readonly',
};

export default [
    {ignores: ['node_modules/', 'dist/', 'themes/', 'vendor/']},
    js.configs.recommended,
    {
        files: ['fluid-glass/**/*.js', 'tests/**/*.js'],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: {...globals.es2024, ...gjs},
        },
        plugins: {'@stylistic': stylistic},
        rules: {
            // One indentation everywhere (TD-14): 4 spaces, case labels indented.
            '@stylistic/indent': ['error', 4, {SwitchCase: 1, ignoredNodes: ['ConditionalExpression']}],
            // camelCase for variables and functions (TD-14); property names stay
            // free, since many come from GSettings keys or GNOME APIs.
            camelcase: ['error', {properties: 'never', ignoreDestructuring: false, ignoreImports: false}],
            // Unused parameters are normal (signal handlers); unused variables
            // starting with _ are deliberate.
            'no-unused-vars': ['error', {args: 'none', varsIgnorePattern: '^_', caughtErrors: 'none'}],
            // Off: all 19 hits (reviewed 2026-12-15) were defaults that every
            // branch then overwrites; none was a bug.
            'no-useless-assignment': 'off',
        },
    },
    {
        // Node scripts used by the tests.
        files: ['tests/**/*.mjs'],
        languageOptions: {sourceType: 'module', globals: globals.node},
    },
    {
        files: ['eslint.config.js'],
        languageOptions: {sourceType: 'module', globals: globals.node},
    },
];
