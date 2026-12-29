import { describe, expect, it } from 'vitest';
import {
  KG_PER_LB,
  LB_PER_KG,
  convertWeight,
  formatWeightDisplay
} from './weightConverter';

describe('weightConverter', () => {
  it('converts pounds to kilograms using the exact avoirdupois factor', () => {
    expect(convertWeight(1, 'lb-to-kg')).toBeCloseTo(KG_PER_LB, 8);
    expect(convertWeight(50, 'lb-to-kg')).toBeCloseTo(22.6796185, 6);
    expect(convertWeight(0, 'lb-to-kg')).toBe(0);
  });

  it('converts kilograms to pounds accurately', () => {
    expect(convertWeight(1, 'kg-to-lb')).toBeCloseTo(LB_PER_KG, 8);
    expect(convertWeight(7, 'kg-to-lb')).toBeCloseTo(15.432358, 5);
    expect(convertWeight(23, 'kg-to-lb')).toBeCloseTo(50.70632, 4);
  });

  it('formats common airline luggage weights cleanly', () => {
    expect(formatWeightDisplay('50', 'lb-to-kg')).toBe('22.68 kg');
    expect(formatWeightDisplay('15', 'lb-to-kg')).toBe('6.8 kg');
    expect(formatWeightDisplay('7', 'kg-to-lb')).toBe('15.43 lb');
    expect(formatWeightDisplay('23', 'kg-to-lb')).toBe('50.71 lb');
    expect(formatWeightDisplay('0', 'lb-to-kg')).toBe('0 kg');
    expect(formatWeightDisplay('1,000', 'lb-to-kg')).toBe('453.59 kg');
  });

  it('returns an em dash for empty, invalid, or negative input', () => {
    expect(formatWeightDisplay('', 'lb-to-kg')).toBe('—');
    expect(formatWeightDisplay('   ', 'kg-to-lb')).toBe('—');
    expect(formatWeightDisplay('-5', 'lb-to-kg')).toBe('—');
    expect(formatWeightDisplay('abc', 'kg-to-lb')).toBe('—');
  });
});
