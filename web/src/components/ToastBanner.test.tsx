import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ToastBanner from './ToastBanner';

afterEach(cleanup);

describe('ToastBanner', () => {
  it('renders nothing when notice is null', () => {
    const { container } = render(<ToastBanner notice={null} onDismiss={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it('uses role="alert" and assertive live region for error notices', () => {
    render(
      <ToastBanner
        notice={{ type: 'error', message: 'No se pudo conectar a SQL Server.' }}
        onDismiss={vi.fn()}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('aria-live')).toBe('assertive');
    expect(alert.getAttribute('aria-atomic')).toBe('true');
    expect(alert.textContent).toContain('No se pudo conectar a SQL Server.');
    expect(screen.getByRole('button', { name: 'Cerrar notificación' })).toBeTruthy();
  });

  it('uses role="status" and polite live region for success and info notices', () => {
    const { rerender } = render(
      <ToastBanner
        notice={{ type: 'success', message: 'Conexión establecida.' }}
        onDismiss={vi.fn()}
      />,
    );

    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-atomic')).toBe('true');
    expect(status.textContent).toContain('Conexión establecida.');

    rerender(
      <ToastBanner
        notice={{ type: 'info', message: 'Exploración cancelada.' }}
        onDismiss={vi.fn()}
      />,
    );

    const infoStatus = screen.getByRole('status');
    expect(infoStatus.getAttribute('aria-live')).toBe('polite');
    expect(infoStatus.textContent).toContain('Exploración cancelada.');
  });

  it('dismisses on close click or Escape and restores focus to the previously focused control', () => {
    const onDismiss = vi.fn();
    render(
      <div>
        <button type="button">Acción previa</button>
        <ToastBanner
          notice={{ type: 'error', message: 'Error de prueba.' }}
          onDismiss={onDismiss}
        />
      </div>,
    );

    const trigger = screen.getByRole('button', { name: 'Acción previa' });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const closeButton = screen.getByRole('button', { name: 'Cerrar notificación' });
    fireEvent.focus(closeButton, { relatedTarget: trigger });
    closeButton.focus();
    fireEvent.click(closeButton);

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);

    fireEvent.focus(closeButton, { relatedTarget: trigger });
    closeButton.focus();
    fireEvent.keyDown(closeButton, { key: 'Escape' });

    expect(onDismiss).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(trigger);
  });
});
