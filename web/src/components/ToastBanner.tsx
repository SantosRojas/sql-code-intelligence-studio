import { useCallback, useEffect, useRef, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Activity, AlertCircle, Check, X } from 'lucide-react';

export type NoticeType = 'success' | 'error' | 'info';

export interface Notice {
  type: NoticeType;
  message: string;
}

interface ToastBannerProps {
  notice: Notice | null;
  onDismiss: () => void;
}

export default function ToastBanner({ notice, onDismiss }: ToastBannerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!notice) {
      previousFocusRef.current = null;
      return;
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement && !containerRef.current?.contains(active)) {
      previousFocusRef.current = active;
    }
  }, [notice]);

  const handleButtonFocus = useCallback((event: ReactFocusEvent<HTMLButtonElement>) => {
    const related = event.relatedTarget;
    if (related instanceof HTMLElement && !containerRef.current?.contains(related)) {
      previousFocusRef.current = related;
    }
  }, []);

  const handleDismiss = useCallback(() => {
    const active = document.activeElement;
    const focusInsideToast = Boolean(active && containerRef.current?.contains(active));
    const restoreTarget = previousFocusRef.current;
    onDismiss();
    if (focusInsideToast && restoreTarget && restoreTarget.isConnected) {
      restoreTarget.focus();
    }
  }, [onDismiss]);

  const handleButtonKeyDown = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleDismiss();
    }
  }, [handleDismiss]);

  if (!notice) return null;

  const isError = notice.type === 'error';

  return (
    <div
      ref={containerRef}
      className={`toast ${notice.type}`}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      aria-atomic="true"
    >
      <span aria-hidden="true">
        {notice.type === 'success' ? (
          <Check size={16} />
        ) : isError ? (
          <AlertCircle size={16} />
        ) : (
          <Activity size={16} />
        )}
      </span>
      <p className="toast-message">{notice.message}</p>
      <button
        type="button"
        onClick={handleDismiss}
        onFocus={handleButtonFocus}
        onKeyDown={handleButtonKeyDown}
        aria-label="Cerrar notificación"
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
