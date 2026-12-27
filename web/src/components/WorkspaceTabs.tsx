import { useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ArrowLeftRight, Code2, Columns2, Database, Layers3, Network, ShieldCheck, Workflow } from 'lucide-react';

export type TabKey = 'code' | 'split' | 'diagram' | 'dependencies' | 'dependency-map' | 'lineage' | 'quality' | 'diff';

export interface WorkspaceTabCounts {
  nodes: number;
  dependencies: number;
  lineageEdges: number;
  qualityFindings: number;
}

export function workspaceTabId(key: TabKey): string {
  return `tab-${key}`;
}

export function workspacePanelId(key: TabKey): string {
  return `panel-${key}`;
}

interface TabDescriptor {
  key: TabKey;
  label: string;
  renderIcon: () => ReactNode;
  getCount?: (counts: WorkspaceTabCounts) => number;
}

const TAB_DESCRIPTORS: readonly TabDescriptor[] = [
  { key: 'code', label: 'Código SQL', renderIcon: () => <Code2 size={15} aria-hidden="true" /> },
  { key: 'split', label: 'Código + Diagrama', renderIcon: () => <Columns2 size={15} aria-hidden="true" /> },
  {
    key: 'diagram',
    label: 'Diagrama',
    renderIcon: () => <Workflow size={15} aria-hidden="true" />,
    getCount: (counts) => counts.nodes,
  },
  {
    key: 'dependencies',
    label: 'Dependencias',
    renderIcon: () => <Network size={15} aria-hidden="true" />,
    getCount: (counts) => counts.dependencies,
  },
  { key: 'dependency-map', label: 'Mapa recursivo', renderIcon: () => <Layers3 size={15} aria-hidden="true" /> },
  {
    key: 'lineage',
    label: 'Linaje',
    renderIcon: () => <Database size={15} aria-hidden="true" />,
    getCount: (counts) => counts.lineageEdges,
  },
  {
    key: 'quality',
    label: 'Calidad',
    renderIcon: () => <ShieldCheck size={15} aria-hidden="true" />,
    getCount: (counts) => counts.qualityFindings,
  },
  { key: 'diff', label: 'Comparar', renderIcon: () => <ArrowLeftRight size={15} aria-hidden="true" /> },
];

interface WorkspaceTabsProps {
  activeTab: TabKey;
  counts: WorkspaceTabCounts;
  onSelectTab: (tab: TabKey) => void;
}

export default function WorkspaceTabs({ activeTab, counts, onSelectTab }: WorkspaceTabsProps) {
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({});

  const moveFocusToIndex = (index: number) => {
    const nextTab = TAB_DESCRIPTORS[index];
    if (!nextTab) return;
    onSelectTab(nextTab.key);
    tabRefs.current[nextTab.key]?.focus();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    const total = TAB_DESCRIPTORS.length;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      moveFocusToIndex((currentIndex + 1) % total);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      moveFocusToIndex((currentIndex - 1 + total) % total);
    } else if (event.key === 'Home') {
      event.preventDefault();
      moveFocusToIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      moveFocusToIndex(total - 1);
    }
  };

  return (
    <div className="content-tabs" role="tablist" aria-label="Vistas del objeto">
      {TAB_DESCRIPTORS.map((tab, index) => {
        const isActive = activeTab === tab.key;
        const badgeCount = tab.getCount?.(counts);
        return (
          <button
            key={tab.key}
            ref={(node) => {
              tabRefs.current[tab.key] = node;
            }}
            type="button"
            id={workspaceTabId(tab.key)}
            role="tab"
            className={isActive ? 'content-tab active' : 'content-tab'}
            aria-selected={isActive}
            aria-controls={workspacePanelId(tab.key)}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onSelectTab(tab.key)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {tab.renderIcon()}
            {tab.label}
            {badgeCount !== undefined && <span>{badgeCount}</span>}
          </button>
        );
      })}
    </div>
  );
}
