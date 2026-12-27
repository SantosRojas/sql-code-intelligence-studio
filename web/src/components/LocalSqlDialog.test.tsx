import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyzeResult } from '../lib/types';

const analyzeSql = vi.fn();
vi.mock('../lib/api', () => ({
  analyzeSql: (...args: unknown[]) => analyzeSql(...args),
  isApiError: (error: unknown) =>
    Boolean(error && typeof error === 'object' && 'code' in error),
}));

import LocalSqlDialog from './LocalSqlDialog';

const result = { isValid: true, nodes: [], edges: [], dependencies: [], diagnostics: [], notes: [], lineage: { nodes: [], edges: [] }, parserVersion: 'test', isFlowComplete: true } as unknown as AnalyzeResult;

function renderDialog(overrides: Partial<Parameters<typeof LocalSqlDialog>[0]> = {}) {
  const onClose = vi.fn();
  const onAnalyzed = vi.fn();
  const view = render(
    <LocalSqlDialog initialCompatibilityLevel={120} onClose={onClose} onAnalyzed={onAnalyzed} {...overrides} />,
  );
  return { onClose, onAnalyzed, ...view };
}

describe('LocalSqlDialog', () => {
  beforeEach(() => {
    analyzeSql.mockReset();
    document.body.innerHTML = '<div id="root"></div>';
  });

  afterEach(() => {
    cleanup();
  });

  it('moves focus inside, marks the app inert and restores focus on close', () => {
    const trigger = document.createElement('button');
    document.getElementById('root')!.appendChild(trigger);
    trigger.focus();
    const { unmount } = renderDialog();

    expect(document.activeElement).toBe(screen.getByLabelText('Código T-SQL'));
    expect(document.getElementById('root')!.hasAttribute('inert')).toBe(true);

    unmount();
    expect(document.getElementById('root')!.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('traps Tab focus inside the dialog and closes on Escape', () => {
    const { onClose } = renderDialog();
    const close = screen.getByRole('button', { name: 'Cerrar' });
    const submit = screen.getByRole('button', { name: /Analizar fuente local/ });

    fireEvent.change(screen.getByLabelText('Código T-SQL'), { target: { value: 'SELECT 1' } });
    expect((submit as HTMLButtonElement).disabled).toBe(false);

    close.focus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(submit);

    fireEvent.keyDown(submit, { key: 'Tab' });
    expect(document.activeElement).toBe(close);

    fireEvent.keyDown(close, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ignores Tab when there are no focusable controls', () => {
    renderDialog();
    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByLabelText('Código T-SQL'));
  });

  it('validates empty input and reports API errors', async () => {
    const { onAnalyzed } = renderDialog();
    const form = screen.getByRole('dialog');
    fireEvent.submit(form);
    expect(screen.getByRole('alert').textContent).toContain('pega el código T-SQL');
    expect(analyzeSql).not.toHaveBeenCalled();

    analyzeSql.mockRejectedValueOnce(new Error('Parser no disponible'));
    fireEvent.change(screen.getByLabelText('Código T-SQL'), { target: { value: 'SELECT 1' } });
    await act(async () => {
      fireEvent.submit(form);
      await Promise.resolve();
    });
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Parser no disponible');
    expect(onAnalyzed).not.toHaveBeenCalled();
  });

  it('submits with its own compatibility level and returns the analysis payload', async () => {
    analyzeSql.mockResolvedValueOnce(result);
    const { onAnalyzed } = renderDialog();
    fireEvent.change(screen.getByLabelText('Código T-SQL'), { target: { value: 'SELECT 1' } });
    fireEvent.change(screen.getByLabelText('Parser'), { target: { value: '150' } });

    await act(async () => {
      fireEvent.submit(screen.getByRole('dialog'));
      await Promise.resolve();
    });

    expect(analyzeSql).toHaveBeenCalledWith('SELECT 1', 150, expect.any(AbortSignal));
    expect(onAnalyzed).toHaveBeenCalledWith({
      sql: 'SELECT 1',
      fileName: '',
      result,
      compatibilityLevel: 150,
    });
  });

  it('loads a .sql file and aborts pending analysis when unmounted', async () => {
    const pending = new Promise<AnalyzeResult>(() => {});
    analyzeSql.mockReturnValueOnce(pending);
    const { onAnalyzed } = renderDialog();
    const input = screen.getByLabelText(/Archivo \.sql/) as HTMLInputElement;
    const file = new File(['CREATE VIEW dbo.v AS SELECT 1'], 'view.sql', { type: 'text/plain' });
    Object.defineProperty(file, 'text', { value: () => Promise.resolve('CREATE VIEW dbo.v AS SELECT 1') });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });

    await act(async () => {
      fireEvent.change(input);
      await Promise.resolve();
    });
    expect(screen.getByText(/Archivo seleccionado/).textContent).toContain('view.sql');
    expect((screen.getByLabelText('Código T-SQL') as HTMLTextAreaElement).value).toContain('CREATE VIEW');

    await act(async () => {
      fireEvent.submit(screen.getByRole('dialog'));
      await Promise.resolve();
    });
    expect(analyzeSql).toHaveBeenCalledTimes(1);
    const signal = analyzeSql.mock.calls[0][2] as AbortSignal;
    expect(signal.aborted).toBe(false);
    cleanup();
    expect(signal.aborted).toBe(true);
    expect(onAnalyzed).not.toHaveBeenCalled();
  });

  it('shows a readable error when the selected file cannot be read', async () => {
    renderDialog();
    const input = screen.getByLabelText(/Archivo \.sql/) as HTMLInputElement;
    const file = new File(['x'], 'broken.sql');
    Object.defineProperty(file, 'text', { value: () => Promise.reject(new Error('read failed')) });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });

    await act(async () => {
      fireEvent.change(input);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole('alert').textContent).toContain('No se pudo leer el archivo seleccionado.');
  });

  it('does not propagate results or errors after unmount', async () => {
    let rejectPending!: (error: unknown) => void;
    analyzeSql.mockReturnValueOnce(new Promise<AnalyzeResult>((_, reject) => { rejectPending = reject; }));
    const { onAnalyzed, unmount } = renderDialog();
    fireEvent.change(screen.getByLabelText('Código T-SQL'), { target: { value: 'SELECT 1' } });
    await act(async () => {
      fireEvent.submit(screen.getByRole('dialog'));
      await Promise.resolve();
    });
    unmount();
    await act(async () => {
      rejectPending(new Error('late failure'));
      await Promise.resolve();
    });
    expect(onAnalyzed).not.toHaveBeenCalled();
  });
});
