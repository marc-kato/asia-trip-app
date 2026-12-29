import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Bus,
  Calendar,
  CalendarDays,
  Car,
  FileText,
  Plane,
  Search,
  Ship,
  TrainFront,
  X
} from 'lucide-react';
import type { TripData } from '../data/fallbackSeed';
import {
  searchTripData,
  type SearchResultKind,
  type TripSearchResult
} from '../lib/tripSearch';
import { ModalShell } from './ModalShell';

interface SearchModalProps {
  tripData: TripData;
  onSelectResult: (result: TripSearchResult) => void;
  onClose: () => void;
}

type FilterOption = 'all' | SearchResultKind;

const FILTER_OPTIONS: Array<[FilterOption, string]> = [
  ['all', 'All'],
  ['plan', 'Plans'],
  ['stay', 'Stays'],
  ['flight', 'Flights'],
  ['transport', 'Transit'],
  ['doc', 'Docs']
];

function ResultIcon({ result }: { result: TripSearchResult }) {
  if (result.kind === 'stay') return <Building2 className="w-4 h-4 text-teal-700 shrink-0" />;
  if (result.kind === 'flight') return <Plane className="w-4 h-4 text-teal-700 shrink-0" />;
  if (result.kind === 'transport') {
    const tKind = result.transport?.kind;
    if (tKind === 'boat') return <Ship className="w-4 h-4 text-teal-700 shrink-0" />;
    if (tKind === 'car_rental') return <Car className="w-4 h-4 text-teal-700 shrink-0" />;
    if (tKind === 'train') return <TrainFront className="w-4 h-4 text-teal-700 shrink-0" />;
    return <Bus className="w-4 h-4 text-teal-700 shrink-0" />;
  }
  if (result.kind === 'doc') return <FileText className="w-4 h-4 text-teal-700 shrink-0" />;
  if (result.kind === 'travel_day') return <CalendarDays className="w-4 h-4 text-teal-700 shrink-0" />;
  return <Calendar className="w-4 h-4 text-teal-700 shrink-0" />;
}

export function SearchModal({ tripData, onSelectResult, onClose }: SearchModalProps) {
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<FilterOption>('all');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    // Focus after sheet mounts so mobile keyboards and desktop shortcuts feel immediate
    const id = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, []);

  const allMatches = useMemo(() => searchTripData(tripData, query, { limit: 60 }), [tripData, query]);

  const visibleResults = useMemo(() => {
    if (kindFilter === 'all') return allMatches;
    if (kindFilter === 'plan') {
      return allMatches.filter((r) => r.kind === 'plan' || r.kind === 'travel_day');
    }
    return allMatches.filter((r) => r.kind === kindFilter);
  }, [allMatches, kindFilter]);

  const hasQuery = query.trim().length > 0;

  return (
    <ModalShell onClose={onClose} ariaLabel="Search trip" maxHeightClass="max-h-[82%]">
      {/* Search Input Header */}
      <div className="px-4 pt-4 pb-3 border-b border-slate-200 space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search plans, hotels, flights, buses, boats, rentals…"
              aria-label="Search trip offline"
              className="w-full pl-9 pr-8 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
            />
            {hasQuery && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Category Filter Pills (shown only while searching to keep idle state minimal) */}
        {hasQuery && (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {FILTER_OPTIONS.map(([val, label]) => {
              const active = kindFilter === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => setKindFilter(val)}
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap border transition ${
                    active
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Instant Offline Results */}
      <div className="overflow-y-auto flex-1 p-3">
        {!hasQuery ? (
          <div className="py-10 px-4 text-center space-y-1">
            <p className="text-xs font-medium text-slate-600">
              Search everything in your trip—works 100% offline.
            </p>
            <p className="text-[11px] text-slate-400">
              Try a restaurant, hotel, flight, ferry, bus, car rental, or visa.
            </p>
          </div>
        ) : visibleResults.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-slate-500">
            No matches for &ldquo;{query.trim()}&rdquo;.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleResults.map((result) => (
              <button
                key={result.key}
                type="button"
                onClick={() => {
                  onSelectResult(result);
                  onClose();
                }}
                className="w-full text-left px-2.5 py-2.5 hover:bg-slate-50 rounded-xl flex items-start gap-2.5 transition"
              >
                <div className="mt-0.5">
                  <ResultIcon result={result} />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 truncate">
                      {result.title}
                    </span>
                    {result.badge && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 shrink-0">
                        {result.badge}
                      </span>
                    )}
                  </div>
                  {result.subtitle && (
                    <p className="text-xs text-slate-500 line-clamp-1">{result.subtitle}</p>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
