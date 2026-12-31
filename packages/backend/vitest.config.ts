import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Keep unit/integration tests isolated from local .env files
  envDir: './src',
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
