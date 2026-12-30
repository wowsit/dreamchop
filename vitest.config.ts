import { defineConfig } from 'vitest/config'

// Tests run in plain Node (no DOM, no Web Audio). Audio modules are mocked per test with vi.mock.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['src/test/setup.ts'],
  },
})
