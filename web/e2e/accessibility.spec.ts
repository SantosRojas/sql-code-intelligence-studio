import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  attachConsoleGuard,
  getE2eEnv,
  hasSqlCredentials,
  loginAndConnect,
  openConfiguredObject,
} from './helpers';

function criticalOrSerious(violations: { impact?: string | null }[]) {
  return violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
}

test.describe('Accessibility (axe-core & WAI-ARIA)', () => {
  test('login screen has no critical or serious axe violations in light and dark themes @smoke', async ({
    page,
  }) => {
    const consoleErrors = attachConsoleGuard(page);

    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.locator('.login-card')).toBeVisible();

    const lightScan = await new AxeBuilder({ page }).analyze();
    expect(criticalOrSerious(lightScan.violations)).toEqual([]);

    await page.getByRole('button', { name: 'Tema oscuro' }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');

    const darkScan = await new AxeBuilder({ page }).analyze();
    expect(criticalOrSerious(darkScan.violations)).toEqual([]);

    expect(consoleErrors).toEqual([]);
  });

  test('authenticated workspace and WAI-ARIA tabs pass axe and keyboard navigation', async ({
    page,
  }) => {
    const env = getE2eEnv();
    test.skip(!hasSqlCredentials(env), 'Requires E2E_ACCESS_TOKEN and E2E_SQL_* credentials');

    const consoleErrors = attachConsoleGuard(page);
    await loginAndConnect(page, env);
    await openConfiguredObject(page, env);

    // WAI-ARIA tablist keyboard navigation (ArrowRight, Home, End)
    const firstTab = page.getByRole('tab').first();
    await firstTab.focus();
    await page.keyboard.press('ArrowRight');
    const secondTab = page.getByRole('tab').nth(1);
    await expect(secondTab).toHaveAttribute('aria-selected', 'true');
    await expect(secondTab).toBeFocused();

    await page.keyboard.press('End');
    const lastTab = page.getByRole('tab').last();
    await expect(lastTab).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('Home');
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');

    // Verify tabpanel linkage
    const controlsId = await firstTab.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();
    await expect(page.locator(`#${controlsId}[role="tabpanel"]`)).toBeVisible();

    // Exclude Monaco's internal hidden textarea/widgets from axe scan while auditing all app chrome.
    const workspaceScan = await new AxeBuilder({ page })
      .exclude('.monaco-editor')
      .exclude('.react-flow')
      .analyze();
    expect(criticalOrSerious(workspaceScan.violations)).toEqual([]);

    expect(consoleErrors).toEqual([]);
  });
});
