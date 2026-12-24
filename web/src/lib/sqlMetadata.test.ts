import { describe, expect, it } from 'vitest';
import {
  COMPATIBILITY_OPTIONS,
  UNAVAILABLE_DEFINITION_CODES,
  compatibilityFromProductVersion,
  createLocalSqlObject,
  isUnavailableDefinitionCode,
  matchingAllowedHost,
  objectKindLabel,
  objectKindTone,
  parseAllowedHostEntry,
} from './sqlMetadata';

describe('COMPATIBILITY_OPTIONS', () => {
  it('lists every supported compatibility level in ascending order with labels', () => {
    expect(COMPATIBILITY_OPTIONS.map((option) => option.value)).toEqual([100, 110, 120, 130, 140, 150, 160, 170, 180]);
    for (const option of COMPATIBILITY_OPTIONS) {
      expect(option.label.length).toBeGreaterThan(0);
    }
  });
});

describe('compatibilityFromProductVersion', () => {
  it.each([
    ['18.0.1000.6', 180],
    ['17.0.1000.7', 170],
    ['16.0.1000.6', 160],
    ['15.0.2000.5', 150],
    ['14.0.1000.169', 140],
    ['13.0.1601.5', 130],
    ['12.0.2000.8', 120],
    ['11.0.6020.0', 110],
    ['10.50.6000.34', 100],
    ['10.0.1600.22', 100],
  ])('maps product version %s to T-SQL %i', (version, expected) => {
    expect(compatibilityFromProductVersion(version)).toBe(expected);
  });

  it('falls back to 100 for invalid versions', () => {
    expect(compatibilityFromProductVersion('')).toBe(100);
    expect(compatibilityFromProductVersion('unknown')).toBe(100);
    expect(compatibilityFromProductVersion('NaN.1')).toBe(100);
  });
});

describe('objectKindLabel', () => {
  it.each([
    ['SQL_STORED_PROCEDURE', 'Procedimiento'],
    ['SQL_CLR_PROCEDURE', 'Procedimiento'],
    ['VIEW', 'Vista'],
    ['SQL_SCALAR_FUNCTION', 'Función'],
    ['SQL_INLINE_TABLE_VALUED_FUNCTION', 'Función'],
    ['SQL_TABLE_VALUED_FUNCTION', 'Función'],
    ['USER_TABLE', 'USER_TABLE'],
    ['', ''],
  ])('labels %j as %j', (type, expected) => {
    expect(objectKindLabel(type)).toBe(expected);
  });
});

describe('objectKindTone', () => {
  it('maps object types to list display tones', () => {
    expect(objectKindTone('SQL_STORED_PROCEDURE')).toBe('procedure');
    expect(objectKindTone('VIEW')).toBe('view');
    expect(objectKindTone('SQL_SCALAR_FUNCTION')).toBe('function');
    expect(objectKindTone('USER_TABLE')).toBe('function');
  });
});

describe('unavailable definition codes', () => {
  it('recognizes encrypted and permission-specific backend codes only', () => {
    expect(UNAVAILABLE_DEFINITION_CODES).toEqual([
      'OBJECT_ENCRYPTED',
      'VIEW_DEFINITION_DENIED',
      'DEFINITION_UNAVAILABLE',
    ]);
    expect(isUnavailableDefinitionCode('OBJECT_ENCRYPTED')).toBe(true);
    expect(isUnavailableDefinitionCode('VIEW_DEFINITION_DENIED')).toBe(true);
    expect(isUnavailableDefinitionCode('DEFINITION_UNAVAILABLE')).toBe(true);
    expect(isUnavailableDefinitionCode('SQL_UNAVAILABLE')).toBe(false);
  });
});

describe('createLocalSqlObject', () => {
  it('creates a clearly marked local source object without encryption', () => {
    expect(createLocalSqlObject('sp_Ventas.sql', 'SELECT 1')).toEqual({
      schemaName: 'local',
      objectName: 'sp_Ventas',
      objectType: 'LOCAL',
      typeDescription: 'Fuente local',
      isEncrypted: false,
      definition: 'SELECT 1',
      modifyDate: null,
      isLocal: true,
    });
  });

  it('falls back to a default name for blank or extension-only file names', () => {
    expect(createLocalSqlObject('  ', 'SELECT 1').objectName).toBe('consulta_local');
    expect(createLocalSqlObject('.sql', 'SELECT 1').objectName).toBe('consulta_local');
    expect(createLocalSqlObject('vista.SQL', 'SELECT 1').objectName).toBe('vista');
  });
});

describe('allowed host entries', () => {
  it('splits host and optional port including bracketed IPv6', () => {
    expect(parseAllowedHostEntry('sql01.internal')).toEqual({ host: 'sql01.internal' });
    expect(parseAllowedHostEntry('172.0.1.156:1433')).toEqual({ host: '172.0.1.156', port: 1433 });
    expect(parseAllowedHostEntry('[::1]:1433')).toEqual({ host: '::1', port: 1433 });
    expect(parseAllowedHostEntry('::1')).toEqual({ host: '::1' });
    expect(parseAllowedHostEntry('  ')).toEqual({ host: '' });
    expect(parseAllowedHostEntry('host:not-a-port')).toEqual({ host: 'host:not-a-port' });
  });

  it('finds the selected allowed entry by host and matching port', () => {
    const hosts = ['sql01.internal', '172.0.1.156:1433', '[::1]:1433'];
    expect(matchingAllowedHost(hosts, 'SQL01.INTERNAL', 1433)).toBe('sql01.internal');
    expect(matchingAllowedHost(hosts, '172.0.1.156', 1433)).toBe('172.0.1.156:1433');
    expect(matchingAllowedHost(hosts, '172.0.1.156', 1434)).toBe('');
    expect(matchingAllowedHost(hosts, '::1', 1433)).toBe('[::1]:1433');
    expect(matchingAllowedHost(hosts, '', 1433)).toBe('');
  });
});
