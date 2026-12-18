import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { env } from './helpers';

// SHOT_DIR: target folder. SHOT_SET: "local" (phase 1 names) or "cloud" (phase 2 names).
const dir = env('SHOT_DIR');
const cloud = process.env.SHOT_SET === 'cloud';
const shot = (name: string) => join(dir, name);

test('admin page screenshots', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Log in with Keycloak' }).click();
  await page.locator('#username').waitFor();
  if (!cloud) await page.screenshot({ path: shot('04-keycloak-login.png') });
  await page.locator('#username').fill('demo');
  await page.locator('#password').fill(env('DEMO_PASSWORD'));
  await page.locator('#kc-login').click();
  await expect(page.locator('#who')).toContainText('demo');

  await page.getByRole('button', { name: 'Place 10 orders' }).click();
  await expect(page.locator('#msg')).toContainText('updated', { timeout: 30_000 });
  await page.getByRole('button', { name: /declining card/ }).click();
  await page.waitForTimeout(8000);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('#orders tbody tr').first().locator('.pill')).toHaveText(/CONFIRMED|CANCELLED/, { timeout: 30_000 });
  await page.locator('#orders tbody tr', { hasText: 'CANCELLED' }).first().click();
  await expect(page.locator('#timeline li').filter({ hasText: 'RELEASE_HOLD' })).toBeVisible();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: shot(cloud ? '01-cloud-admin-orders.png' : '01-admin-orders.png'), fullPage: true });
  if (!cloud) await page.locator('#timeline-panel').screenshot({ path: shot('02-saga-timeline.png') });
  await expect(page.locator('#steps tbody tr').first()).toBeVisible();
  await page.locator('#analytics-panel').screenshot({ path: shot(cloud ? '02-cloud-saga-analytics.png' : '03-saga-analytics.png') });
});

test('CI run page', async ({ page }) => {
  test.skip(cloud || !process.env.CI_URL, 'local only, needs CI_URL');
  await page.goto(process.env.CI_URL!);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.screenshot({ path: shot('05-ci.png') });
});
