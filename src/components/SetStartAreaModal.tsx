import { useState, type FormEvent } from 'react';
import { Building2, MapPin, X } from 'lucide-react';
import type { City } from '../data/types';
import type { SavedMapOrigin } from '../lib/mapOriginPrefs';
import { formatShortPinName } from '../lib/mapPins';
import { ModalShell } from './ModalShell';
import { PlaceSearchBox } from './PlaceSearchBox';

interface HotelPinOption {
  key: string;
  name: string;
  isUserHotel?: boolean;
}

interface SetStartAreaModalProps {
  city: City;
  autoOriginKey: string;
  autoLabel: string;
  currentSavedOrigin: SavedMapOrigin;
  hotelPins: HotelPinOption[];
  onClose: () => void;
  onSelectOrigin: (origin: SavedMapOrigin) => void;
}

export function SetStartAreaModal({
  city,
  autoOriginKey,
  autoLabel,
  currentSavedOrigin,
  hotelPins,
  onClose,
  onSelectOrigin
}: SetStartAreaModalProps) {
  const [areaName, setAreaName] = useState('');
  const [lat, setLat] = useState<number | null>(null);
  const [lng, setLng] = useState<number | null>(null);

  const isAuto = currentSavedOrigin.type === 'auto';
  const activeCustomName =
    currentSavedOrigin.type === 'custom' ? formatShortPinName(currentSavedOrigin.name) : null;

  function handleSubmitResolvedCoords(e: FormEvent) {
    e.preventDefault();
    if (lat === null || lng === null) return;
    const label = areaName.trim() || `Pinned Area (${city.name})`;
    onSelectOrigin({ type: 'custom', name: label, lat, lng });
    onClose();
  }

  return (
    <ModalShell onClose={onClose} ariaLabel={`Starting Location in ${city.name}`}>
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900 truncate">
            Starting Location · {city.name}
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Sets where distances and directions start from on this device.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close starting location modal"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <form onSubmit={handleSubmitResolvedCoords} className="p-5 overflow-y-auto space-y-4">
        {/* Quick Pick: City Hotels or City Center fallback (1 tap, no duplicates) */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-700">Quick Pick</span>
          <div className="flex flex-wrap gap-1.5">
            {hotelPins.length > 0 ? (
              hotelPins.map((h) => {
                const isDefaultHotel = h.key === autoOriginKey;
                const active = isDefaultHotel
                  ? isAuto || (currentSavedOrigin.type === 'pin' && currentSavedOrigin.pinKey === h.key)
                  : currentSavedOrigin.type === 'pin' && currentSavedOrigin.pinKey === h.key;
                return (
                  <button
                    key={h.key}
                    type="button"
                    onClick={() => {
                      onSelectOrigin(isDefaultHotel ? { type: 'auto' } : { type: 'pin', pinKey: h.key });
                      onClose();
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
                      active
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-teal-600'
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate max-w-[200px]">
                      {h.name}
                      {h.isUserHotel ? ' (My Stay)' : ''}
                    </span>
                  </button>
                );
              })
            ) : (
              <button
                type="button"
                onClick={() => {
                  onSelectOrigin({ type: 'auto' });
                  onClose();
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
                  isAuto
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-teal-600'
                }`}
              >
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                {autoLabel}
              </button>
            )}
          </div>
          {activeCustomName && (
            <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-xl px-2.5 py-1">
              <MapPin className="w-3 h-3 shrink-0" />
              <span className="truncate">Current start: {activeCustomName}</span>
            </div>
          )}
        </div>

        {/* 1-Tap Neighborhood / Station / Place Search */}
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          <PlaceSearchBox
            city={city}
            label={`Search Neighborhood, Station, or Place in ${city.name}`}
            placeholder={`Search an area or station in ${city.name}…`}
            locationText={areaName}
            lat={lat}
            lng={lng}
            onLocationTextChange={setAreaName}
            onSelectPlace={(place) => {
              onSelectOrigin({
                type: 'custom',
                name: place.name,
                lat: place.lat,
                lng: place.lng
              });
              onClose();
            }}
            onCoordsChange={(nextLat, nextLng) => {
              setLat(nextLat);
              setLng(nextLng);
            }}
          />
          <p className="text-[11px] text-slate-400">
            Tap any search result to set it immediately, or tap My Location on the map for your current spot.
          </p>
        </div>

        {/* Only shown when coordinates were parsed from a pasted Google Maps link without auto-enrichment */}
        {lat !== null && lng !== null && (
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition"
            >
              Set as Start
            </button>
          </div>
        )}
      </form>
    </ModalShell>
  );
}
