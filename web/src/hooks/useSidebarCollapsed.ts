import { useEffect, useState } from 'react';
import { persistSidebarCollapsed, readStoredSidebarCollapsed } from '../lib/preferences';

export function useSidebarCollapsed() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readStoredSidebarCollapsed);

  useEffect(() => {
    persistSidebarCollapsed(sidebarCollapsed);
  }, [sidebarCollapsed]);

  return { sidebarCollapsed, setSidebarCollapsed };
}
