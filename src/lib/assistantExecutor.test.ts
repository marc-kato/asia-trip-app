import { describe, expect, it } from 'vitest';
import {
  parseItemCategory,
  parseItemScope,
  parseItemStatus,
  parseTransitMode
} from './assistantExecutor';

describe('assistantExecutor enum allowlist parsers', () => {
  it('accepts valid categories and rejects invalid or non-string values', () => {
    expect(parseItemCategory('food')).toBe('food');
    expect(parseItemCategory('transit')).toBe('transit');
    expect(parseItemCategory('bars')).toBe('bars');
    expect(parseItemCategory('sight')).toBe('sight');
    expect(parseItemCategory('special')).toBe('special');
    expect(parseItemCategory('activity')).toBe('activity');
    expect(parseItemCategory('hacked')).toBeNull();
    expect(parseItemCategory(null)).toBeNull();
    expect(parseItemCategory(123)).toBeNull();
  });

  it('accepts valid transit modes and rejects unknown values', () => {
    expect(parseTransitMode('plane')).toBe('plane');
    expect(parseTransitMode('car')).toBe('car');
    expect(parseTransitMode('train')).toBe('train');
    expect(parseTransitMode('boat')).toBe('boat');
    expect(parseTransitMode('rocket')).toBeNull();
    expect(parseTransitMode(undefined)).toBeNull();
  });

  it('accepts valid statuses and scopes and rejects invalid values', () => {
    expect(parseItemStatus('confirmed')).toBe('confirmed');
    expect(parseItemStatus('tentative')).toBe('tentative');
    expect(parseItemStatus('idea')).toBe('idea');
    expect(parseItemStatus('deleted')).toBeNull();

    expect(parseItemScope('all')).toBe('all');
    expect(parseItemScope('individual')).toBe('individual');
    expect(parseItemScope('admin')).toBeNull();
  });
});
