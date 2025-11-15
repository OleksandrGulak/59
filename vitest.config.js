import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    transformMode: {
      web: [/\.[jt]sx?$/] // трансформувати JS/TS через Babel
    }
  },
  esbuild: false // ❗ Вимикаємо esbuild, щоб використовувався Babel
});
