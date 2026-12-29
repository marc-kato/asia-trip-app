import { useState } from 'react';
import { ArrowLeftRight, Ruler } from 'lucide-react';
import {
  CM_PRESETS,
  DEFAULT_CM_AMOUNT,
  DEFAULT_IN_AMOUNT,
  IN_PRESETS,
  formatLengthDisplay,
  type LengthDirection
} from '../lib/lengthConverter';

interface LengthConverterProps {
  embedded?: boolean;
}

export function LengthConverter({ embedded = false }: LengthConverterProps) {
  const [direction, setDirection] = useState<LengthDirection>('in-to-cm');
  const [amountText, setAmountText] = useState<string>(DEFAULT_IN_AMOUNT);

  const isInToCm = direction === 'in-to-cm';
  const presets = isInToCm ? IN_PRESETS : CM_PRESETS;
  const convertedDisplay = formatLengthDisplay(amountText, direction);

  function switchDirection(next: LengthDirection) {
    if (next === direction) return;
    setDirection(next);
    if (next === 'cm-to-in' && amountText === DEFAULT_IN_AMOUNT) {
      setAmountText(DEFAULT_CM_AMOUNT);
    } else if (next === 'in-to-cm' && amountText === DEFAULT_CM_AMOUNT) {
      setAmountText(DEFAULT_IN_AMOUNT);
    }
  }

  function toggleDirection() {
    switchDirection(isInToCm ? 'cm-to-in' : 'in-to-cm');
  }

  return (
    <section className={embedded ? 'space-y-3' : 'space-y-2'}>
      {embedded ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-500">
            {isInToCm ? 'Inches (in) → Centimeters (cm)' : 'Centimeters (cm) → Inches (in)'}
          </span>
          <span className="text-[11px] font-medium text-slate-400">
            Bag sizes &amp; shopping
          </span>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Ruler className="w-4 h-4 text-teal-700" />
            Length Converter
          </h2>
          <span className="text-[11px] font-medium text-slate-400">
            Bag sizes &amp; shopping
          </span>
        </div>
      )}

      <div className={embedded ? 'space-y-3' : 'bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs'}>
        {/* Direction selector pills */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => switchDirection('in-to-cm')}
            className={`py-1.5 rounded-xl text-xs font-semibold border transition ${
              isInToCm
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-slate-50 text-slate-700 border-slate-200'
            }`}
          >
            in → cm
          </button>
          <button
            type="button"
            onClick={() => switchDirection('cm-to-in')}
            className={`py-1.5 rounded-xl text-xs font-semibold border transition ${
              !isInToCm
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-slate-50 text-slate-700 border-slate-200'
            }`}
          >
            cm → in
          </button>
        </div>

        {/* Length input & Swap button */}
        <div className="flex items-center gap-2">
          <div className="flex items-center flex-1 min-w-0 rounded-xl border border-slate-300 bg-white focus-within:ring-2 focus-within:ring-teal-600 focus-within:border-teal-600 overflow-hidden">
            <span className="px-3 py-2.5 text-xs font-bold text-slate-500 bg-slate-50 border-r border-slate-200 select-none shrink-0">
              {isInToCm ? 'in' : 'cm'}
            </span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              aria-label={isInToCm ? 'Length in inches' : 'Length in centimeters'}
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              placeholder="0"
              className="w-full min-w-0 px-3 py-2.5 text-base font-bold bg-transparent focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={toggleDirection}
            aria-label="Swap length units"
            className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 shrink-0"
          >
            <ArrowLeftRight className="w-4 h-4" />
          </button>
        </div>

        {/* Converted output */}
        <div className="rounded-xl bg-teal-50/70 border border-teal-100 px-3.5 py-2.5 flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-teal-900">
            {isInToCm ? 'In Centimeters' : 'In Inches'}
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
                {val} {isInToCm ? 'in' : 'cm'}
              </button>
            ))}
          </div>
          <span className="text-[10px] text-slate-400 shrink-0">
            {isInToCm ? '1 in = 2.54 cm' : '1 cm = 0.39 in'}
          </span>
        </div>

        {/* Airline luggage dimension reference */}
        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>Carry-on: 56 cm ≈ 22 in</span>
          <span>Checked: 158 cm ≈ 62 in</span>
        </div>
      </div>
    </section>
  );
}
