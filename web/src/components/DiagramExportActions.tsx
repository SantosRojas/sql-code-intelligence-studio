import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Check, Copy } from 'lucide-react';
import { downloadTextFile, safeFileStem } from '../lib/diagramExport';

interface Props {
  mermaid: string;
  dot: string;
  baseName: string;
}

type ExportState = 'copied-mermaid' | 'copied-dot' | 'downloaded-mermaid' | 'downloaded-dot' | 'error' | null;

const MESSAGES: Record<Exclude<ExportState, null>, string> = {
  'copied-mermaid': 'Mermaid copiado al portapapeles.',
  'copied-dot': 'DOT copiado al portapapeles.',
  'downloaded-mermaid': 'Archivo .mmd descargado.',
  'downloaded-dot': 'Archivo .dot descargado.',
  error: 'No se pudo completar la exportación.',
};

export default function DiagramExportActions({ mermaid, dot, baseName }: Props) {
  const [state, setState] = useState<ExportState>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const announce = (next: Exclude<ExportState, null>) => {
    setState(next);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setState(null);
    }, 2400);
  };

  const copy = async (format: 'mermaid' | 'dot') => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(format === 'mermaid' ? mermaid : dot);
      announce(format === 'mermaid' ? 'copied-mermaid' : 'copied-dot');
    } catch {
      announce('error');
    }
  };

  const download = (format: 'mermaid' | 'dot') => {
    const extension = format === 'mermaid' ? 'mmd' : 'dot';
    const mime = format === 'mermaid' ? 'text/plain;charset=utf-8' : 'text/vnd.graphviz;charset=utf-8';
    const ok = downloadTextFile(`${safeFileStem(baseName)}.${extension}`, format === 'mermaid' ? mermaid : dot, mime);
    if (!ok) {
      announce('error');
      return;
    }
    announce(format === 'mermaid' ? 'downloaded-mermaid' : 'downloaded-dot');
  };

  return (
    <div className="diagram-export" role="group" aria-label="Exportar diagrama">
      <button type="button" onClick={() => void copy('mermaid')} title="Copiar diagrama en formato Mermaid">
        <Copy size={12} aria-hidden="true" /> Copiar Mermaid
      </button>
      <button type="button" onClick={() => download('mermaid')} title="Descargar diagrama como archivo .mmd">
        <ArrowDownToLine size={12} aria-hidden="true" /> .mmd
      </button>
      <button type="button" onClick={() => void copy('dot')} title="Copiar diagrama en formato Graphviz DOT">
        <Copy size={12} aria-hidden="true" /> Copiar DOT
      </button>
      <button type="button" onClick={() => download('dot')} title="Descargar diagrama como archivo .dot">
        <ArrowDownToLine size={12} aria-hidden="true" /> .dot
      </button>
      {state && (
        <span className={state === 'error' ? 'diagram-export-status error' : 'diagram-export-status'} role="status">
          {state.startsWith('copied') && <Check size={11} aria-hidden="true" />}
          {MESSAGES[state]}
        </span>
      )}
    </div>
  );
}
