import { useEffect, useState } from 'react';
import { Car, Loader2, MapPin, Phone, X } from 'lucide-react';
import type { City } from '../data/types';
import {
  fetchTaxiLocalInfo,
  getLocalLanguageForCity,
  type TaxiLocalInfo
} from '../lib/placeDetails';
import { ModalShell } from './ModalShell';

export interface TaxiCardTarget {
  name: string;
  address: string | null;
  googlePlaceId: string | null;
  phone: string | null;
  city: City | null;
}

interface TaxiCardModalProps {
  target: TaxiCardTarget;
  onClose: () => void;
}

export function TaxiCardModal({ target, onClose }: TaxiCardModalProps) {
  const localLang = getLocalLanguageForCity(target.city);
  const [loading, setLoading] = useState(Boolean(target.googlePlaceId && localLang && navigator.onLine));
  const [localInfo, setLocalInfo] = useState<TaxiLocalInfo | null>(null);

  useEffect(() => {
    if (!target.googlePlaceId || !localLang) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void fetchTaxiLocalInfo(target.googlePlaceId, localLang.code)
      .then((res) => {
        if (!cancelled) setLocalInfo(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target.googlePlaceId, localLang?.code]);

  const hasDistinctLocalName = Boolean(
    localInfo?.localName &&
      localInfo.localName.trim().toLowerCase() !== target.name.trim().toLowerCase()
  );

  return (
    <ModalShell onClose={onClose} ariaLabel="Show to Taxi">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-900 text-white">
        <div className="inline-flex items-center gap-2">
          <Car className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="text-sm font-bold tracking-wide">
            Show to Driver{localLang ? ` · ${localLang.label}` : ''}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close taxi card"
          className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-5 overflow-y-auto space-y-4">
        {loading ? (
          <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
            Loading local language address…
          </div>
        ) : (
          <>
            {/* Local Script Primary Block */}
            {localInfo && (localInfo.localName || localInfo.localAddress) ? (
              <div className="rounded-2xl bg-amber-50 border-2 border-amber-300 p-4 space-y-2.5">
                {localInfo.localName && (
                  <div className="text-2xl sm:text-3xl font-extrabold text-slate-950 leading-snug break-words">
                    {localInfo.localName}
                  </div>
                )}
                {localInfo.localAddress && (
                  <div className="text-base sm:text-lg font-semibold text-slate-800 leading-relaxed break-words flex items-start gap-2">
                    <MapPin className="w-5 h-5 text-amber-700 shrink-0 mt-1" />
                    <span>{localInfo.localAddress}</span>
                  </div>
                )}
              </div>
            ) : null}

            {/* English Reference Block (Primary when no distinct local script is loaded) */}
            <div
              className={`rounded-2xl border p-4 space-y-1.5 ${
                localInfo && (localInfo.localName || localInfo.localAddress)
                  ? 'bg-slate-50 border-slate-200'
                  : 'bg-amber-50 border-2 border-amber-300'
              }`}
            >
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {hasDistinctLocalName || localInfo?.localAddress ? 'English Reference' : 'Destination'}
              </div>
              <div
                className={`font-bold text-slate-900 break-words ${
                  localInfo && (localInfo.localName || localInfo.localAddress)
                    ? 'text-base'
                    : 'text-2xl leading-snug'
                }`}
              >
                {target.name}
              </div>
              {target.address && target.address !== target.name && (
                <div
                  className={`text-slate-700 break-words ${
                    localInfo && (localInfo.localName || localInfo.localAddress)
                      ? 'text-xs'
                      : 'text-base font-medium leading-relaxed'
                  }`}
                >
                  {target.address}
                </div>
              )}
            </div>

            {target.phone && (
              <a
                href={`tel:${target.phone.replace(/[^\d+]/g, '')}`}
                className="w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold inline-flex items-center justify-center gap-2 transition"
              >
                <Phone className="w-4 h-4 text-teal-700" />
                {target.phone}
              </a>
            )}

            {localInfo && (
              <p className="text-[10px] text-slate-400 text-right">Powered by Google</p>
            )}
          </>
        )}
      </div>
    </ModalShell>
  );
}
