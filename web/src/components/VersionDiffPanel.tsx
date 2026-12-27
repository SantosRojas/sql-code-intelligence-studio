import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { AlertCircle, ArrowLeftRight, Check, FileCode2, RefreshCw } from 'lucide-react';
import { analyzeSql } from '../lib/api';
import { computeLineDiff, diffStats, summarizeAnalysisDiff } from '../lib/sqlDiff';
import type { AnalyzeResult } from '../lib/types';

interface Props {
  baseDefinition: string;
  baseAnalysis: AnalyzeResult | null;
  compatibilityLevel: number;
}

const MAX_FILE_BYTES = 1_000_000;

function readableError(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : 'No se pudo analizar la versión propuesta.';
}

export default function VersionDiffPanel({
  baseDefinition,
  baseAnalysis,
  compatibilityLevel,
}: Props) {
  const [candidate, setCandidate] = useState('');
  const [comparedCandidate, setComparedCandidate] = useState('');
  const [nextAnalysis, setNextAnalysis] = useState<AnalyzeResult | null>(null);
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const requestRef = useRef(0);

  useEffect(() => () => {
    requestRef.current += 1;
    abortRef.current?.abort();
  }, []);

  const runComparison = async () => {
    if (!candidate.trim()) {
      setError('Pega el código o carga un archivo .sql para comparar.');
      return;
    }
    abortRef.current?.abort();
    requestRef.current += 1;
    const requestId = requestRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setComparing(true);
    setError('');
    try {
      const result = await analyzeSql(candidate, compatibilityLevel, controller.signal);
      if (requestId !== requestRef.current) return;
      setNextAnalysis(result);
      setComparedCandidate(candidate);
    } catch (caught) {
      if (requestId === requestRef.current && !controller.signal.aborted) {
        setError(readableError(caught));
      }
    } finally {
      if (requestId === requestRef.current) {
        abortRef.current = null;
        setComparing(false);
      }
    }
  };

  const loadFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError('El archivo supera el tamaño máximo de 1 MB.');
      return;
    }
    try {
      const content = await file.text();
      setCandidate(content);
      setError('');
    } catch {
      setError('No se pudo leer el archivo seleccionado.');
    }
  };

  const rows = useMemo(
    () => (nextAnalysis ? computeLineDiff(baseDefinition, comparedCandidate) : []),
    [baseDefinition, comparedCandidate, nextAnalysis],
  );
  const stats = useMemo(() => diffStats(rows), [rows]);
  const summary = useMemo(
    () => (nextAnalysis ? summarizeAnalysisDiff(baseAnalysis, nextAnalysis) : null),
    [baseAnalysis, nextAnalysis],
  );

  return (
    <div className="dependencies-panel diff-panel">
      <div className="dependency-intro">
        <div>
          <h2>Comparar versiones</h2>
          <p>Contrasta el código activo con una versión propuesta: diferencias línea a línea, dependencias y hallazgos de calidad.</p>
        </div>
        <span>T-SQL {compatibilityLevel}</span>
      </div>

      <div className="diff-input-block">
        <label className="diff-input-label" htmlFor="version-diff-candidate">Versión propuesta (SQL)</label>
        <textarea
          id="version-diff-candidate"
          className="diff-textarea"
          value={candidate}
          onChange={(event) => setCandidate(event.target.value)}
          placeholder="Pega aquí la nueva versión del procedimiento, vista o función…"
          spellCheck={false}
        />
        <div className="diff-actions">
          <label className="secondary-action diff-file-button">
            <FileCode2 size={14} aria-hidden="true" />
            Cargar archivo .sql
            <input
              type="file"
              accept=".sql,text/plain"
              aria-label="Cargar archivo .sql"
              onChange={(event) => void loadFile(event)}
            />
          </label>
          <button
            type="button"
            className="secondary-action"
            onClick={() => {
              setCandidate(baseDefinition);
              setError('');
            }}
          >
            Usar versión actual
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => void runComparison()}
            disabled={comparing || !candidate.trim()}
          >
            {comparing ? <><RefreshCw size={14} className="spin" aria-hidden="true" /> Analizando…</> : <><ArrowLeftRight size={14} aria-hidden="true" /> Analizar y comparar</>}
          </button>
        </div>
        {error && <div className="diff-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> {error}</div>}
      </div>

      {nextAnalysis && summary && (
        <div className="diff-results">
          <div className="diff-summary-grid">
            <div className="diff-summary-card">
              <span>Líneas</span>
              <strong>+{stats.added} / -{stats.removed}</strong>
              <small>{stats.equal} sin cambios</small>
            </div>
            <div className="diff-summary-card">
              <span>Dependencias</span>
              <strong>+{summary.dependenciesAdded.length} / -{summary.dependenciesRemoved.length}</strong>
              <small>{nextAnalysis.dependencies.length} en la versión propuesta</small>
            </div>
            <div className="diff-summary-card">
              <span>Calidad</span>
              <strong>+{summary.qualityAdded.length} / -{summary.qualityRemoved.length}</strong>
              <small>{nextAnalysis.qualityFindings.length} hallazgos en total</small>
            </div>
            <div className="diff-summary-card">
              <span>Sintaxis</span>
              <strong>{nextAnalysis.isValid ? 'Válida' : `${nextAnalysis.diagnostics.length} diagnósticos`}</strong>
              <small>{summary.nodesDelta >= 0 ? `+${summary.nodesDelta}` : summary.nodesDelta} nodos de flujo</small>
            </div>
          </div>

          {(summary.dependenciesAdded.length > 0 || summary.dependenciesRemoved.length > 0) && (
            <section className="diff-section" aria-label="Cambios en dependencias">
              <h3>Dependencias</h3>
              <div className="diff-chips">
                {summary.dependenciesAdded.map((item) => (
                  <span className="diff-chip added" key={`add-${item.kind}-${item.name}`}><Check size={12} aria-hidden="true" /> + {item.name}</span>
                ))}
                {summary.dependenciesRemoved.map((item) => (
                  <span className="diff-chip removed" key={`del-${item.kind}-${item.name}`}><AlertCircle size={12} aria-hidden="true" /> - {item.name}</span>
                ))}
              </div>
            </section>
          )}

          {(summary.qualityAdded.length > 0 || summary.qualityRemoved.length > 0) && (
            <section className="diff-section" aria-label="Cambios en calidad">
              <h3>Hallazgos de calidad</h3>
              <div className="diff-chips">
                {summary.qualityAdded.map((item, index) => (
                  <span className="diff-chip added" key={`qadd-${item.code}-${index}`}>{item.code} · {item.message}</span>
                ))}
                {summary.qualityRemoved.map((item, index) => (
                  <span className="diff-chip removed" key={`qdel-${item.code}-${index}`}>{item.code} · {item.message}</span>
                ))}
              </div>
            </section>
          )}

          <section className="diff-section" aria-label="Diferencias línea a línea">
            <h3>Diferencias de código</h3>
            <div className="diff-viewer" role="table" aria-label="Diferencias línea a línea">
              {rows.map((row, index) => (
                <div className={`diff-row ${row.kind}`} role="row" key={`${row.kind}-${row.baseLine ?? 'x'}-${row.nextLine ?? 'x'}-${index}`}>
                  <span className="diff-line-number" aria-hidden="true">{row.baseLine ?? ''}</span>
                  <span className="diff-line-number" aria-hidden="true">{row.nextLine ?? ''}</span>
                  <span className="diff-marker" aria-hidden="true">{row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '}</span>
                  <code className="diff-line-text">{row.text || ' '}</code>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
