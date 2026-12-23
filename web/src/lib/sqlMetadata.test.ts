import { describe, expect, it } from 'vitest';
import {
  COMPATIBILITY_OPTIONS,
  compatibilityFromProductVersion,
  objectKindLabel,
  objectKindTone,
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
