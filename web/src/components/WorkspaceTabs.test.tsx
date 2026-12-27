import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import WorkspaceTabs, {
  workspacePanelId,
  workspaceTabId,
  type TabKey,
} from './WorkspaceTabs';

afterEach(cleanup);

function Harness({ initialTab = 'code' }: { initialTab?: TabKey }) {
  const [activeTab, setActiveTab] = useState<TabKey>(initialTab);
  return (
    <div>
      <WorkspaceTabs
        activeTab={activeTab}
        counts={{ nodes: 12, dependencies: 4, lineageEdges: 3, qualityFindings: 2 }}
        onSelectTab={setActiveTab}
      />
      <div
        role="tabpanel"
        id={workspacePanelId(activeTab)}
        aria-labelledby={workspaceTabId(activeTab)}
      >
        Contenido {activeTab}
      </div>
    </div>
  );
}

describe('WorkspaceTabs', () => {
  it('exposes complete WAI-ARIA tablist, tab, and tabpanel relationships with roving tabIndex', () => {
    render(<Harness initialTab="code" />);

    expect(screen.getByRole('tablist', { name: 'Vistas del objeto' })).toBeTruthy();
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(8);

    const expectedKeys: TabKey[] = [
      'code',
      'split',
      'diagram',
      'dependencies',
      'dependency-map',
      'lineage',
      'quality',
      'diff',
    ];

    expectedKeys.forEach((key, index) => {
      const tab = tabs[index];
      expect(tab.id).toBe(`tab-${key}`);
      expect(tab.getAttribute('aria-controls')).toBe(`panel-${key}`);
      expect(tab.getAttribute('aria-selected')).toBe(index === 0 ? 'true' : 'false');
      expect(tab.tabIndex).toBe(index === 0 ? 0 : -1);
    });

    const panel = screen.getByRole('tabpanel');
    expect(panel.id).toBe('panel-code');
    expect(panel.getAttribute('aria-labelledby')).toBe('tab-code');
  });

  it('supports ArrowRight, ArrowLeft with wrap-around, Home, and End keyboard navigation', () => {
    render(<Harness initialTab="code" />);

    const tabs = screen.getAllByRole('tab');
    tabs[0].focus();

    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(tabs[1].tabIndex).toBe(0);
    expect(tabs[0].tabIndex).toBe(-1);
    expect(document.activeElement).toBe(tabs[1]);
    expect(screen.getByRole('tabpanel').id).toBe('panel-split');

    fireEvent.keyDown(tabs[1], { key: 'End' });
    expect(tabs[7].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs[7]);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('tab-diff');

    // Wrap forward from last tab to first
    fireEvent.keyDown(tabs[7], { key: 'ArrowRight' });
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs[0]);

    // Wrap backward from first tab to last
    fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
    expect(tabs[7].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs[7]);

    fireEvent.keyDown(tabs[7], { key: 'Home' });
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs[0]);

    // Ignores unrelated keys
    fireEvent.keyDown(tabs[0], { key: 'Tab' });
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
  });

  it('selects a tab on click and renders badge counts', () => {
    render(<Harness initialTab="code" />);

    const diagramTab = screen.getByRole('tab', { name: /^Diagrama/ });
    expect(diagramTab.textContent).toContain('12');

    fireEvent.click(diagramTab);
    expect(diagramTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').id).toBe('panel-diagram');

    const qualityTab = screen.getByRole('tab', { name: /^Calidad/ });
    expect(qualityTab.textContent).toContain('2');
  });
});
