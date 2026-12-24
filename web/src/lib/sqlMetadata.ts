import type { SqlObjectDefinition } from './types';

export const COMPATIBILITY_OPTIONS = [
  { value: 100, label: 'SQL Server 2008 / 2008 R2 · T-SQL 100' },
  { value: 110, label: 'SQL Server 2012 · T-SQL 110' },
  { value: 120, label: 'SQL Server 2014 · T-SQL 120' },
  { value: 130, label: 'SQL Server 2016 · T-SQL 130' },
  { value: 140, label: 'SQL Server 2017 · T-SQL 140' },
  { value: 150, label: 'SQL Server 2019 · T-SQL 150' },
  { value: 160, label: 'SQL Server 2022 · T-SQL 160' },
  { value: 170, label: 'SQL Server 2025 · T-SQL 170' },
  { value: 180, label: 'T-SQL 180 · versión más reciente de ScriptDom' },
] as const;

const COMPATIBILITY_THRESHOLDS = [
  [18, 180],
  [17, 170],
  [16, 160],
  [15, 150],
  [14, 140],
  [13, 130],
  [12, 120],
  [11, 110],
] as const;

export function compatibilityFromProductVersion(version: string): number {
  const major = Number(version.split('.')[0]);
  if (!Number.isFinite(major)) return 100;
  return COMPATIBILITY_THRESHOLDS.find(([minMajor]) => major >= minMajor)?.[1] ?? 100;
}

export type ObjectKindTone = 'procedure' | 'view' | 'function';

const OBJECT_KIND_LABELS: Record<ObjectKindTone, string> = {
  procedure: 'Procedimiento',
  view: 'Vista',
  function: 'Función',
};

function objectKindToneFromType(type: string): ObjectKindTone | null {
  if (type.includes('PROCEDURE')) return 'procedure';
  if (type === 'VIEW') return 'view';
  if (type.includes('FUNCTION')) return 'function';
  return null;
}

export function objectKindLabel(type: string): string {
  const tone = objectKindToneFromType(type);
  return tone ? OBJECT_KIND_LABELS[tone] : type;
}

export function objectKindTone(type: string): ObjectKindTone {
  return objectKindToneFromType(type) ?? 'function';
}

export const UNAVAILABLE_DEFINITION_CODES = [
  'OBJECT_ENCRYPTED',
  'VIEW_DEFINITION_DENIED',
  'DEFINITION_UNAVAILABLE',
] as const;

export function isUnavailableDefinitionCode(code: string): boolean {
  return (UNAVAILABLE_DEFINITION_CODES as readonly string[]).includes(code);
}

export interface AllowedHostParts {
  host: string;
  port?: number;
}

export function parseAllowedHostEntry(entry: string): AllowedHostParts {
  const normalized = entry.trim();
  if (!normalized) return { host: '' };

  const bracketed = /^\[([^\]]+)\]:(\d+)$/.exec(normalized);
  if (bracketed) {
    return { host: bracketed[1], port: Number(bracketed[2]) };
  }

  const colonCount = (normalized.match(/:/g) ?? []).length;
  if (colonCount === 1) {
    const [host, portText] = normalized.split(':');
    const port = Number(portText);
    if (host && Number.isInteger(port) && port >= 1 && port <= 65535) {
      return { host, port };
    }
  }

  return { host: normalized };
}

export function matchingAllowedHost(entries: readonly string[], host: string, port: number): string {
  const target = host.trim().toLowerCase();
  if (!target) return '';
  return entries.find((entry) => {
    const parsed = parseAllowedHostEntry(entry);
    return parsed.host.toLowerCase() === target && (parsed.port === undefined || parsed.port === port);
  }) ?? '';
}

export function createLocalSqlObject(fileName: string, sql: string): SqlObjectDefinition {
  const trimmedName = fileName.trim();
  const objectName = trimmedName.replace(/\.sql$/i, '') || 'consulta_local';
  return {
    schemaName: 'local',
    objectName,
    objectType: 'LOCAL',
    typeDescription: 'Fuente local',
    isEncrypted: false,
    definition: sql,
    modifyDate: null,
    isLocal: true,
  };
}
