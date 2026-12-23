import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ErrorBoundary from './ErrorBoundary';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function ProblemChild({ shouldThrow, message = 'Fallo de renderizado' }: { shouldThrow: boolean; message?: string }) {
  if (shouldThrow) {
    throw new Error(message);
  }
  return <div>Contenido saludable</div>;
}

describe('ErrorBoundary', () => {
  it('renders children normally when no error is thrown', () => {
    render(
      <ErrorBoundary>
        <ProblemChild shouldThrow={false} />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Contenido saludable')).toBeTruthy();
  });

  it('catches render errors, renders an accessible Spanish recovery panel, and recovers on retry', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onError = vi.fn();
    const onReset = vi.fn();
    const { rerender } = render(
      <ErrorBoundary onError={onError} onReset={onReset}>
        <ProblemChild shouldThrow />
      </ErrorBoundary>,
    );

    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('aria-live')).toBe('assertive');
    expect(screen.getByText('Ocurrió un error inesperado')).toBeTruthy();
    expect(screen.getByText('Fallo de renderizado')).toBeTruthy();
    expect(onError).toHaveBeenCalledTimes(1);

    rerender(
      <ErrorBoundary onError={onError} onReset={onReset}>
        <ProblemChild shouldThrow={false} />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Reintentar/ }));

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Contenido saludable')).toBeTruthy();
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('invokes console.error fallback, uses default message on empty error, and triggers reload action', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReload = vi.fn();

    render(
      <ErrorBoundary onReload={onReload}>
        <ProblemChild shouldThrow message="" />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Se produjo un error inesperado en la interfaz.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Recargar aplicación' }));
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy).toHaveBeenCalled();
  });
});
