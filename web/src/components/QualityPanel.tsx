import { AlertCircle, Info, ShieldCheck } from 'lucide-react';
import type { QualityFinding } from '../lib/types';

interface Props {
  findings: QualityFinding[];
  onLineSelect?: (line: number) => void;
}

export default function QualityPanel({ findings, onLineSelect }: Props) {
  if (findings.length === 0) {
    return (
      <div className="empty-state">
        <ShieldCheck size={28} />
        <strong>Sin hallazgos de calidad</strong>
        <span>Las reglas estáticas no detectaron patrones de riesgo en el análisis actual. Esto no reemplaza la revisión funcional ni las pruebas.</span>
      </div>
    );
  }

  const warnings = findings.filter((finding) => finding.severity === 'warning').length;
  const suggestions = findings.length - warnings;

  return (
    <div className="dependencies-panel quality-panel">
      <div className="dependency-intro">
        <div>
          <h2>Reglas de calidad T-SQL</h2>
          <p>Recomendaciones estáticas calculadas sobre el AST; revisa el contexto antes de cambiarlas.</p>
        </div>
        <span>{warnings} advertencias · {suggestions} sugerencias</span>
      </div>
      <div className="quality-list">
        {findings.map((finding, index) => {
          const isWarning = finding.severity === 'warning';
          return (
            <button
              type="button"
              key={`${finding.code}-${finding.line}-${finding.column}-${index}`}
              className="quality-row"
              onClick={() => onLineSelect?.(finding.line)}
            >
              <span className={`quality-severity ${isWarning ? 'warning' : 'info'}`}>
                {isWarning ? <AlertCircle size={14} aria-hidden="true" /> : <Info size={14} aria-hidden="true" />}
                {isWarning ? 'Advertencia' : 'Sugerencia'}
              </span>
              <span className="quality-copy">
                <strong>{finding.code} · {finding.category}</strong>
                <span>{finding.message}</span>
              </span>
              <small>L{finding.line}:{finding.column}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
}
