import { useState } from 'react';
import { Coins, Ruler, Scale, X } from 'lucide-react';
import type { City } from '../data/types';
import { CurrencyConverter } from './CurrencyConverter';
import { LengthConverter } from './LengthConverter';
import { ModalShell } from './ModalShell';
import { WeightConverter } from './WeightConverter';

type ConverterTab = 'currency' | 'weight' | 'length';

interface CurrencyModalProps {
  city: City;
  onClose: () => void;
}

export function CurrencyModal({ city, onClose }: CurrencyModalProps) {
  const [activeTab, setActiveTab] = useState<ConverterTab>('currency');

  return (
    <ModalShell onClose={onClose} ariaLabel="Offline Travel Converter" maxWidthClass="sm:max-w-sm">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            {activeTab === 'currency' ? (
              <Coins className="w-4 h-4 text-teal-700 shrink-0" />
            ) : activeTab === 'weight' ? (
              <Scale className="w-4 h-4 text-teal-700 shrink-0" />
            ) : (
              <Ruler className="w-4 h-4 text-teal-700 shrink-0" />
            )}
            Travel Converter
          </h2>
          <p className="text-[11px] text-slate-500 truncate mt-0.5">
            {activeTab === 'currency'
              ? `Defaulted for ${city.name} · works offline`
              : activeTab === 'weight'
                ? 'Pounds ↔ Kilograms · works offline'
                : 'Inches ↔ Centimeters · works offline'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close converter"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Currency / Weight / Length Tab Switcher */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 shrink-0">
        <div
          role="tablist"
          aria-label="Converter type"
          className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'currency'}
            onClick={() => setActiveTab('currency')}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              activeTab === 'currency'
                ? 'bg-teal-700 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Coins className="w-3.5 h-3.5 shrink-0" />
            Currency
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'weight'}
            onClick={() => setActiveTab('weight')}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              activeTab === 'weight'
                ? 'bg-teal-700 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Scale className="w-3.5 h-3.5 shrink-0" />
            lb / kg
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'length'}
            onClick={() => setActiveTab('length')}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              activeTab === 'length'
                ? 'bg-teal-700 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Ruler className="w-3.5 h-3.5 shrink-0" />
            in / cm
          </button>
        </div>
      </div>

      <div className="p-4 overflow-y-auto">
        <div role="tabpanel" hidden={activeTab !== 'currency'}>
          <CurrencyConverter city={city} embedded />
        </div>
        <div role="tabpanel" hidden={activeTab !== 'weight'}>
          <WeightConverter embedded />
        </div>
        <div role="tabpanel" hidden={activeTab !== 'length'}>
          <LengthConverter embedded />
        </div>
      </div>
    </ModalShell>
  );
}
