import { defineConfig } from '@playwright/test';

// BASE_URL is the local gateway or the cloud ingress. Reports go where REPORT_DIR points (a proof/ folder).
const reportDir = process.env.REPORT_DIR ?? 'playwright-report';
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.e2e\.ts/,
  timeout: 90_000,
  workers: 1,
  retries: 0,
  use: { baseURL: process.env.BASE_URL ?? 'http://localhost:18480', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  reporter: [
    ['list'],
    ['html', { outputFolder: `${reportDir}/playwright-report`, open: 'never' }],
    ['junit', { outputFile: `${reportDir}/playwright-junit.xml` }],
  ],
  outputDir: `${reportDir}/playwright-artifacts`,
});
