import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const downloadTextFile = vi.fn();
vi.mock('../lib/diagramExport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/diagramExport')>();
  return {
    ...actual,
    downloadTextFile: (...args: unknown[]) => downloadTextFile(...args),
  };
});

import DiagramExportActions from './DiagramExportActions';

const writeText = vi.fn();

beforeEach(() => {
  downloadTextFile.mockReset();
  writeText.mockReset();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
});

afterEach(cleanup);

describe('DiagramExportActions', () => {
  it('copies Mermaid and DOT diagrams to the clipboard and confirms status', async () => {
    writeText.mockResolvedValue(undefined);

    render(<DiagramExportActions mermaid="flowchart TD" dot="digraph g {}" baseName="flujo sql" />);

    fireEvent.click(screen.getByRole('button', { name: /Copiar Mermaid/ }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Mermaid copiado'));
    expect(writeText).toHaveBeenNthCalledWith(1, 'flowchart TD');

    fireEvent.click(screen.getByRole('button', { name: /Copiar DOT/ }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('DOT copiado'));
    expect(writeText).toHaveBeenNthCalledWith(2, 'digraph g {}');
  });

  it('reports clipboard failures without throwing', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));

    render(<DiagramExportActions mermaid="flowchart TD" dot="digraph g {}" baseName="flujo" />);

    fireEvent.click(screen.getByRole('button', { name: /Copiar Mermaid/ }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('No se pudo'));
  });

  it('downloads Mermaid and DOT files with sanitized names', () => {
    downloadTextFile.mockReturnValue(true);

    render(<DiagramExportActions mermaid="flowchart TD" dot="digraph g {}" baseName="dbo.sp Ventas" />);

    fireEvent.click(screen.getByRole('button', { name: '.mmd' }));
    expect(downloadTextFile).toHaveBeenCalledWith('dbo.sp-Ventas.mmd', 'flowchart TD', 'text/plain;charset=utf-8');
    expect(screen.getByRole('status').textContent).toContain('.mmd descargado');

    fireEvent.click(screen.getByRole('button', { name: '.dot' }));
    expect(downloadTextFile).toHaveBeenCalledWith('dbo.sp-Ventas.dot', 'digraph g {}', 'text/vnd.graphviz;charset=utf-8');
    expect(screen.getByRole('status').textContent).toContain('.dot descargado');
  });

  it('announces an error when downloading is unavailable', () => {
    downloadTextFile.mockReturnValue(false);

    render(<DiagramExportActions mermaid="flowchart TD" dot="digraph g {}" baseName="flujo" />);

    fireEvent.click(screen.getByRole('button', { name: '.mmd' }));
    expect(screen.getByRole('status').textContent).toContain('No se pudo');
  });
});
