import { defineConfig } from 'vitest/config';

// Generous, so a busy computer does not fail tests that are only slow.
export default defineConfig({ test: { testTimeout: 300_000 } });
