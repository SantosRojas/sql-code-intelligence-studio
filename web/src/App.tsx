import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle, ArrowDownToLine, ArrowLeftRight, Braces, Check, ChevronDown, ChevronsLeft,
  CircleHelp, Code2, Columns2, Copy, Database, FileCode2, FileSearch, KeyRound, Layers3,
  LockKeyhole, LogOut, Maximize2, Minimize2, Minus, Network, Plus, RefreshCw, Search, Server,
  Settings2, ShieldCheck, Table2, Workflow,
} from 'lucide-react';
import ThemeToggle from './components/ThemeToggle';
import ToastBanner, { type Notice } from './components/ToastBanner';
import HostSelect from './components/HostSelect';
import LocalSqlDialog, { type LocalSqlAnalysisPayload } from './components/LocalSqlDialog';
import WorkspaceTabs, {
  workspacePanelId,
  workspaceTabId,
  type TabKey,
} from './components/WorkspaceTabs';
import {
  analyzeImpact, analyzeSql, checkAccess, clearAccessToken, exploreDependencyGraph, getAccessToken,
  getAllowedHosts, getObject, isApiError, onUnauthorized, searchDefinitions, searchObjects,
  setAccessToken, testConnection,
} from './lib/api';
import {
  COMPATIBILITY_OPTIONS, compatibilityFromProductVersion, createLocalSqlObject,
  isUnavailableDefinitionCode, matchingAllowedHost, objectKindLabel, objectKindTone,
  parseAllowedHostEntry,
} from './lib/sqlMetadata';
import { useCodeFlowSync } from './hooks/useCodeFlowSync';
import { useEditorZoom } from './hooks/useEditorZoom';
import { useSidebarCollapsed } from './hooks/useSidebarCollapsed';
import { useSplitRatio } from './hooks/useSplitRatio';
import { useStudioTheme } from './hooks/useStudioTheme';
import { useWorkspaceFullscreen } from './hooks/useWorkspaceFullscreen';
import type {
  AnalyzeResult, ConnectionTestResult, DependencyGraphResult, ObjectKind, SqlConnection,
  SqlDefinitionMatch, SqlObjectDefinition, SqlObjectSummary,
} from './lib/types';

const SqlEditor = lazy(() => import('./components/SqlEditor'));
const FlowDiagram = lazy(() => import('./components/FlowDiagram'));
const DependencyGraphView = lazy(() => import('./components/DependencyGraphView'));
const DataLineageView = lazy(() => import('./components/DataLineageView'));
const QualityPanel = lazy(() => import('./components/QualityPanel'));
const VersionDiffPanel = lazy(() => import('./components/VersionDiffPanel'));

function PanelLoading({ label }: { label: string }) {
  return <div className="panel-loading" role="status" aria-live="polite"><span className="spinner dark" aria-hidden="true" /> {label}</div>;
}

const initialConnection: SqlConnection = {
  host: '', port: 1433, database: '', username: '', password: '', trustServerCertificate: false,
};

function objectKindIcon(type: string) {
  if (type.includes('PROCEDURE')) return <Braces size={15} />;
  if (type === 'VIEW') return <Table2 size={15} />;
  if (type.includes('FUNCTION')) return <Code2 size={15} />;
  return <FileCode2 size={15} />;
}

