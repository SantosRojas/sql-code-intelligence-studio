import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, ChevronDown, Code2, FileCode2, X } from 'lucide-react';
import { analyzeSql, isApiError } from '../lib/api';
import { COMPATIBILITY_OPTIONS } from '../lib/sqlMetadata';
import type { AnalyzeResult } from '../lib/types';

export interface LocalSqlAnalysisPayload {
  sql: string;
  fileName: string;
  result: AnalyzeResult;
  compatibilityLevel: number;
}

interface LocalSqlDialogProps {
  initialCompatibilityLevel: number;
  onClose: () => void;
  onAnalyzed: (payload: LocalSqlAnalysisPayload) => void;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function errorMessageOrFallback(error: unknown, fallback: string): string {
  if (isApiError(error) && error.isAborted) return '';
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Modal for analyzing local T-SQL without SQL Server. It owns its text/file/parser state so
 * typing does not re-render the workspace, traps focus while open, and restores focus on close.
 */
export default function LocalSqlDialog({
  initialCompatibilityLevel,
  onClose,
  onAnalyzed,
}: LocalSqlDialogProps) {
  const [sql, setSql] = useState('');
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [compatibilityLevel, setCompatibilityLevel] = useState(initialCompatibilityLevel);
  const dialogRef = useRef<HTMLFormElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const analyzingRef = useRef(analyzing);
  const onCloseRef = useRef(onClose);
  const onAnalyzedRef = useRef(onAnalyzed);
  analyzingRef.current = analyzing;
  onCloseRef.current = onClose;
  onAnalyzedRef.current = onAnalyzed;

  useEffect(() => {
    mountedRef.current = true;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const appRoot = document.getElementById('root');
    appRoot?.setAttribute('inert', '');
    // Move focus inside the dialog immediately for keyboard and screen-reader users.
    const preferred = textareaRef.current;
    if (preferred) {
      preferred.focus();
    } else {
      dialogRef.current?.focus();
    }
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      appRoot?.removeAttribute('inert');
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!analyzingRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === dialogRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const input = event.target;
    setError('');
    try {
      const text = await file.text();
      if (!mountedRef.current) return;
      setSql(text);
      setFileName(file.name);
    } catch {
      if (mountedRef.current) setError('No se pudo leer el archivo seleccionado.');
    } finally {
      // Allow re-selecting the same file after editing or a failed read.
      input.value = '';
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!sql.trim()) {
      setError('Selecciona un archivo .sql o pega el código T-SQL a analizar.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAnalyzing(true);
    setError('');
    try {
      const result = await analyzeSql(sql, compatibilityLevel, controller.signal);
      if (!mountedRef.current || controller.signal.aborted) return;
      onAnalyzedRef.current({ sql, fileName, result, compatibilityLevel });
    } catch (caught) {
      if (!mountedRef.current || controller.signal.aborted) return;
      setError(errorMessageOrFallback(caught, 'No se pudo analizar la fuente local.'));
    } finally {
      if (mountedRef.current && abortRef.current === controller) {
        abortRef.current = null;
        setAnalyzing(false);
      }
    }
  };

  const dialog = (
    <div className="modal-backdrop" role="presentation">
      <form
        ref={dialogRef}
        className="local-source-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="local-sql-dialog-title"
        tabIndex={-1}
        onSubmit={(event) => void handleSubmit(event)}
      >
        <div className="local-source-header">
          <div>
            <div className="eyebrow">ANÁLISIS SIN SQL SERVER</div>
            <h2 id="local-sql-dialog-title">Analizar fuente SQL local</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <p className="local-source-hint">Abre un archivo <code>.sql</code> o pega el T-SQL. Se envía solo a <code>/api/analyze</code>; no se consulta SQL Server y el texto no se guarda en el servidor.</p>
        <label className="local-source-file">
          <span><FileCode2 size={15} aria-hidden="true" /> Archivo .sql</span>
          <input type="file" accept=".sql,.txt,text/plain,application/sql" onChange={(event) => void handleFile(event)} />
        </label>
        {fileName && <div className="local-source-filename">Archivo seleccionado: <strong>{fileName}</strong></div>}
        <label className="local-source-text-label" htmlFor="local-sql-text">Código T-SQL</label>
        <textarea
          ref={textareaRef}
          id="local-sql-text"
          className="local-source-text"
          value={sql}
          onChange={(event) => setSql(event.target.value)}
          placeholder="CREATE PROCEDURE dbo.demo AS ..."
          rows={12}
          spellCheck={false}
        />
        <div className="local-source-meta">
          <label className="compat-select"><span>Parser</span><select value={compatibilityLevel} onChange={(event) => setCompatibilityLevel(Number(event.target.value))}>{COMPATIBILITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><ChevronDown size={13} /></label>
          <span>{sql.length.toLocaleString('es')} caracteres</span>
        </div>
        {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
        <div className="local-source-actions">
          <button type="button" className="secondary-button" onClick={onClose} disabled={analyzing}>Cancelar</button>
          <button type="submit" className="primary-button" disabled={analyzing || !sql.trim()}>{analyzing ? <><span className="spinner" /> Analizando…</> : <><Code2 size={15} /> Analizar fuente local</>}</button>
        </div>
      </form>
    </div>
  );

  return createPortal(dialog, document.body);
}
