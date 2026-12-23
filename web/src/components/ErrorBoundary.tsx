import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  onReset?: () => void;
  onReload?: () => void;
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Se produjo un error inesperado en la interfaz.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (this.props.onError) {
      this.props.onError(error, info);
      return;
    }
    console.error('ErrorBoundary capturó un error de renderizado:', error, info);
  }

  private readonly handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onReset?.();
  };

  private readonly handleReload = () => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="error-boundary-screen" role="alert" aria-live="assertive">
        <div className="error-boundary-card">
          <div className="error-boundary-icon" aria-hidden="true">
            <AlertCircle size={26} />
          </div>
          <div className="eyebrow">SQL CODE INTELLIGENCE</div>
          <h1>Ocurrió un error inesperado</h1>
          <p>
            La interfaz encontró un problema al renderizar el espacio de trabajo. Puedes reintentar
            o recargar la aplicación para continuar.
          </p>
          {this.state.errorMessage && (
            <div className="error-boundary-detail">{this.state.errorMessage}</div>
          )}
          <div className="error-boundary-actions">
            <button type="button" className="primary-button" onClick={this.handleReset}>
              <RefreshCw size={15} aria-hidden="true" /> Reintentar
            </button>
            <button type="button" className="secondary-action" onClick={this.handleReload}>
              Recargar aplicación
            </button>
          </div>
        </div>
      </main>
    );
  }
}
