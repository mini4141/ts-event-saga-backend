import { expect, test } from '@playwright/test';
import { env } from './helpers';

test('log in through Keycloak, place orders and see them CONFIRMED', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Log in with Keycloak' }).click();
  await page.locator('#username').fill('demo');
  await page.locator('#password').fill(env('DEMO_PASSWORD'));
  await page.locator('#kc-login').click();
  await expect(page.locator('#who')).toContainText('demo');
  await page.getByRole('button', { name: 'Place 10 orders' }).click();
  await expect(page.locator('#orders tbody tr').first()).toBeVisible();
  await expect(page.locator('#orders tbody tr').first().locator('.pill')).toHaveText('CONFIRMED', { timeout: 30_000 });
  await expect(page.locator('#balanced')).toContainText('balanced');
});
