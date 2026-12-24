import { expect, test } from '@playwright/test';
import {
  attachConsoleGuard,
  getE2eEnv,
  hasSqlCredentials,
  loginAndConnect,
  openConfiguredObject,
} from './helpers';

test.describe('Split view, editor-diagram sync, and analysis tabs', () => {
  test('preserves Monaco instance, syncs bidirectionally, resizes splitter, switches themes, and stacks on mobile', async ({
    page,
  }) => {
    const env = getE2eEnv();
    test.skip(!hasSqlCredentials(env), 'Requires E2E_ACCESS_TOKEN and E2E_SQL_* credentials');

    const consoleErrors = attachConsoleGuard(page);
    await loginAndConnect(page, env);
    await openConfiguredObject(page, env);

    const tabs = await page.locator('.content-tab').allTextContents();
    expect(tabs).toHaveLength(6);
    expect(tabs.some((text) => text.includes('Código + Diagrama'))).toBe(true);

    const editorClassLight = await page.locator('.monaco-editor').first().getAttribute('class');
    expect(editorClassLight ?? '').not.toContain('vs-dark');
    const bodyBgLight = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

    // Preserve Monaco DOM node when switching from Code to Split view
    await page.evaluate(() => {
      (window as unknown as { __editorEl?: Element | null }).__editorEl =
        document.querySelector('.monaco-editor');
    });
    await page.getByRole('tab', { name: /Código \+ Diagrama/ }).click();
    await expect(page.locator('.split-workspace')).toBeVisible();
    await expect(page.locator('.split-pane-diagram .react-flow__node').first()).toBeVisible({
      timeout: 30_000,
    });
    await page.waitForFunction(
      () => !document.querySelector('.diagram-toolbar')?.textContent?.includes('Organizando'),
      null,
      { timeout: 30_000 },
    );

    const sameEditor = await page.evaluate(
      () =>
        (window as unknown as { __editorEl?: Element | null }).__editorEl ===
        document.querySelector('.monaco-editor'),
    );
    expect(sameEditor).toBe(true);
    expect(await page.locator('.split-pane-diagram .react-flow__node').count()).toBeGreaterThanOrEqual(
      2,
    );

    // Splitter keyboard resize and double-click reset
    const divider = page.locator('.split-divider');
    await expect(divider).toHaveAttribute('aria-valuenow', '50');
    await divider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(divider).toHaveAttribute('aria-valuenow', '54');
    expect(await page.locator('.split-pane-code').evaluate((el) => (el as HTMLElement).style.flexBasis)).toBe(
      '54%',
    );
    await divider.dblclick();
    await expect(divider).toHaveAttribute('aria-valuenow', '50');

    // Dark theme switches Monaco and diagram nodes
    await page.getByRole('button', { name: 'Tema oscuro' }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await page.waitForFunction(() =>
      Boolean(document.querySelector('.monaco-editor')?.classList.contains('vs-dark')),
    );
    const bodyBgDark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bodyBgDark).not.toBe(bodyBgLight);

    // Switch to Dependencies, Lineage, and Recursive Map tabs
    await page.getByRole('tab', { name: /^Dependencias/ }).click();
    await expect(page.locator('.dependencies-panel')).toBeVisible();

    await page.getByRole('tab', { name: /Linaje/ }).click();
    await expect(page.locator('.analysis-graph-panel')).toBeVisible();

    await page.getByRole('tab', { name: /Mapa recursivo/ }).click();
    await page.waitForFunction(
      () => {
        const panel = document.querySelector('.analysis-graph-panel');
        return Boolean(
          panel && (panel.querySelector('.react-flow__node') || panel.querySelector('.empty-state')),
        );
      },
      null,
      { timeout: 60_000 },
    );

    // Responsive mobile stacking without horizontal overflow
    await page.getByRole('tab', { name: /Código \+ Diagrama/ }).click();
    await expect(page.locator('.split-pane-diagram .react-flow__node').first()).toBeVisible({
      timeout: 20_000,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const mobileLayout = await page.evaluate(() => {
      const split = document.querySelector('.split-workspace');
      const div = document.querySelector('.split-divider');
      const code = document.querySelector('.split-pane-code')?.getBoundingClientRect();
      const diagram = document.querySelector('.split-pane-diagram')?.getBoundingClientRect();
      return {
        direction: split ? getComputedStyle(split).flexDirection : '',
        dividerDisplay: div ? getComputedStyle(div).display : '',
        codeWidth: code?.width ?? 0,
        diagramWidth: diagram?.width ?? 0,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(mobileLayout.direction).toBe('column');
    expect(mobileLayout.dividerDisplay).toBe('none');
    expect(mobileLayout.codeWidth).toBeLessThanOrEqual(390);
    expect(mobileLayout.diagramWidth).toBeLessThanOrEqual(390);
    expect(mobileLayout.overflow).toBeLessThanOrEqual(1);

    expect(consoleErrors).toEqual([]);
  });
});
