export type WeightDirection = 'lb-to-kg' | 'kg-to-lb';

/** Exact international avoirdupois pound in kilograms. */
export const KG_PER_LB = 0.45359237;
export const LB_PER_KG = 1 / KG_PER_LB;

export const LB_PRESETS = [15, 35, 50, 70] as const;
export const KG_PRESETS = [7, 10, 20, 23] as const;

export const DEFAULT_LB_AMOUNT = '50';
export const DEFAULT_KG_AMOUNT = '7';

export function convertWeight(value: number, direction: WeightDirection): number {
  return direction === 'lb-to-kg' ? value * KG_PER_LB : value * LB_PER_KG;
}

export function formatWeightDisplay(amountText: string, direction: WeightDirection): string {
  const trimmed = amountText.trim();
  if (trimmed === '') return '—';
  const numeric = Number(trimmed.replace(/,/g, ''));
  if (!Number.isFinite(numeric) || numeric < 0) return '—';

  const converted = convertWeight(numeric, direction);
  const unit = direction === 'lb-to-kg' ? 'kg' : 'lb';
  const formatted = converted.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  });
  return `${formatted} ${unit}`;
}
