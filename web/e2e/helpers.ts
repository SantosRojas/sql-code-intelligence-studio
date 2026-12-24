import { expect, type Page } from '@playwright/test';

export interface E2eEnv {
  accessToken?: string;
  sqlHost?: string;
  sqlPort: string;
  sqlDatabase?: string;
  sqlUser?: string;
  sqlPassword?: string;
  sqlTrustCert: boolean;
  sqlObject: string;
}

export function getE2eEnv(): E2eEnv {
  return {
    accessToken: process.env.E2E_ACCESS_TOKEN?.trim() || undefined,
    sqlHost: process.env.E2E_SQL_HOST?.trim() || undefined,
    sqlPort: process.env.E2E_SQL_PORT?.trim() || '1433',
    sqlDatabase: process.env.E2E_SQL_DATABASE?.trim() || undefined,
    sqlUser: process.env.E2E_SQL_USER?.trim() || undefined,
    sqlPassword: process.env.E2E_SQL_PASSWORD?.trim() || undefined,
    sqlTrustCert: (process.env.E2E_SQL_TRUST_CERT ?? 'true').toLowerCase() !== 'false',
    sqlObject: process.env.E2E_SQL_OBJECT?.trim() || 'spUxFlowTest',
  };
}

export function hasSqlCredentials(env: E2eEnv): boolean {
  return Boolean(
    env.accessToken &&
      env.sqlHost &&
      env.sqlDatabase &&
      env.sqlUser &&
      env.sqlPassword,
  );
}

export function attachConsoleGuard(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
    }
  });
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  return errors;
}

export async function loginAndConnect(page: Page, env: E2eEnv): Promise<void> {
  if (!env.accessToken) {
    throw new Error('E2E_ACCESS_TOKEN is required for authenticated specs');
  }
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.login-card');
  await page.locator('#access-token').fill(env.accessToken);
  await page.getByRole('button', { name: /Acceder al Studio/ }).click();
  await page.waitForSelector('.app-shell', { timeout: 20_000 });

  if (env.sqlHost && env.sqlDatabase && env.sqlUser && env.sqlPassword) {
    const connInputs = page.locator('.connection-form input');
    await connInputs.nth(0).fill(env.sqlHost);
    await connInputs.nth(1).fill(env.sqlPort);
    await connInputs.nth(2).fill(env.sqlDatabase);
    await connInputs.nth(3).fill(env.sqlUser);
    await connInputs.nth(4).fill(env.sqlPassword);
    if (env.sqlTrustCert) {
      await connInputs.nth(5).check();
    } else {
      await connInputs.nth(5).uncheck();
    }
    await page.getByRole('button', { name: /Conectar a SQL Server/ }).click();
    await page.waitForSelector('.connected-card', { timeout: 25_000 });
    await page.waitForSelector('.object-item', { timeout: 25_000 });
  }
}

export async function openConfiguredObject(page: Page, env: E2eEnv): Promise<void> {
  await page.locator('.object-search input').fill(env.sqlObject);
  await page.locator('.object-search').press('Enter');
  const objectItem = page.locator('.object-item', { hasText: env.sqlObject }).first();
  await expect(objectItem).toBeVisible({ timeout: 20_000 });
  await objectItem.click();
  await page.waitForSelector('.monaco-editor', { timeout: 30_000 });
  await page.waitForFunction(() => document.querySelectorAll('.view-line').length >= 1, null, {
    timeout: 20_000,
  });
  await page.waitForSelector('.summary-status', { timeout: 20_000 });
}
