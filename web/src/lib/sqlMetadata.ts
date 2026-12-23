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
