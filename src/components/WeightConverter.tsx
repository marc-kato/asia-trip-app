import { useState } from 'react';
import { ArrowLeftRight, Scale } from 'lucide-react';
import {
  DEFAULT_KG_AMOUNT,
  DEFAULT_LB_AMOUNT,
  KG_PRESETS,
  LB_PRESETS,
  formatWeightDisplay,
  type WeightDirection
} from '../lib/weightConverter';

interface WeightConverterProps {
  embedded?: boolean;
}

export function WeightConverter({ embedded = false }: WeightConverterProps) {
  const [direction, setDirection] = useState<WeightDirection>('lb-to-kg');
  const [amountText, setAmountText] = useState<string>(DEFAULT_LB_AMOUNT);

  const isLbToKg = direction === 'lb-to-kg';
  const presets = isLbToKg ? LB_PRESETS : KG_PRESETS;
  const convertedDisplay = formatWeightDisplay(amountText, direction);

  function switchDirection(next: WeightDirection) {
    if (next === direction) return;
    setDirection(next);
    if (next === 'kg-to-lb' && amountText === DEFAULT_LB_AMOUNT) {
      setAmountText(DEFAULT_KG_AMOUNT);
    } else if (next === 'lb-to-kg' && amountText === DEFAULT_KG_AMOUNT) {
      setAmountText(DEFAULT_LB_AMOUNT);
    }
  }

  function toggleDirection() {
    switchDirection(isLbToKg ? 'kg-to-lb' : 'lb-to-kg');
  }

  return (
    <section className={embedded ? 'space-y-3' : 'space-y-2'}>
      {embedded ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-500">
            {isLbToKg ? 'Pounds (lb) → Kilograms (kg)' : 'Kilograms (kg) → Pounds (lb)'}
          </span>
          <span className="text-[11px] font-medium text-slate-400">
            Luggage &amp; shopping
          </span>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Scale className="w-4 h-4 text-teal-700" />
            Weight Converter
          </h2>
          <span className="text-[11px] font-medium text-slate-400">
            Luggage &amp; shopping
          </span>
        </div>
      )}

      <div className={embedded ? 'space-y-3' : 'bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs'}>
        {/* Direction selector pills */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => switchDirection('lb-to-kg')}
            className={`py-1.5 rounded-xl text-xs font-semibold border transition ${
              isLbToKg
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-slate-50 text-slate-700 border-slate-200'
            }`}
          >
            lb → kg
          </button>
          <button
            type="button"
            onClick={() => switchDirection('kg-to-lb')}
            className={`py-1.5 rounded-xl text-xs font-semibold border transition ${
              !isLbToKg
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-slate-50 text-slate-700 border-slate-200'
            }`}
          >
            kg → lb
          </button>
        </div>

        {/* Weight input & Swap button */}
        <div className="flex items-center gap-2">
          <div className="flex items-center flex-1 min-w-0 rounded-xl border border-slate-300 bg-white focus-within:ring-2 focus-within:ring-teal-600 focus-within:border-teal-600 overflow-hidden">
            <span className="px-3 py-2.5 text-xs font-bold text-slate-500 bg-slate-50 border-r border-slate-200 select-none shrink-0">
              {isLbToKg ? 'lb' : 'kg'}
            </span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              aria-label={isLbToKg ? 'Weight in pounds' : 'Weight in kilograms'}
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              placeholder="0"
              className="w-full min-w-0 px-3 py-2.5 text-base font-bold bg-transparent focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={toggleDirection}
            aria-label="Swap weight units"
            className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 shrink-0"
          >
            <ArrowLeftRight className="w-4 h-4" />
          </button>
        </div>

        {/* Converted output */}
        <div className="rounded-xl bg-teal-50/70 border border-teal-100 px-3.5 py-2.5 flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-teal-900">
            {isLbToKg ? 'In Kilograms' : 'In Pounds'}
          </span>
          <span className="text-lg font-bold text-teal-900 tabular-nums">{convertedDisplay}</span>
        </div>

        {/* Quick presets */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1.5 flex-wrap">
            {presets.map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setAmountText(String(val))}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-700"
              >
                {val} {isLbToKg ? 'lb' : 'kg'}
              </button>
            ))}
          </div>
          <span className="text-[10px] text-slate-400 shrink-0">
            {isLbToKg ? '1 lb = 0.45 kg' : '1 kg = 2.20 lb'}
          </span>
        </div>

        {/* Airline luggage reference */}
        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>Carry-on: 7 kg ≈ 15.4 lb</span>
          <span>Checked: 23 kg ≈ 50.7 lb</span>
        </div>
      </div>
    </section>
  );
}
