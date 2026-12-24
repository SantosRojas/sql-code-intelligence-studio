import { expect, test } from '@playwright/test';
import {
  attachConsoleGuard,
  getE2eEnv,
  hasSqlCredentials,
  loginAndConnect,
  openConfiguredObject,
} from './helpers';

test.describe('Workspace navigation, sidebar, and fullscreen', () => {
  test('collapses/expands sidebar with persistence and toggles fullscreen including Escape', async ({
    page,
  }) => {
    const env = getE2eEnv();
    test.skip(!hasSqlCredentials(env), 'Requires E2E_ACCESS_TOKEN and E2E_SQL_* credentials');

    const consoleErrors = attachConsoleGuard(page);
    await loginAndConnect(page, env);
    await expect(page.locator('.topbar .theme-toggle')).toHaveCount(1);
    await openConfiguredObject(page, env);

    // Sidebar collapse -> rail -> expand
    await page.locator('.sidebar-collapse').click();
    await expect(page.locator('.app-shell.sidebar-collapsed')).toBeVisible();
    await page.waitForFunction(
      () => localStorage.getItem('sql-intelligence.sidebar-collapsed') === '1',
    );
    const railWidth = await page.locator('.sidebar').evaluate((el) => el.getBoundingClientRect().width);
    expect(railWidth).toBeLessThanOrEqual(80);
    expect(await page.locator('.rail-button').count()).toBeGreaterThanOrEqual(3);

    await page.locator('.rail-brand').click();
    await page.waitForFunction(
      () => !document.querySelector('.app-shell')?.classList.contains('sidebar-collapsed'),
    );
    await page.waitForFunction(
      () => localStorage.getItem('sql-intelligence.sidebar-collapsed') === '0',
    );
    const expandedWidth = await page
      .locator('.sidebar')
      .evaluate((el) => el.getBoundingClientRect().width);
    expect(expandedWidth).toBeGreaterThanOrEqual(280);

    // Fullscreen toggle and Escape exit
    await page.getByRole('button', { name: 'Pantalla completa' }).click();
    await page.waitForFunction(() =>
      document.querySelector('.object-workspace')?.classList.contains('fullscreen-view'),
    );
    const fsBox = await page.locator('.object-workspace').boundingBox();
    expect(fsBox && fsBox.width >= 1435 && fsBox.height >= 895).toBe(true);

    await page.getByRole('button', { name: 'Salir de pantalla completa' }).click();
    await page.waitForFunction(
      () => !document.querySelector('.object-workspace')?.classList.contains('fullscreen-view'),
    );

    await page.getByRole('button', { name: 'Pantalla completa' }).click();
    await page.waitForFunction(() =>
      document.querySelector('.object-workspace')?.classList.contains('fullscreen-view'),
    );
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !document.querySelector('.object-workspace')?.classList.contains('fullscreen-view'),
    );

    expect(consoleErrors).toEqual([]);
  });
});