function errorMessageOrFallback(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

interface UnavailableObject {
  schemaName: string;
  objectName: string;
  typeDescription: string;
  code: string;
  message: string;
}

export default function App() {
  const [accessToken, setToken] = useState(getAccessToken());
  const [authChecked, setAuthChecked] = useState(false);
  const [authError, setAuthError] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [connectionForm, setConnectionForm] = useState<SqlConnection>(initialConnection);
  const [connection, setConnection] = useState<SqlConnection | null>(null);
  const [connectionInfo, setConnectionInfo] = useState<ConnectionTestResult | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [objects, setObjects] = useState<SqlObjectSummary[]>([]);
  const [definitionMatches, setDefinitionMatches] = useState<SqlDefinitionMatch[]>([]);
  const [searchMode, setSearchMode] = useState<'objects' | 'definitions'>('objects');
  const [searchText, setSearchText] = useState('');
  const [objectFilter, setObjectFilter] = useState<ObjectKind>('all');
  const [searching, setSearching] = useState(false);
  const [activeObject, setActiveObject] = useState<SqlObjectDefinition | null>(null);
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null);
  const [dependencyGraph, setDependencyGraph] = useState<DependencyGraphResult | null>(null);
  const [graphMode, setGraphMode] = useState<'dependencies' | 'impact'>('dependencies');
  const [exploringDependencies, setExploringDependencies] = useState(false);
  const [compatibilityLevel, setCompatibilityLevel] = useState(100);
  const [activeTab, setActiveTab] = useState<TabKey>('code');
  const [loadingObject, setLoadingObject] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [copied, setCopied] = useState(false);
  const [showConnection, setShowConnection] = useState(true);
  const [unavailableObject, setUnavailableObject] = useState<UnavailableObject | null>(null);
  const [localSqlOpen, setLocalSqlOpen] = useState(false);
  const [allowedHosts, setAllowedHosts] = useState<string[]>([]);
  const [allowedHostsError, setAllowedHostsError] = useState('');

  const analysisRequestRef = useRef(0);
  const dependencyRequestRef = useRef(0);
  const searchRequestRef = useRef(0);
  const connectRequestRef = useRef(0);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const dependencyAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const connectAbortRef = useRef<AbortController | null>(null);
  const fullscreenButtonRef = useRef<HTMLButtonElement | null>(null);
  const hostSelectorRef = useRef<HTMLButtonElement | null>(null);
  const wasFullscreenRef = useRef(false);
  const copiedTimerRef = useRef<number | null>(null);

  const { themePreference, resolvedTheme, changeTheme } = useStudioTheme();
  const {
    splitRatio, splitContainerRef,
    handleSplitterPointerDown, handleSplitterKeyDown, resetSplitRatio,
  } = useSplitRatio();
  const { sidebarCollapsed, setSidebarCollapsed } = useSidebarCollapsed();
  const editorZoom = useEditorZoom();
  const {
    isViewFullscreen, workspaceRef, toggleFullscreenView, exitFullscreenView,
  } = useWorkspaceFullscreen(Boolean(activeObject));
  const ensureEditorTab = useCallback(() => {
    setActiveTab((current) => (current === 'code' || current === 'split' ? current : 'code'));
  }, []);
  const editorVisible = (activeTab === 'code' || activeTab === 'split') && !loadingObject && Boolean(activeObject);
  const {
    selectedFlowNodeId, selectedFlowNode, flowRevealRequest,
    handleEditorMount, jumpToLine, handleFlowNodeSelect, resetFlowSync,
  } = useCodeFlowSync({ analysis, activeTab, editorVisible, ensureEditorTab });

  const abortAnalysisRequest = useCallback(() => {
    analysisRequestRef.current += 1;
    analysisAbortRef.current?.abort();
    analysisAbortRef.current = null;
  }, []);

  const abortDependencyRequest = useCallback(() => {
    dependencyRequestRef.current += 1;
    dependencyAbortRef.current?.abort();
    dependencyAbortRef.current = null;
  }, []);

  const abortSearchRequest = useCallback(() => {
    searchRequestRef.current += 1;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
  }, []);

  const abortConnectRequest = useCallback(() => {
    connectRequestRef.current += 1;
    connectAbortRef.current?.abort();
    connectAbortRef.current = null;
  }, []);

  const abortAllRequests = useCallback(() => {
    abortAnalysisRequest();
    abortDependencyRequest();
    abortSearchRequest();
    abortConnectRequest();
  }, [abortAnalysisRequest, abortDependencyRequest, abortSearchRequest, abortConnectRequest]);

  const resetSessionState = useCallback(() => {
    abortAllRequests();
    setConnecting(false);
    setSearching(false);
    setLoadingObject(false);
    setAnalyzing(false);
    setExploringDependencies(false);
    setConnection(null);
    setConnectionInfo(null);
    setObjects([]);
    setDefinitionMatches([]);
    setSearchMode('objects');
    setActiveObject(null);
    setAnalysis(null);
    setDependencyGraph(null);
    setNotice(null);
    setUnavailableObject(null);
    setLocalSqlOpen(false);
    setAllowedHosts([]);
    setAllowedHostsError('');
    resetFlowSync();
    setConnectionForm((current) => ({ ...current, password: '' }));
  }, [abortAllRequests, resetFlowSync]);

  const reportErrorNotice = useCallback((error: unknown, fallback: string) => {
    if (isApiError(error) && (error.isAborted || error.isUnauthorized)) {
      return;
    }
    setNotice({ type: 'error', message: errorMessageOrFallback(error, fallback) });
  }, []);

  useEffect(() => () => {
    abortAllRequests();
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
  }, [abortAllRequests]);

  useEffect(() => {
    return onUnauthorized((error) => {
      resetSessionState();
      setToken('');
      setAuthError(
        error.message || 'Tu sesión expiró o el token de acceso ya no es válido. Ingresa el token configurado en el servidor.',
      );
      if (isViewFullscreen) {
        void exitFullscreenView();
      }
    });
  }, [exitFullscreenView, isViewFullscreen, resetSessionState]);

  useEffect(() => {
    if (wasFullscreenRef.current && !isViewFullscreen) {
      fullscreenButtonRef.current?.focus();
    }
    wasFullscreenRef.current = isViewFullscreen;
  }, [isViewFullscreen]);

  useEffect(() => {
    if (!accessToken) {
      setAuthChecked(true);
      return;
    }
    const controller = new AbortController();
    checkAccess(controller.signal)
      .then(() => setAuthError(''))
      .catch((error: unknown) => {
        if (isApiError(error) && error.isAborted) return;
        clearAccessToken();
        setToken('');
        setAuthError('El token guardado ya no es válido. Ingresa el token configurado en el servidor.');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setAuthChecked(true);
        }
      });
    return () => controller.abort();
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken || !authChecked) {
      setAllowedHosts([]);
      setAllowedHostsError('');
      return;
    }
    const controller = new AbortController();
    getAllowedHosts(controller.signal)
      .then((hosts) => {
        if (controller.signal.aborted) return;
        setAllowedHosts(hosts);
        setAllowedHostsError('');
        setConnectionForm((current) => {
          if (current.host.trim() || hosts.length === 0) return current;
          const parsed = parseAllowedHostEntry(hosts[0]);
          return { ...current, host: parsed.host, port: parsed.port ?? current.port };
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (isApiError(error) && error.isAborted)) return;
        setAllowedHosts([]);
        setAllowedHostsError('No se pudo cargar la lista de hosts permitidos; escribe uno manualmente.');
      });
    return () => controller.abort();
  }, [accessToken, authChecked]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const updateConnectionField = <K extends keyof SqlConnection>(key: K, value: SqlConnection[K]) => {
    setConnectionForm((current) => ({ ...current, [key]: value }));
  };

  const openLocalSqlDialog = () => {
    // Opening the local analyzer supersedes any in-flight analysis of the current object.
    abortAnalysisRequest();
    abortDependencyRequest();
    setExploringDependencies(false);
    setNotice(null);
    setLocalSqlOpen(true);
  };

  const handleLocalSqlAnalyzed = useCallback(({ sql, fileName, result, compatibilityLevel: level }: LocalSqlAnalysisPayload) => {
    const localObject = createLocalSqlObject(fileName, sql);
    setUnavailableObject(null);
    setActiveObject(localObject);
    setAnalysis(result);
    setDependencyGraph(null);
    setCompatibilityLevel(level);
    setLocalSqlOpen(false);
    setActiveTab((current) => (current === 'split' ? 'split' : 'code'));
    resetFlowSync();
    setNotice({
      type: result.isValid ? 'info' : 'error',
      message: result.isValid
        ? 'Fuente local analizada sin consultar SQL Server.'
        : 'Fuente local analizada con diagnósticos; revisa el panel de errores.',
    });
  }, [resetFlowSync]);

  const unlock = async (event: FormEvent) => {
    event.preventDefault();
    const candidate = tokenInput.trim();
    if (!candidate) return;
    await setAccessTokenState(candidate);
  };

  const setAccessTokenState = async (candidate: string) => {
    try {
      setAccessToken(candidate);
      await checkAccess();
      setToken(candidate);
      setAuthError('');
    } catch (error) {
      clearAccessToken();
      setAuthError(errorMessageOrFallback(error, 'No se pudo validar el token.'));
      setToken('');
    }
  };

  const loadObjects = useCallback(async (
    currentConnection: SqlConnection,
    query: string,
    kind: ObjectKind,
  ) => {
    abortSearchRequest();
    const requestId = searchRequestRef.current;
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setSearching(true);
    try {
      const found = await searchObjects(currentConnection, query, kind, controller.signal);
      if (requestId === searchRequestRef.current) {
        setObjects(found);
      }
    } catch (error) {
      if (requestId === searchRequestRef.current) {
        reportErrorNotice(error, 'No se pudieron buscar objetos.');
      }
    } finally {
      if (requestId === searchRequestRef.current) {
        searchAbortRef.current = null;
        setSearching(false);
      }
    }
  }, [abortSearchRequest, reportErrorNotice]);

  const loadDefinitions = useCallback(async (
    currentConnection: SqlConnection,
    query: string,
    kind: ObjectKind,
  ) => {
    if (!query.trim()) {
      setNotice({ type: 'error', message: 'Escribe una palabra o expresión para buscar en las definiciones.' });
      return;
    }
    abortSearchRequest();
    const requestId = searchRequestRef.current;
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setSearching(true);
    try {
      const found = await searchDefinitions(currentConnection, query.trim(), kind, controller.signal);
      if (requestId === searchRequestRef.current) {
        setDefinitionMatches(found);
      }
    } catch (error) {
      if (requestId === searchRequestRef.current) {
        reportErrorNotice(error, 'No se pudo buscar en las definiciones.');
      }
    } finally {
      if (requestId === searchRequestRef.current) {
        searchAbortRef.current = null;
        setSearching(false);
      }
    }
  }, [abortSearchRequest, reportErrorNotice]);

  const connectToSql = async (event: FormEvent) => {
    event.preventDefault();
    if (allowedHosts.length > 0 && !selectedAllowedHost) {
      setNotice({ type: 'error', message: 'Selecciona un servidor o IP permitido.' });
      hostSelectorRef.current?.focus();
      return;
    }
    abortAllRequests();
    const connectController = new AbortController();
    connectAbortRef.current = connectController;
    const connectRequestId = connectRequestRef.current;
    setExploringDependencies(false);
    setLoadingObject(false);
    setAnalyzing(false);
    setConnection(null);
    setConnectionInfo(null);
    setObjects([]);
    setDefinitionMatches([]);
    setActiveObject(null);
    setAnalysis(null);
    setDependencyGraph(null);
    setUnavailableObject(null);
    setConnecting(true);
    setNotice(null);
    try {
      const result = await testConnection(connectionForm, connectController.signal);
      if (connectRequestId !== connectRequestRef.current) return;
      const establishedConnection = { ...connectionForm };
      setConnection(establishedConnection);
      setConnectionInfo(result);
      const detectedLevel = compatibilityFromProductVersion(result.productVersion);
      setCompatibilityLevel(detectedLevel);
      setObjects([]);
      setActiveObject(null);
      setAnalysis(null);
      setDependencyGraph(null);
      setUnavailableObject(null);
      setNotice({ type: 'success', message: `Conexión establecida con ${result.serverName || result.databaseName}.` });
      setShowConnection(false);
      if (searchMode === 'definitions' && searchText.trim()) {
        await loadDefinitions(establishedConnection, searchText, objectFilter);
      } else {
        await loadObjects(establishedConnection, searchText, objectFilter);
      }
    } catch (error) {
      if (connectRequestId !== connectRequestRef.current) return;
      setConnection(null);
      setConnectionInfo(null);
      reportErrorNotice(error, 'No se pudo conectar a SQL Server.');
    } finally {
      if (connectRequestId === connectRequestRef.current) {
        connectAbortRef.current = null;
        setConnecting(false);
      }
    }
  };

  const runSearch = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!connection) return;
    if (searchMode === 'definitions') {
      await loadDefinitions(connection, searchText, objectFilter);
      return;
    }
    await loadObjects(connection, searchText, objectFilter);
  };

  const changeFilter = (kind: ObjectKind) => {
    setObjectFilter(kind);
    if (!connection) return;
    if (searchMode === 'definitions') {
      if (searchText.trim()) void loadDefinitions(connection, searchText, kind);
      return;
    }
    void loadObjects(connection, searchText, kind);
  };

  const changeSearchMode = (mode: 'objects' | 'definitions') => {
    if (mode === searchMode) return;
    abortSearchRequest();
    setSearching(false);
    setSearchMode(mode);
  };

  const selectObject = async (summary: SqlObjectSummary, jumpLine?: number) => {
    if (!connection) return;
    abortAnalysisRequest();
    abortDependencyRequest();
    const requestId = analysisRequestRef.current;
    const controller = new AbortController();
    analysisAbortRef.current = controller;

    setExploringDependencies(false);
    setLoadingObject(true);
    setActiveTab((current) => (current === 'split' ? 'split' : 'code'));
    resetFlowSync();
    setActiveObject(null);
    setUnavailableObject(null);
    setAnalysis(null);
    setDependencyGraph(null);
    try {
      const object = await getObject(
        connection,
        summary.schemaName,
        summary.objectName,
        controller.signal,
      );
      if (requestId !== analysisRequestRef.current) return;
      setActiveObject(object);
      setAnalyzing(true);
      const result = await analyzeSql(object.definition, compatibilityLevel, controller.signal);
      if (requestId === analysisRequestRef.current) {
        setAnalysis(result);
        if (jumpLine) jumpToLine(jumpLine);
      }
    } catch (error) {
      if (requestId === analysisRequestRef.current) {
        if (isApiError(error) && isUnavailableDefinitionCode(error.code)) {
          setUnavailableObject({
            schemaName: summary.schemaName,
            objectName: summary.objectName,
            typeDescription: summary.typeDescription,
            code: error.code,
            message: error.message,
          });
        } else {
          reportErrorNotice(error, 'No se pudo recuperar o analizar el objeto.');
        }
      }
    } finally {
      if (requestId === analysisRequestRef.current) {
        analysisAbortRef.current = null;
        setAnalyzing(false);
        setLoadingObject(false);
      }
    }
  };

  const reanalyze = async () => {
    if (!activeObject) return;
    abortAnalysisRequest();
    const requestId = analysisRequestRef.current;
    const controller = new AbortController();
    analysisAbortRef.current = controller;
    setAnalyzing(true);
    try {
      const result = await analyzeSql(activeObject.definition, compatibilityLevel, controller.signal);
      if (requestId === analysisRequestRef.current) {
        setAnalysis(result);
        setNotice({
          type: result.isValid ? 'success' : 'info',
          message: result.isValid
            ? 'Análisis completado sin errores de sintaxis.'
            : 'El parser encontró advertencias o errores. Revisa el panel de diagnóstico.',
        });
      }
    } catch (error) {
      if (requestId === analysisRequestRef.current) {
        reportErrorNotice(error, 'Falló el análisis T-SQL.');
      }
    } finally {
      if (requestId === analysisRequestRef.current) {
        analysisAbortRef.current = null;
        setAnalyzing(false);
      }
    }
  };

  const changeCompatibility = async (level: number) => {
    setCompatibilityLevel(level);
    abortAnalysisRequest();
    abortDependencyRequest();
    const requestId = analysisRequestRef.current;
    setExploringDependencies(false);
    setDependencyGraph(null);
    if (activeTab === 'dependency-map') setActiveTab('dependencies');
    if (!activeObject) return;

    const controller = new AbortController();
    analysisAbortRef.current = controller;
    setAnalysis(null);
    setAnalyzing(true);
    try {
      const result = await analyzeSql(activeObject.definition, level, controller.signal);
      if (requestId === analysisRequestRef.current) setAnalysis(result);
    } catch (error) {
      if (requestId === analysisRequestRef.current) {
        reportErrorNotice(error, 'Falló el análisis T-SQL.');
      }
    } finally {
      if (requestId === analysisRequestRef.current) {
        analysisAbortRef.current = null;
        setAnalyzing(false);
      }
    }
  };

  const cancelDependencyExploration = useCallback(() => {
    abortDependencyRequest();
    setExploringDependencies(false);
    setNotice({ type: 'info', message: 'Exploración de dependencias cancelada.' });
  }, [abortDependencyRequest]);

  const loadDependencyGraph = async (
    target: { schemaName: string; objectName: string },
    compatibility: number,
    mode: 'dependencies' | 'impact' = 'dependencies',
  ) => {
    if (!connection || exploringDependencies) return;
    abortDependencyRequest();
    const requestId = dependencyRequestRef.current;
    const controller = new AbortController();
    dependencyAbortRef.current = controller;
    const selectedConnection = { ...connection };
    setGraphMode(mode);
    setExploringDependencies(true);
    try {
      const graph = mode === 'impact'
        ? await analyzeImpact(
          selectedConnection,
          target.schemaName,
          target.objectName,
          3,
          60,
          controller.signal,
        )
        : await exploreDependencyGraph(
          selectedConnection,
          target.schemaName,
          target.objectName,
          3,
          60,
          compatibility,
          controller.signal,
        );
      if (requestId === dependencyRequestRef.current) setDependencyGraph(graph);
    } catch (error) {
      if (requestId === dependencyRequestRef.current) {
        reportErrorNotice(
          error,
          mode === 'impact'
            ? 'No se pudo analizar el impacto inverso.'
            : 'No se pudo construir el mapa de dependencias.',
        );
      }
    } finally {
      if (requestId === dependencyRequestRef.current) {
        dependencyAbortRef.current = null;
        setExploringDependencies(false);
      }
    }
  };

  const openDependencyMap = async () => {
    if (!connection || !activeObject || activeObject.isLocal) return;
    setActiveTab('dependency-map');
    if (exploringDependencies) return;
    if (dependencyGraph && graphMode === 'dependencies') return;
    await loadDependencyGraph(activeObject, compatibilityLevel, 'dependencies');
  };

  const openImpactMap = async () => {
    if (!connection || !activeObject || activeObject.isLocal) return;
    setActiveTab('dependency-map');
    if (exploringDependencies) return;
    if (dependencyGraph && graphMode === 'impact') return;
    await loadDependencyGraph(activeObject, compatibilityLevel, 'impact');
  };

  const openEncryptedDependencies = async () => {
    if (
      !connection
      || !unavailableObject
      || unavailableObject.code !== 'OBJECT_ENCRYPTED'
      || exploringDependencies
    ) {
      return;
    }
    setDependencyGraph(null);
    await loadDependencyGraph(unavailableObject, compatibilityLevel);
  };

  const handleSelectTab = (tab: TabKey) => {
    if (tab === 'dependency-map') {
      if (activeObject?.isLocal) {
        setNotice({ type: 'info', message: 'La exploración recursiva requiere un objeto recuperado de SQL Server.' });
        return;
      }
      void openDependencyMap();
      return;
    }
    setActiveTab(tab);
  };

  const logout = () => {
    resetSessionState();
    clearAccessToken();
    setToken('');
    if (isViewFullscreen) void exitFullscreenView();
  };

  const copyCode = async () => {
    if (!activeObject) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Portapapeles no disponible.');
      }
      await navigator.clipboard.writeText(activeObject.definition);
      setCopied(true);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 1600);
    } catch {
      setCopied(false);
      setNotice({
        type: 'error',
        message: 'No se pudo copiar el código al portapapeles. Verifica los permisos del navegador.',
      });
    }
  };

  const downloadCode = () => {
    if (!activeObject) return;
    const blob = new Blob([activeObject.definition], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${activeObject.schemaName}.${activeObject.objectName}.sql`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Defer revocation so browsers that start the download asynchronously keep the blob alive.
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const groupedDependencies = useMemo(() => {
    const dependencies = analysis?.dependencies ?? [];
    return {
      tables: dependencies.filter((item) => item.kind === 'table-or-view'),
      procedures: dependencies.filter((item) => item.kind === 'procedure'),
      functions: dependencies.filter((item) => item.kind === 'function'),
    };
  }, [analysis]);

  const selectedAllowedHost = useMemo(
    () => matchingAllowedHost(allowedHosts, connectionForm.host, connectionForm.port),
    [allowedHosts, connectionForm.host, connectionForm.port],
  );

  if (!authChecked) {
    return <div className="boot-screen"><div className="brand-mark"><Database size={25} /></div><span>Iniciando SQL Intelligence Studio…</span></div>;
  }

  if (!accessToken) {
    return (
      <main className="login-screen">
        <div className="login-theme"><ThemeToggle value={themePreference} onChange={changeTheme} /></div>
        <div className="login-glow login-glow-a" /><div className="login-glow login-glow-b" />
        <form className="login-card" onSubmit={unlock}>
          <div className="brand-mark large"><Database size={27} /></div>
          <div className="eyebrow">SQL CODE INTELLIGENCE</div>
          <h1>Bienvenido al Studio</h1>
          <p>Ingresa el token de acceso configurado en el despliegue para abrir el explorador SQL.</p>
          <label className="field-label" htmlFor="access-token">Token de acceso</label>
          <div className="input-with-icon"><KeyRound size={17} /><input id="access-token" type="password" autoComplete="current-password" value={tokenInput} onChange={(event) => setTokenInput(event.target.value)} placeholder="Token de APP_ACCESS_TOKEN" required /></div>
          {authError && <div className="inline-error" role="alert"><AlertCircle size={15} />{authError}</div>}
          <button className="primary-button full" type="submit">Acceder al Studio <ArrowDownToLine size={16} /></button>
          <div className="login-security"><ShieldCheck size={15} /> Token validado por el backend · Solo se conserva en esta sesión de pestaña</div>
        </form>
        <div className="login-footer">SQL Intelligence Studio <span>·</span> v0.3.0</div>
      </main>
    );
  }

  const editorPanel = activeObject ? (
    <div className="editor-panel">
      <div className="editor-toolbar">
        <span><span className="file-dot" /> {activeObject.isLocal ? `${activeObject.objectName}.sql` : `${activeObject.schemaName}.${activeObject.objectName}.sql`}</span>
        <span className="editor-toolbar-side">
          <span className="editor-toolbar-meta">
            {selectedFlowNode ? (
              <>
                <Workflow size={12} /> En foco: {selectedFlowNode.title} · L{selectedFlowNode.lineStart}
                {selectedFlowNode.lineEnd > selectedFlowNode.lineStart ? `–${selectedFlowNode.lineEnd}` : ''}
              </>
            ) : 'Solo lectura · T-SQL'}
          </span>
          <div className="editor-zoom" role="group" aria-label="Zoom del código">
            <button
              type="button"
              className="editor-zoom-button"
              onClick={editorZoom.zoomOut}
              disabled={!editorZoom.canZoomOut}
              aria-label="Reducir zoom del código"
              title="Reducir zoom del código (Ctrl/Cmd -)"
            >
              <Minus size={12} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="editor-zoom-value"
              onClick={editorZoom.resetZoom}
              aria-label={`Zoom del código ${editorZoom.zoomPercent}%. Restablecer zoom`}
              title="Restablecer zoom del código (Ctrl/Cmd 0)"
            >
              {editorZoom.zoomPercent}%
            </button>
            <button
              type="button"
              className="editor-zoom-button"
              onClick={editorZoom.zoomIn}
              disabled={!editorZoom.canZoomIn}
              aria-label="Aumentar zoom del código"
              title="Aumentar zoom del código (Ctrl/Cmd +)"
            >
              <Plus size={12} aria-hidden="true" />
            </button>
          </div>
        </span>
      </div>
      <Suspense fallback={<PanelLoading label="Cargando editor SQL…" />}>
        <SqlEditor
          height="100%"
          language="sql"
          theme={resolvedTheme === 'dark' ? 'studio-dark' : 'studio-light'}
          value={activeObject.definition}
          onMount={handleEditorMount}
          zoom={editorZoom}
        />
      </Suspense>
      {analysis && analysis.diagnostics.length > 0 && (
        <div className="diagnostics-panel">
          <div className="diagnostics-heading"><AlertCircle size={15} /> Diagnósticos del parser ({analysis.diagnostics.length})</div>
          {analysis.diagnostics.slice(0, 8).map((item, index) => (
            <button type="button" key={`${item.number}-${index}`} onClick={() => jumpToLine(item.line)}><span>L{item.line}:{item.column}</span>{item.message}</button>
          ))}
        </div>
      )}
    </div>
  ) : null;

  const flowPanel = (
    <Suspense fallback={<PanelLoading label="Cargando diagrama de flujo…" />}>
      <FlowDiagram
        analysis={analysis}
        theme={resolvedTheme}
        selectedNodeId={selectedFlowNodeId}
        revealRequest={flowRevealRequest}
        onNodeSelect={handleFlowNodeSelect}
      />
    </Suspense>
  );

  return (
    <div className={sidebarCollapsed ? 'app-shell sidebar-collapsed' : 'app-shell'}>
      <aside className={sidebarCollapsed ? 'sidebar sidebar-rail' : 'sidebar'} aria-label="Panel de conexión y explorador">
        {sidebarCollapsed ? (
          <>
            <button className="rail-brand" type="button" onClick={() => setSidebarCollapsed(false)} title="Expandir panel lateral" aria-label="Expandir panel lateral"><Database size={19} /></button>
            <button className="rail-button" type="button" onClick={() => { setSidebarCollapsed(false); setShowConnection(true); }} title="Conexión SQL" aria-label="Abrir conexión SQL"><Server size={17} /></button>
            {connectionInfo && <span className="rail-status" title={`Conectado a ${connectionInfo.databaseName}`} aria-label="Sesión SQL activa"><span /></span>}
            <button className="rail-button" type="button" onClick={() => setSidebarCollapsed(false)} title="Explorador de objetos" aria-label="Expandir explorador de objetos"><Search size={17} /></button>
            <button className="rail-button" type="button" onClick={() => { setSidebarCollapsed(false); openLocalSqlDialog(); }} title="Analizar archivo .sql local" aria-label="Analizar archivo .sql local"><FileCode2 size={17} /></button>
            <div className="rail-spacer" />
            <button className="rail-button" type="button" onClick={logout} title="Cerrar sesión" aria-label="Cerrar sesión"><LogOut size={17} /></button>
          </>
        ) : (
          <>
        <div className="sidebar-brand">
          <div className="brand-mark"><Database size={21} /></div>
          <div><strong>SQL Intelligence</strong><span>STUDIO</span></div>
          <button className="sidebar-collapse" type="button" onClick={() => setSidebarCollapsed(true)} title="Colapsar panel lateral" aria-label="Colapsar panel lateral"><ChevronsLeft size={16} /></button>
        </div>

        <div className="sidebar-section-label">CONEXIÓN</div>
        {connectionInfo && !showConnection ? (
          <div className="connected-card">
            <div className="connected-indicator"><span /> Conectado</div>
            <strong>{connectionInfo.serverName || connection?.host}</strong>
            <span>{connectionInfo.databaseName}</span>
            <button type="button" className="subtle-button" onClick={() => setShowConnection(true)}><Settings2 size={14} /> Configurar conexión</button>
          </div>
        ) : (
          <form className="connection-form" onSubmit={connectToSql}>
            <label>Servidor o IP
              {allowedHosts.length > 0 ? (
                <HostSelect
                  triggerRef={hostSelectorRef}
                  options={allowedHosts}
                  value={selectedAllowedHost}
                  invalid={!selectedAllowedHost}
                  onChange={(entry) => {
                    const parsed = parseAllowedHostEntry(entry);
                    setConnectionForm((current) => ({
                      ...current,
                      host: parsed.host,
                      port: parsed.port ?? current.port,
                    }));
                  }}
                />
              ) : (
                <input value={connectionForm.host} onChange={(event) => updateConnectionField('host', event.target.value)} placeholder="172.0.1.156" required />
              )}
            </label>
            {allowedHostsError && <div className="connection-hosts-note" role="status">{allowedHostsError}</div>}
            <div className="field-row">
              <label>Puerto<input type="number" min={1} max={65535} value={connectionForm.port} onChange={(event) => updateConnectionField('port', Number(event.target.value))} required /></label>
              <label>Base de datos<input value={connectionForm.database} onChange={(event) => updateConnectionField('database', event.target.value)} placeholder="MiBase" required /></label>
            </div>
            <label>Usuario SQL<input value={connectionForm.username} onChange={(event) => updateConnectionField('username', event.target.value)} placeholder="usuario_lectura" autoComplete="username" required /></label>
            <label>Contraseña<input type="password" value={connectionForm.password} onChange={(event) => updateConnectionField('password', event.target.value)} placeholder="••••••••••" autoComplete="current-password" required /></label>
            <label className="checkbox-label"><input type="checkbox" checked={connectionForm.trustServerCertificate} onChange={(event) => updateConnectionField('trustServerCertificate', event.target.checked)} /><span>Omitir validación del certificado TLS (riesgoso)</span></label>
            <div className="security-hint"><LockKeyhole size={13} /> Credenciales en memoria durante esta sesión; nunca se guardan en el servidor.</div>
            <button className="primary-button full" type="submit" disabled={connecting}>{connecting ? <><span className="spinner" /> Conectando…</> : <><Server size={15} /> Conectar a SQL Server</>}</button>
          </form>
        )}

        <div className="sidebar-divider" />
        <div className="object-heading"><div className="sidebar-section-label">EXPLORADOR DE OBJETOS</div><span className="count-pill">{searchMode === 'definitions' ? definitionMatches.length : objects.length}</span></div>
        {connection && (
          <>
            <div className="search-mode-row" role="group" aria-label="Modo de búsqueda">
              <button type="button" className={searchMode === 'objects' ? 'filter-chip active' : 'filter-chip'} aria-pressed={searchMode === 'objects'} onClick={() => changeSearchMode('objects')}>Por nombre</button>
              <button type="button" className={searchMode === 'definitions' ? 'filter-chip active' : 'filter-chip'} aria-pressed={searchMode === 'definitions'} onClick={() => changeSearchMode('definitions')}>En definiciones</button>
            </div>
            <form className="object-search" onSubmit={runSearch}>
              <Search size={15} /><input value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder={searchMode === 'definitions' ? 'Buscar en código T-SQL…' : 'Buscar por nombre…'} aria-label={searchMode === 'definitions' ? 'Buscar en definiciones T-SQL' : 'Buscar objetos por nombre'} /><button type="submit" aria-label="Buscar" disabled={searching}><Search size={14} /></button>
            </form>
            <div className="filter-row">
              {(['all', 'procedure', 'view', 'function'] as ObjectKind[]).map((kind) => (
                <button type="button" key={kind} className={objectFilter === kind ? 'filter-chip active' : 'filter-chip'} onClick={() => changeFilter(kind)}>
                  {{ all: 'Todos', procedure: 'SP', view: 'Vistas', function: 'Funciones' }[kind]}
                </button>
              ))}
            </div>
            <div className="object-list">
              {searchMode === 'definitions' ? (
                searching ? <div className="list-message"><span className="spinner dark" /> Buscando en definiciones…</div> : definitionMatches.length === 0 ? (
                  <div className="list-message">Sin coincidencias. Escribe una palabra o expresión del código T-SQL.</div>
                ) : definitionMatches.map((item) => {
                  const isActive = activeObject?.schemaName === item.schemaName && activeObject.objectName === item.objectName;
                  return (
                    <button type="button" key={`${item.schemaName}.${item.objectName}.${item.firstMatchLine}.${item.firstMatchColumn}`} className={isActive ? 'definition-item active' : 'definition-item'} onClick={() => void selectObject(item, item.firstMatchLine)} title={`Abrir ${item.schemaName}.${item.objectName} en la línea ${item.firstMatchLine}`}>
                      <span className="definition-head">
                        <span className={`object-icon ${objectKindTone(item.typeDescription)}`}>{objectKindIcon(item.typeDescription)}</span>
                        <span className="definition-copy"><strong>{item.objectName}</strong><small>{item.schemaName} · {objectKindLabel(item.typeDescription)}</small></span>
                        <span className="definition-badge">L{item.firstMatchLine} · {item.matchCount}×</span>
                      </span>
                      <code className="definition-snippet">{item.snippet}</code>
                    </button>
                  );
                })
              ) : searching ? <div className="list-message"><span className="spinner dark" /> Buscando objetos…</div> : objects.length === 0 ? (
                <div className="list-message">No hay objetos para mostrar. Prueba otra búsqueda.</div>
              ) : objects.map((item) => {
                const isActive = activeObject?.schemaName === item.schemaName && activeObject.objectName === item.objectName;
                return (
                  <button type="button" key={`${item.schemaName}.${item.objectName}`} className={isActive ? 'object-item active' : 'object-item'} onClick={() => void selectObject(item)}>
                    <span className={`object-icon ${objectKindTone(item.typeDescription)}`}>{objectKindIcon(item.typeDescription)}</span>
                    <span className="object-copy"><strong>{item.objectName}</strong><small>{item.schemaName} · {objectKindLabel(item.typeDescription)}</small></span>
                    {item.isEncrypted && <span className="encrypted-badge" title="Objeto cifrado con WITH ENCRYPTION"><LockKeyhole size={11} aria-hidden="true" />Cifrado</span>}
                    {isActive && <span className="active-dot" />}
                  </button>
                );
              })}
            </div>
          </>
        )}
        {!connection && <div className="explorer-empty"><FileSearch size={19} /><span>Conecta una base de datos para explorar sus procedimientos, vistas y funciones.</span></div>}

        <div className="sidebar-divider" />
        <div className="sidebar-section-label">FUENTE LOCAL</div>
        <button type="button" className="local-source-button" onClick={openLocalSqlDialog}>
          <FileCode2 size={15} aria-hidden="true" />
          <span><strong>Analizar archivo .sql</strong><small>Pega T-SQL o abre un archivo local</small></span>
        </button>

        <div className="sidebar-bottom">
          <div className="read-only-tag"><ShieldCheck size={14} /> Modo de solo lectura</div>
          <button type="button" className="logout-button" onClick={logout}><LogOut size={15} /> Cerrar sesión</button>
        </div>
          </>
        )}
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div className="breadcrumb"><span>Workspace</span><span className="crumb-slash">/</span><strong>{activeObject ? `${activeObject.schemaName}.${activeObject.objectName}` : unavailableObject ? `${unavailableObject.schemaName}.${unavailableObject.objectName}` : 'Explorador SQL'}</strong></div>
          <div className="topbar-right">
            <div className="security-status"><ShieldCheck size={15} /> Solo lectura</div>
            <ThemeToggle value={themePreference} onChange={changeTheme} />
            <div className="user-avatar">SQL</div>
          </div>
        </header>

        <ToastBanner notice={notice} onDismiss={() => setNotice(null)} />

        {!activeObject && unavailableObject ? (
          <div className="unavailable-workspace">
            <div className="unavailable-panel">
              <div className="unavailable-icon"><LockKeyhole size={24} aria-hidden="true" /></div>
              <div className="eyebrow">OBJETO SIN DEFINICIÓN DISPONIBLE</div>
              <h1>{unavailableObject.schemaName}.{unavailableObject.objectName}</h1>
              <p className="unavailable-kind">{objectKindLabel(unavailableObject.typeDescription)} · {unavailableObject.typeDescription}</p>
              <p className="unavailable-message">{unavailableObject.message}</p>
              {unavailableObject.code === 'OBJECT_ENCRYPTED' && (
                <ul className="unavailable-guidance">
                  <li>SQL Server no expone la definición de procedimientos, vistas o funciones creados con <code>WITH ENCRYPTION</code>.</li>
                  <li>Recupera el código fuente desde control de versiones, SSDT o un DACPAC, o recrea el objeto sin cifrado mediante un cambio controlado.</li>
                  <li>Si tienes el archivo <code>.sql</code>, analízalo localmente con el parser sin consultar SQL Server.</li>
                </ul>
              )}
              {unavailableObject.code === 'VIEW_DEFINITION_DENIED' && (
                <ul className="unavailable-guidance">
                  <li>Solicita al administrador de SQL Server el permiso <code>VIEW DEFINITION</code> sobre la base o el objeto.</li>
                  <li>Mientras tanto, puedes analizar el código fuente local si está disponible en un archivo <code>.sql</code>.</li>
                </ul>
              )}
              <div className="unavailable-actions">
                {unavailableObject.code === 'OBJECT_ENCRYPTED' && connection && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => void openEncryptedDependencies()}
                    disabled={exploringDependencies}
                  >
                    {exploringDependencies ? <><span className="spinner dark" /> Explorando…</> : <>Ver dependencias parciales <Layers3 size={15} /></>}
                  </button>
                )}
                <button type="button" className="primary-button" onClick={openLocalSqlDialog}><FileCode2 size={16} /> Analizar archivo .sql local</button>
              </div>
            </div>
            {(exploringDependencies || dependencyGraph) && (
              <section className="unavailable-graph" aria-label="Dependencias parciales del objeto cifrado">
                <Suspense fallback={<PanelLoading label="Cargando mapa de dependencias…" />}>
                  <DependencyGraphView
                    graph={dependencyGraph}
                    loading={exploringDependencies}
                    theme={resolvedTheme}
                    onCancel={cancelDependencyExploration}
                  />
                </Suspense>
              </section>
            )}
          </div>
        ) : !activeObject ? (
          <div className="welcome-area">
            <div className="welcome-kicker"><span className="pulse-dot" /> SQL SERVER · T-SQL ANALYSIS</div>
            <h1>Comprende tu código SQL.<br /><em>Visualiza lo que sucede.</em></h1>
            <p>Explora procedimientos almacenados, vistas y funciones. Lee sus definiciones con sintaxis resaltada y transforma su estructura en un diagrama navegable.</p>
            <div className="welcome-actions"><div><Database size={18} /><span>{connectionInfo ? `Conectado a ${connectionInfo.databaseName}` : 'Conecta una base de datos desde el panel izquierdo'}</span></div><div><ShieldCheck size={18} /><span>Las definiciones se consultan sin ejecutar los objetos</span></div></div>
            <div className="feature-grid">
              <div className="feature-card"><div className="feature-icon blue"><Code2 size={20} /></div><strong>Editor SQL</strong><span>Lectura cómoda, resaltado de sintaxis, navegación por líneas y descarga del código.</span></div>
              <div className="feature-card"><div className="feature-icon violet"><Workflow size={20} /></div><strong>Flujo de control</strong><span>Ramas Sí/No, ciclos WHILE, rutas TRY/CATCH, transacciones y terminaciones.</span></div>
              <div className="feature-card"><div className="feature-icon green"><Network size={20} /></div><strong>Dependencias</strong><span>Reconocimiento estático de tablas, vistas y referencias a otros objetos.</span></div>
              <div className="feature-card"><div className="feature-icon amber"><Columns2 size={20} /></div><strong>Vista compartida</strong><span>Código y diagrama lado a lado con selección sincronizada, sidebar colapsable y pantalla completa por vista.</span></div>
            </div>
            <div className="compatibility-note"><CircleHelp size={15} /><span>Para SQL Server 2008 / 2008 R2 se selecciona automáticamente el parser T-SQL 100 cuando se detecta la versión.</span></div>
          </div>
        ) : (
          <div ref={workspaceRef} className={isViewFullscreen ? 'object-workspace fullscreen-view' : 'object-workspace'}>
            <div className="object-titlebar">
              <div className="object-title-main"><div className="object-title-icon">{objectKindIcon(activeObject.typeDescription)}</div><div><div className="object-eyebrow">{activeObject.isLocal ? 'FUENTE LOCAL' : `${objectKindLabel(activeObject.typeDescription).toUpperCase()} · ${activeObject.schemaName}`}</div><h1>{activeObject.objectName}</h1><span>{activeObject.isLocal ? 'Código analizado localmente · no recuperado de SQL Server' : activeObject.typeDescription} {activeObject.modifyDate ? `· Modificado ${new Date(activeObject.modifyDate).toLocaleString()}` : ''}</span></div></div>
              <div className="object-actions">
                <label className="compat-select"><span>Parser</span><select value={compatibilityLevel} onChange={(event) => void changeCompatibility(Number(event.target.value))}>{COMPATIBILITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><ChevronDown size={13} /></label>
                <button type="button" className="icon-button" onClick={() => void reanalyze()} disabled={analyzing} title="Volver a analizar" aria-label="Volver a analizar">{analyzing ? <span className="spinner dark" /> : <RefreshCw size={16} />}</button>
                <button type="button" className="icon-button" onClick={() => void copyCode()} title="Copiar código" aria-label="Copiar código">{copied ? <Check size={16} /> : <Copy size={16} />}</button>
                <button type="button" className="icon-button" onClick={downloadCode} title="Descargar SQL" aria-label="Descargar SQL"><ArrowDownToLine size={16} /></button>
                <button ref={fullscreenButtonRef} type="button" className="icon-button" onClick={() => void toggleFullscreenView()} title={isViewFullscreen ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa'} aria-label={isViewFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'} aria-pressed={isViewFullscreen}>{isViewFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
              </div>
            </div>
            <div className="analysis-summary">
              <div><span className={`summary-status ${analysis?.isValid ? 'valid' : 'warning'}`} />{analyzing ? 'Analizando T-SQL…' : analysis ? (analysis.isValid ? 'Sintaxis analizada' : 'Análisis con diagnósticos') : (activeObject.isLocal ? 'Fuente local analizada' : 'Código recuperado')}</div>
              <span><Braces size={14} /> {analysis?.nodes.length ?? '—'} nodos</span>
              <span><Workflow size={14} /> {analysis?.edges.length ?? '—'} conexiones</span>
              <span><Network size={14} /> {analysis?.dependencies.length ?? '—'} dependencias</span>
              <span><Database size={14} /> {analysis?.lineage.edges.length ?? '—'} relaciones de datos</span>
              <span><ShieldCheck size={14} /> {analysis?.qualityFindings.length ?? '—'} hallazgos de calidad</span>
              <span><Layers3 size={14} /> {analysis?.parserVersion ?? `T-SQL ${compatibilityLevel}`}</span>
            </div>
            <WorkspaceTabs
              activeTab={activeTab}
              counts={{
                nodes: analysis?.nodes.length ?? 0,
                dependencies: analysis?.dependencies.length ?? 0,
                lineageEdges: analysis?.lineage.edges.length ?? 0,
                qualityFindings: analysis?.qualityFindings.length ?? 0,
              }}
              onSelectTab={handleSelectTab}
            />
            <div
              className="tab-panel"
              role="tabpanel"
              id={workspacePanelId(activeTab)}
              aria-labelledby={workspaceTabId(activeTab)}
            >
              {loadingObject ? (
                <div className="panel-loading" role="status" aria-live="polite"><span className="spinner dark" aria-hidden="true" /> Recuperando definición SQL…</div>
              ) : activeTab === 'code' || activeTab === 'split' ? (
                <div className={activeTab === 'split' ? 'split-workspace' : 'split-workspace single-pane'} ref={splitContainerRef}>
                  <div
                    className="split-pane split-pane-code"
                    style={activeTab === 'split' ? { flexBasis: `${splitRatio}%` } : undefined}
                  >
                    {editorPanel}
                  </div>
                  {activeTab === 'split' && (
                    <>
                      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
                      <div
                        className="split-divider"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Ajustar ancho entre código y diagrama"
                        aria-valuemin={28}
                        aria-valuemax={72}
                        aria-valuenow={Math.round(splitRatio)}
                        tabIndex={0}
                        title="Arrastra para ajustar el ancho · doble clic para restablecer"
                        onPointerDown={handleSplitterPointerDown}
                        onKeyDown={handleSplitterKeyDown}
                        onDoubleClick={resetSplitRatio}
                      />
                      <div className="split-pane split-pane-diagram">{flowPanel}</div>
                    </>
                  )}
                </div>
              ) : activeTab === 'diagram' ? (
                flowPanel
              ) : activeTab === 'dependencies' ? (
                <div className="dependencies-panel">
                  <div className="dependency-intro">
                    <div><h2>Objetos relacionados</h2><p>{activeObject.isLocal ? 'Referencias detectadas en la fuente local. La exploración recursiva contra SQL Server no está disponible para fuentes locales.' : 'Referencias directas reconocidas durante el análisis estático del AST.'}</p></div>
                    <div className="dependency-intro-actions">
                      <button type="button" className="secondary-action" onClick={() => void openDependencyMap()} disabled={exploringDependencies || activeObject.isLocal} title={activeObject.isLocal ? 'Disponible solo para objetos recuperados de SQL Server' : undefined}>{exploringDependencies ? 'Explorando…' : 'Explorar recursivamente'} <Layers3 size={14} /></button>
                      <button type="button" className="secondary-action" onClick={() => void openImpactMap()} disabled={exploringDependencies || activeObject.isLocal} title={activeObject.isLocal ? 'Disponible solo para objetos recuperados de SQL Server' : 'Objetos que dependen de este objeto, directa o indirectamente'}>{exploringDependencies ? 'Explorando…' : 'Impacto inverso'} <ArrowLeftRight size={14} /></button>
                      {exploringDependencies && (
                        <button type="button" className="cancel-action" onClick={cancelDependencyExploration}>Cancelar</button>
                      )}
                    </div>
                  </div>
                  {!analysis || analysis.dependencies.length === 0 ? <div className="empty-state"><Network size={28} /><strong>No se detectaron dependencias</strong><span>El análisis estático no encontró referencias reconocibles o el objeto no contiene dependencias directas.</span></div> : (
                    <div className="dependency-groups">
                      {[{ title: 'Tablas y vistas', items: groupedDependencies.tables, icon: <Table2 size={17} />, color: 'blue' }, { title: 'Procedimientos', items: groupedDependencies.procedures, icon: <Braces size={17} />, color: 'violet' }, { title: 'Funciones', items: groupedDependencies.functions, icon: <Code2 size={17} />, color: 'green' }].filter((group) => group.items.length > 0).map((group) => (
                        <section className="dependency-group" key={group.title}><div className="dependency-group-title"><span className={`dependency-group-icon ${group.color}`}>{group.icon}</span><strong>{group.title}</strong><span>{group.items.length}</span></div>{group.items.map((item) => <button type="button" className="dependency-row" key={`${item.kind}-${item.name}-${item.line}`} onClick={() => jumpToLine(item.line)}><span>{item.name}</span><small>Línea {item.line}</small><ArrowLeftRight size={14} /></button>)}</section>
                      ))}
                    </div>
                  )}
                </div>
              ) : activeTab === 'dependency-map' ? (
                <Suspense fallback={<PanelLoading label="Cargando mapa de dependencias…" />}>
                  <DependencyGraphView
                    graph={dependencyGraph}
                    loading={exploringDependencies}
                    theme={resolvedTheme}
                    mode={graphMode}
                    onEdgeSelect={jumpToLine}
                    onCancel={cancelDependencyExploration}
                  />
                </Suspense>
              ) : activeTab === 'quality' ? (
                <Suspense fallback={<PanelLoading label="Cargando reglas de calidad…" />}>
                  <QualityPanel
                    findings={analysis?.qualityFindings ?? []}
                    onLineSelect={jumpToLine}
                  />
                </Suspense>
              ) : activeTab === 'diff' ? (
                <Suspense fallback={<PanelLoading label="Cargando comparador de versiones…" />}>
                  <VersionDiffPanel
                    key={`${activeObject.schemaName}.${activeObject.objectName}`}
                    baseDefinition={activeObject.definition}
                    baseAnalysis={analysis}
                    compatibilityLevel={compatibilityLevel}
                  />
                </Suspense>
              ) : (
                <Suspense fallback={<PanelLoading label="Cargando linaje de datos…" />}>
                  <DataLineageView lineage={analysis?.lineage ?? null} theme={resolvedTheme} onLineSelect={jumpToLine} />
                </Suspense>
              )}
            </div>
            {analysis?.notes && analysis.notes.length > 0 && <div className="analysis-footnotes"><CircleHelp size={14} /><span>{analysis.isFlowComplete ? analysis.notes[0] : `Flujo parcial. ${analysis.notes.find((note) => /trunc|límite|GOTO|inalcanzable|anidamiento|parser encontró/i.test(note)) ?? analysis.notes[0]}`}</span></div>}
          </div>
        )}
        <footer className="statusbar"><span><span className="status-light" /> {connectionInfo ? 'Sesión SQL activa' : 'Sin conexión SQL'}</span><span>SQL Intelligence Studio <b>0.3.0</b></span></footer>
      </main>

      {localSqlOpen && (
        <LocalSqlDialog
          initialCompatibilityLevel={compatibilityLevel}
          onClose={() => setLocalSqlOpen(false)}
          onAnalyzed={handleLocalSqlAnalyzed}
        />
      )}
    </div>
  );
}
