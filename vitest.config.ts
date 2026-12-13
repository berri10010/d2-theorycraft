import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
  resolve: {
    // Same alias as tsconfig.json, so tests can import the damage-profile adapter.
    alias: { 'weapon-system': path.resolve(__dirname, 'weapon-system/src/index.ts') },
  },
});
