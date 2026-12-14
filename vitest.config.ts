import { defineConfig } from 'vitest/config';

// Unit tests for pure renderer modules (no DOM, no Tauri runtime).
export default defineConfig({
  test: {
    include: ['app/**/*.test.ts'],
    environment: 'node',
  },
});
