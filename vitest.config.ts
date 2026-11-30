import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^nanosheet\/configurator$/,
        replacement: path.resolve(__dirname, 'src/plugins/configurator/index.ts'),
      },
      {
        find: /^nanosheet\/exporter$/,
        replacement: path.resolve(__dirname, 'src/plugins/exporter/index.ts'),
      },
      {
        find: /^nanosheet\/react$/,
        replacement: path.resolve(__dirname, 'src/plugins/react/index.ts'),
      },
      {
        find: /^nanosheet$/,
        replacement: path.resolve(__dirname, 'src/index.ts'),
      },
    ],
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
