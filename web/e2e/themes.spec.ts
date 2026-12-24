import { expect, test } from '@playwright/test';
import { attachConsoleGuard } from './helpers';

test.describe('Theme system @smoke', () => {
  test('defaults to system light, persists dark across reload, and follows prefers-color-scheme', async ({
    page,
  }) => {
    const consoleErrors = attachConsoleGuard(page);

    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.locator('.login-card')).toBeVisible();

    const initialTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    expect(initialTheme).toBe('light');
    await expect(page.locator('.login-theme .theme-toggle')).toHaveCount(1);

    await page.getByRole('button', { name: 'Tema oscuro' }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    expect(await page.evaluate(() => localStorage.getItem('sql-intelligence.theme'))).toBe('dark');
    await expect(page.getByRole('button', { name: 'Tema oscuro' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('.login-card')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(darkBg);

    await page.getByRole('button', { name: 'Tema del sistema' }).click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    expect(await page.evaluate(() => localStorage.getItem('sql-intelligence.theme'))).toBe(
      'system',
    );

    expect(consoleErrors).toEqual([]);
  });
});
