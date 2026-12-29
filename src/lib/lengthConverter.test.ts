import { describe, expect, it } from 'vitest';
import {
  CM_PER_IN,
  IN_PER_CM,
  convertLength,
  formatLengthDisplay
} from './lengthConverter';

describe('lengthConverter', () => {
  it('converts inches to centimeters using the exact international factor', () => {
    expect(convertLength(1, 'in-to-cm')).toBeCloseTo(CM_PER_IN, 8);
    expect(convertLength(22, 'in-to-cm')).toBeCloseTo(55.88, 6);
    expect(convertLength(0, 'in-to-cm')).toBe(0);
  });

  it('converts centimeters to inches accurately', () => {
    expect(convertLength(1, 'cm-to-in')).toBeCloseTo(IN_PER_CM, 8);
    expect(convertLength(56, 'cm-to-in')).toBeCloseTo(22.047244, 5);
    expect(convertLength(158, 'cm-to-in')).toBeCloseTo(62.204724, 5);
  });

  it('formats common airline luggage dimensions cleanly', () => {
    expect(formatLengthDisplay('22', 'in-to-cm')).toBe('55.88 cm');
    expect(formatLengthDisplay('10', 'in-to-cm')).toBe('25.4 cm');
    expect(formatLengthDisplay('56', 'cm-to-in')).toBe('22.05 in');
    expect(formatLengthDisplay('158', 'cm-to-in')).toBe('62.2 in');
    expect(formatLengthDisplay('0', 'in-to-cm')).toBe('0 cm');
    expect(formatLengthDisplay('1,000', 'in-to-cm')).toBe('2,540 cm');
  });

  it('returns an em dash for empty, invalid, or negative input', () => {
    expect(formatLengthDisplay('', 'in-to-cm')).toBe('—');
    expect(formatLengthDisplay('   ', 'cm-to-in')).toBe('—');
    expect(formatLengthDisplay('-3', 'in-to-cm')).toBe('—');
    expect(formatLengthDisplay('abc', 'cm-to-in')).toBe('—');
  });
});
