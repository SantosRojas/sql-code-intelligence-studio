import * as monaco from 'monaco-editor';
import { loader } from '@monaco-editor/react';
// monaco-editor >= 0.58 maps deep imports through its package "exports" field:
// 'monaco-editor/editor/editor.worker' resolves to ./esm/vs/editor/editor.worker.js.
// The legacy 'monaco-editor/esm/vs/...' prefix would double the path and fail resolution.
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';

interface MonacoWorkerHost {
  MonacoEnvironment: {
    getWorker: (_workerId: string, _label: string) => Worker;
  };
}

// Bundle Monaco and its worker locally. No CDN access is needed at runtime.
(globalThis as typeof globalThis & MonacoWorkerHost).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

// Studio themes keep the editor surfaces aligned with the app tokens.
monaco.editor.defineTheme('studio-light', {
  base: 'vs',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#ffffff',
    'editor.foreground': '#243044',
    'editorLineNumber.foreground': '#9aa6b6',
    'editorLineNumber.activeForeground': '#3978db',
    'editor.lineHighlightBackground': '#f3f7fd',
    'editor.selectionBackground': '#d3e3fb',
    'editorGutter.background': '#ffffff',
    'editorIndentGuide.background1': '#eef2f7',
    'scrollbarSlider.background': '#c9d4e3aa',
    'scrollbarSlider.hoverBackground': '#aebed3',
    'editorWidget.background': '#f7f9fc',
    'editorWidget.border': '#dbe3ee',
  },
});

monaco.editor.defineTheme('studio-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#0e1626',
    'editor.foreground': '#dbe4f2',
    'editorLineNumber.foreground': '#586883',
    'editorLineNumber.activeForeground': '#7eb0ff',
    'editor.lineHighlightBackground': '#162238',
    'editor.selectionBackground': '#2b4a78',
    'editorGutter.background': '#0e1626',
    'editorIndentGuide.background1': '#1c2a42',
    'scrollbarSlider.background': '#2c3d5a99',
    'scrollbarSlider.hoverBackground': '#3b5075',
    'editorWidget.background': '#131d30',
    'editorWidget.border': '#22304a',
  },
});

loader.config({ monaco });
