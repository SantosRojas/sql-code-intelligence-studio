import { useEffect, useMemo, useRef } from 'react';
import Editor, { type EditorProps } from '@monaco-editor/react';
// Loaded lazily with the editor so the initial login/workspace bundle stays small.
import '../monaco';

export interface SqlEditorZoom {
  fontSize: number;
  lineHeight: number;
  onWheelZoom: (event: WheelEvent) => void;
  onZoomKeyDown: (event: KeyboardEvent) => void;
}

type SqlEditorProps = Omit<EditorProps, 'options'> & {
  zoom: SqlEditorZoom;
};

const BASE_EDITOR_OPTIONS = {
  readOnly: true,
  minimap: { enabled: false },
  fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
  wordWrap: 'on',
  scrollBeyondLastLine: false,
  automaticLayout: true,
  renderLineHighlight: 'all',
  contextmenu: true,
  folding: true,
  glyphMargin: false,
  smoothScrolling: true,
  // El zoom lo controla useEditorZoom en todo el contenedor, incluido el margen.
  mouseWheelZoom: false,
  padding: { top: 16, bottom: 20 },
  stickyScroll: { enabled: true },
} satisfies NonNullable<EditorProps['options']>;

export default function SqlEditor({ zoom, ...props }: SqlEditorProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const { fontSize, lineHeight, onWheelZoom, onZoomKeyDown } = zoom;

  const options = useMemo<EditorProps['options']>(
    () => ({
      ...BASE_EDITOR_OPTIONS,
      fontSize,
      lineHeight,
    }),
    [fontSize, lineHeight],
  );

  useEffect(() => {
    const node = shellRef.current;
    if (!node) return undefined;
    // Fase de captura: Monaco y su scrollbar pueden detener el wheel en burbuja.
    node.addEventListener('wheel', onWheelZoom, { passive: false, capture: true });
    node.addEventListener('keydown', onZoomKeyDown, true);
    return () => {
      node.removeEventListener('wheel', onWheelZoom, true);
      node.removeEventListener('keydown', onZoomKeyDown, true);
    };
  }, [onWheelZoom, onZoomKeyDown]);

  return (
    <div ref={shellRef} className="sql-editor-shell">
      <Editor {...props} options={options} />
    </div>
  );
}
