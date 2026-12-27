import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: [
        'src/lib/api.ts',
        'src/lib/diagramExport.ts',
        'src/lib/elkLayout.ts',
        'src/lib/flowSync.ts',
        'src/lib/preferences.ts',
        'src/lib/sqlDiff.ts',
        'src/lib/sqlMetadata.ts',
        'src/lib/theme.ts',
        'src/hooks/**/*.ts',
        'src/components/DiagramExportActions.tsx',
        'src/components/ErrorBoundary.tsx',
        'src/components/LocalSqlDialog.tsx',
        'src/components/QualityPanel.tsx',
        'src/components/ThemeToggle.tsx',
        'src/components/ToastBanner.tsx',
        'src/components/VersionDiffPanel.tsx',
        'src/components/WorkspaceTabs.tsx',
      ],
      exclude: ['src/**/*.test.{ts,tsx}'],
      thresholds: {
        statements: 90,
        branches: 90,
        functions: 90,
        lines: 90,
      },
    },
  },
});
