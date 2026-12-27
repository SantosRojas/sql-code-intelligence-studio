import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QualityFinding } from '../lib/types';
import QualityPanel from './QualityPanel';

afterEach(cleanup);

const findings: QualityFinding[] = [
  {
    code: 'SQL001',
    severity: 'warning',
    category: 'estilo',
    message: 'Evita SELECT *; enumera solo las columnas necesarias.',
    line: 4,
    column: 8,
  },
  {
    code: 'SQL004',
    severity: 'info',
    category: 'rendimiento',
    message: 'Se declaró un cursor; evalúa una solución basada en conjuntos.',
    line: 12,
    column: 1,
  },
];

describe('QualityPanel', () => {
  it('renders an empty state when there are no findings', () => {
    render(<QualityPanel findings={[]} />);

    expect(screen.getByText('Sin hallazgos de calidad')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('summarizes severities and jumps to the selected line', () => {
    const onLineSelect = vi.fn();
    render(<QualityPanel findings={findings} onLineSelect={onLineSelect} />);

    expect(screen.getByText('1 advertencias · 1 sugerencias')).toBeTruthy();
    const rows = screen.getAllByRole('button');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('SQL001');
    expect(rows[0].textContent).toContain('estilo');
    expect(rows[0].textContent).toContain('Advertencia');
    expect(rows[0].textContent).toContain('L4:8');
    expect(rows[1].textContent).toContain('Sugerencia');
    expect(rows[1].textContent).toContain('SQL004');

    fireEvent.click(rows[0]);
    fireEvent.click(rows[1]);
    expect(onLineSelect).toHaveBeenNthCalledWith(1, 4);
    expect(onLineSelect).toHaveBeenNthCalledWith(2, 12);
  });

  it('does not fail when no line handler is provided', () => {
    render(<QualityPanel findings={[findings[0]]} />);

    expect(() => fireEvent.click(screen.getByRole('button'))).not.toThrow();
  });
});
