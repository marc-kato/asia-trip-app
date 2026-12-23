import { Coins, X } from 'lucide-react';
import type { City } from '../data/types';
import { CurrencyConverter } from './CurrencyConverter';
import { ModalShell } from './ModalShell';

interface CurrencyModalProps {
  city: City;
  onClose: () => void;
}

export function CurrencyModal({ city, onClose }: CurrencyModalProps) {
  return (
    <ModalShell onClose={onClose} ariaLabel="Offline Currency Converter" maxWidthClass="sm:max-w-sm">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Coins className="w-4 h-4 text-teal-700 shrink-0" />
            Currency Converter
          </h2>
          <p className="text-[11px] text-slate-500 truncate mt-0.5">
            Defaulted for {city.name} · works offline
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close currency converter"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-4 overflow-y-auto">
        <CurrencyConverter city={city} embedded />
      </div>
    </ModalShell>
  );
}
