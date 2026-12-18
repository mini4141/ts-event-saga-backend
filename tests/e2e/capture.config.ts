import { defineConfig } from '@playwright/test';

// Screenshots for proof/ (scripts/capture-proof.sh). Not part of the test suite.
export default defineConfig({
  testDir: '.',
  testMatch: /screenshots\.capture\.ts/,
  timeout: 180_000,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: process.env.BASE_URL ?? 'http://localhost:18480', viewport: { width: 1440, height: 900 } },
});
