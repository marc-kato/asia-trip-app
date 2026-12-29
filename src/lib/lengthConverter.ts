export type LengthDirection = 'in-to-cm' | 'cm-to-in';

/** Exact international inch in centimeters. */
export const CM_PER_IN = 2.54;
export const IN_PER_CM = 1 / CM_PER_IN;

export const IN_PRESETS = [9, 14, 22, 62] as const;
export const CM_PRESETS = [25, 45, 56, 158] as const;

export const DEFAULT_IN_AMOUNT = '22';
export const DEFAULT_CM_AMOUNT = '56';

export function convertLength(value: number, direction: LengthDirection): number {
  return direction === 'in-to-cm' ? value * CM_PER_IN : value * IN_PER_CM;
}

export function formatLengthDisplay(amountText: string, direction: LengthDirection): string {
  const trimmed = amountText.trim();
  if (trimmed === '') return '—';
  const numeric = Number(trimmed.replace(/,/g, ''));
  if (!Number.isFinite(numeric) || numeric < 0) return '—';

  const converted = convertLength(numeric, direction);
  const unit = direction === 'in-to-cm' ? 'cm' : 'in';
  const formatted = converted.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  });
  return `${formatted} ${unit}`;
}
