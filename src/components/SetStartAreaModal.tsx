import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Building2, Crosshair, Loader2, LocateFixed, MapPin, RotateCcw, X } from 'lucide-react';
import type { City } from '../data/types';
import { formatGeolocationError, requestCurrentPosition } from '../lib/geolocation';
import type { SavedMapOrigin } from '../lib/mapOriginPrefs';
import { ModalShell } from './ModalShell';
import { PlaceSearchBox } from './PlaceSearchBox';

interface HotelPinOption {
  key: string;
  name: string;
  isUserHotel?: boolean;
}

interface SetStartAreaModalProps {
  city: City;
  autoLabel: string;
  currentSavedOrigin: SavedMapOrigin;
  hotelPins: HotelPinOption[];
  mapCenter: { lat: number; lng: number } | null;
  cachedGpsCoords?: { lat: number; lng: number } | null;
  onClose: () => void;
  onSelectOrigin: (origin: SavedMapOrigin) => void;
}

export function SetStartAreaModal({
  city,
  autoLabel,
  currentSavedOrigin,
  hotelPins,
  mapCenter,
  cachedGpsCoords = null,
  onClose,
  onSelectOrigin
}: SetStartAreaModalProps) {
  const initialCustom = currentSavedOrigin.type === 'custom' ? currentSavedOrigin : null;
  const [areaName, setAreaName] = useState(initialCustom?.name ?? '');
  const [lat, setLat] = useState<number | null>(initialCustom?.lat ?? null);
  const [lng, setLng] = useState<number | null>(initialCustom?.lng ?? null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function handleUseGps() {
    setLocating(true);
    setError(null);
    const result = await requestCurrentPosition();
    if (!mountedRef.current) return;
    setLocating(false);

    if (result.ok) {
      setLat(result.lat);
      setLng(result.lng);
      setAreaName((prev) => (prev.trim() ? prev : `My Current Area (${city.name})`));
      return;
    }

    if (
      cachedGpsCoords &&
      (result.kind === 'position_unavailable' || result.kind === 'timeout')
    ) {
      setLat(cachedGpsCoords.lat);
      setLng(cachedGpsCoords.lng);
      setAreaName((prev) => (prev.trim() ? prev : `My Current Area (${city.name})`));
      return;
    }

    setError(
      formatGeolocationError(result.kind, {
        fallbackHint: 'Or search a neighborhood / tap Use Map Center below.'
      })
    );
  }

  function handleUseMapCenter() {
    if (!mapCenter) {
      setError('Map center is unavailable. Search a neighborhood or place below.');
      return;
    }
    setError(null);
    setLat(mapCenter.lat);
    setLng(mapCenter.lng);
    setAreaName((prev) => (prev.trim() ? prev : `Pinned Area (${city.name})`));
  }

  function handleSubmitCustom(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = areaName.trim();
    if (!trimmed) {
      setError('Search a neighborhood/place or tap Use GPS / Use Map Center.');
      return;
    }
    if (lat === null || lng === null) {
      setError('Pick a search result, paste coordinates, or tap Use GPS / Use Map Center so the map knows where to center.');
      return;
    }
    onSelectOrigin({ type: 'custom', name: trimmed, lat, lng });
    onClose();
  }

  const isAuto = currentSavedOrigin.type === 'auto';

  return (
    <ModalShell onClose={onClose} ariaLabel={`Default Map Starting Location in ${city.name}`}>
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900 truncate">
            Starting Location · {city.name}
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Centers the map and sorts nearby pins just for you on this device.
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

      <form onSubmit={handleSubmitCustom} className="p-5 overflow-y-auto space-y-4">
        {/* Default / Hotels Quick Pick */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-700">Quick Pick</span>
          <div className="flex flex-wrap gap-1.5">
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
              <RotateCcw className="w-3.5 h-3.5" />
              Auto ({autoLabel})
            </button>
            {hotelPins.map((h) => {
              const active = currentSavedOrigin.type === 'pin' && currentSavedOrigin.pinKey === h.key;
              return (
                <button
                  key={h.key}
                  type="button"
                  onClick={() => {
                    onSelectOrigin({ type: 'pin', pinKey: h.key });
                    onClose();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
                    active
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-teal-600'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate max-w-[180px]">
                    {h.name}
                    {h.isUserHotel ? ' (My Stay)' : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom Area / Exploring a New Neighborhood */}
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          <span className="block text-xs font-semibold text-slate-700">
            Or Set a Custom Area While Exploring
          </span>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleUseGps}
              disabled={locating}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:border-teal-600 text-xs font-semibold text-slate-700 disabled:opacity-60 transition"
            >
              {locating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700" />
              ) : (
                <LocateFixed className="w-3.5 h-3.5 text-blue-600" />
              )}
              {locating ? 'Locating…' : 'Use My GPS'}
            </button>
            <button
              type="button"
              onClick={handleUseMapCenter}
              disabled={!mapCenter}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:border-teal-600 text-xs font-semibold text-slate-700 disabled:opacity-50 transition"
            >
              <Crosshair className="w-3.5 h-3.5 text-teal-700" />
              Use Map Center
            </button>
          </div>

          <PlaceSearchBox
            city={city}
            label={`Search Neighborhood, Station, or Place in ${city.name}`}
            placeholder="Search area, station, or paste Maps link…"
            locationText={areaName}
            lat={lat}
            lng={lng}
            onLocationTextChange={setAreaName}
            onSelectPlace={(place) => {
              setAreaName(place.name);
              setLat(place.lat);
              setLng(place.lng);
              setError(null);
            }}
            onCoordsChange={(nextLat, nextLng) => {
              setLat(nextLat);
              setLng(nextLng);
            }}
          />

          {lat !== null && lng !== null && (
            <div className="flex items-center gap-1.5 text-[11px] text-teal-700 bg-teal-50 border border-teal-200 rounded-xl px-3 py-1.5 font-medium">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                Ready: <strong>{areaName.trim() || 'Custom Area'}</strong> ({lat.toFixed(4)}, {lng.toFixed(4)})
              </span>
            </div>
          )}
        </div>

        {error && (
          <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
            {error}
          </p>
        )}

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!areaName.trim() || lat === null || lng === null}
            className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-50 transition"
          >
            Save Custom Area
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
