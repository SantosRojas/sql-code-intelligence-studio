import * as monaco from 'monaco-editor/editor/editor.api';
import { loader } from '@monaco-editor/react';
// monaco-editor >= 0.58 maps deep imports through its package "exports" field:
// 'monaco-editor/editor/editor.worker' resolves to ./esm/vs/editor/editor.worker.js.
// The legacy 'monaco-editor/esm/vs/...' prefix would double the path and fail resolution.
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
// Load only the SQL grammar instead of the full monaco-editor barrel (all languages).
import 'monaco-editor/languages/definitions/sql/register';
// Register only the editor contributions the read-only SQL viewer actually uses.
import 'monaco-editor/editor/browser/coreCommands';
import 'monaco-editor/editor/common/standaloneStrings';
import 'monaco-editor/features/find/register';
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching';
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard';
import 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu';
import 'monaco-editor/editor/contrib/cursorUndo/browser/cursorUndo';
import 'monaco-editor/editor/contrib/find/browser/findController';
import 'monaco-editor/editor/contrib/folding/browser/folding';
import 'monaco-editor/editor/contrib/lineSelection/browser/lineSelection';
import 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations';
import 'monaco-editor/editor/contrib/multicursor/browser/multicursor';
import 'monaco-editor/editor/contrib/readOnlyMessage/browser/contribution';
import 'monaco-editor/editor/contrib/smartSelect/browser/smartSelect';
import 'monaco-editor/editor/contrib/stickyScroll/browser/stickyScrollContribution';
import 'monaco-editor/editor/contrib/tokenization/browser/tokenization';
import 'monaco-editor/editor/contrib/wordHighlighter/browser/wordHighlighter';
import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations';
import 'monaco-editor/editor/contrib/wordPartOperations/browser/wordPartOperations';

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
