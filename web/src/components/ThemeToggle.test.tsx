import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ThemeToggle from './ThemeToggle';

afterEach(cleanup);

describe('ThemeToggle', () => {
  it('renders an accessible group with three options and marks the active one', () => {
    render(<ThemeToggle value="dark" onChange={vi.fn()} />);

    expect(screen.getByRole('group', { name: 'Tema de la interfaz' })).toBeTruthy();
    const light = screen.getByRole('button', { name: 'Tema claro' });
    const dark = screen.getByRole('button', { name: 'Tema oscuro' });
    const system = screen.getByRole('button', { name: 'Tema del sistema' });

    expect(light.getAttribute('aria-pressed')).toBe('false');
    expect(dark.getAttribute('aria-pressed')).toBe('true');
    expect(system.getAttribute('aria-pressed')).toBe('false');
    expect(dark.className).toContain('active');
    expect(light.className).not.toContain('active');
  });

  it('notifies the selected preference when an option is clicked', () => {
    const onChange = vi.fn();
    render(<ThemeToggle value="dark" onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Tema claro' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tema del sistema' }));

    expect(onChange).toHaveBeenNthCalledWith(1, 'light');
    expect(onChange).toHaveBeenNthCalledWith(2, 'system');
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});
