import { expect, test } from '@playwright/test';
import { attachConsoleGuard, getE2eEnv, hasSqlCredentials, loginAndConnect } from './helpers';

test.describe('Toast notifications', () => {
  test('renders accessible error feedback on rejected login @smoke', async ({ page }) => {
    await page.route('**/api/auth/check', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'UNAUTHORIZED',
          message: 'Token de acceso inválido o ausente.',
        }),
      }),
    );

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#access-token').fill('invalid-token-for-smoke-test');
    await page.getByRole('button', { name: /Acceder al Studio/ }).click();

    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('alert')).toContainText(/Token/i);
  });

  test('does not overlap topbar or statusbar on desktop and mobile viewports', async ({ page }) => {
    const env = getE2eEnv();
    test.skip(!hasSqlCredentials(env), 'Requires E2E_ACCESS_TOKEN and E2E_SQL_* credentials');

    const consoleErrors = attachConsoleGuard(page);
    await loginAndConnect(page, env);

    const toast = page.locator('.toast');
    await expect(toast).toBeVisible({ timeout: 15_000 });
    await expect(toast).toHaveAttribute('role', /status|alert/);
    await expect(toast).toHaveAttribute('aria-live', /polite|assertive/);

    const measure = () =>
      page.evaluate(() => {
        const rect = (selector: string) => {
          const el = document.querySelector(selector);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
        };
        const t = rect('.toast');
        const sb = rect('.statusbar');
        const tb = rect('.topbar');
        const overlaps = (
          a: { top: number; bottom: number; left: number; right: number } | null,
          b: { top: number; bottom: number; left: number; right: number } | null,
        ) => Boolean(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
        return {
          insideViewport: Boolean(
            t && t.left >= 0 && t.top >= 0 && t.right <= window.innerWidth && t.bottom <= window.innerHeight,
          ),
          overlapsStatusbar: overlaps(t, sb),
          overlapsTopbar: overlaps(t, tb),
        };
      });

    const desktop = await measure();
    expect(desktop.insideViewport).toBe(true);
    expect(desktop.overlapsStatusbar).toBe(false);
    expect(desktop.overlapsTopbar).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const mobile = await measure();
    expect(mobile.insideViewport).toBe(true);
    expect(mobile.overlapsStatusbar).toBe(false);
    expect(mobile.overlapsTopbar).toBe(false);

    expect(consoleErrors).toEqual([]);
  });
});
