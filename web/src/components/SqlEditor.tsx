import Editor, { type EditorProps } from '@monaco-editor/react';
// Loaded lazily with the editor so the initial login/workspace bundle stays small.
import '../monaco';

export default function SqlEditor(props: EditorProps) {
  return <Editor {...props} />;
}
