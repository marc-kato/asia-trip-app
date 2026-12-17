import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, MapPin, Search, X } from 'lucide-react';
import type { City } from '../data/types';
import { parseCoordsFromText, searchPlaces, type PlaceResult } from '../lib/placeSearch';

interface PlaceSearchBoxProps {
  city: City | null;
  label?: string;
  placeholder?: string;
  locationText: string;
  lat: number | null;
  lng: number | null;
  onLocationTextChange: (text: string) => void;
  onSelectPlace: (place: PlaceResult) => void;
  onCoordsChange: (lat: number | null, lng: number | null) => void;
}

export function PlaceSearchBox({
  city,
  label = 'Place or Address (Auto-finds map pin)',
  placeholder = 'Search e.g. "Bar Leone" or type an address…',
  locationText,
  lat,
  lng,
  onLocationTextChange,
  onSelectPlace,
  onCoordsChange
}: PlaceSearchBoxProps) {
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [showDropdown, setShowDropdown] = useState(false);
  const [showManualCoords, setShowManualCoords] = useState(false);
  const [latDraft, setLatDraft] = useState(lat !== null ? String(lat) : '');
  const [lngDraft, setLngDraft] = useState(lng !== null ? String(lng) : '');
  const [coordError, setCoordError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Don't auto-fire a live network search on initial mount when opening an Edit modal with an existing location
  const skipNextAutoSearch = useRef(locationText.trim().length > 0);

  useEffect(() => {
    setLatDraft(lat !== null ? String(lat) : '');
    setLngDraft(lng !== null ? String(lng) : '');
    setCoordError(null);
  }, [lat, lng]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!showDropdown) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showDropdown]);

  async function runSearch(query: string, explicit = false) {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearchMessage(null);
      return;
    }

    // Support pasting a Google Maps URL or raw "lat, lng"
    const parsedCoords = parseCoordsFromText(trimmed);
    if (parsedCoords) {
      onCoordsChange(parsedCoords.lat, parsedCoords.lng);
      setResults([]);
      setShowDropdown(false);
      setSearchMessage('Coordinates detected from link!');
      return;
    }

    if (!navigator.onLine) {
      setResults([]);
      setSearchMessage('Offline — type the place/address manually (pin can be added when online).');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setSearching(true);
    setSearchMessage(null);

    try {
      const found = await searchPlaces(trimmed, city, controller.signal, {
        allowNominatimFallback: explicit
      });
      setResults(found);
      setShowDropdown(true);
      if (found.length === 0) {
        setSearchMessage(
          explicit
            ? city
              ? `No matches found in ${city.name}. Try adding a street name or paste a Google Maps link.`
              : 'No matches found. Try adding a city or airport name, or paste a Google Maps link.'
            : 'No quick matches — tap Find for deeper address search, or paste a Google Maps link.'
        );
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setSearchMessage('Search unavailable right now—you can still type the address manually.');
      }
    } finally {
      if (abortRef.current === controller) {
        setSearching(false);
      }
    }
  }

  // Debounced live search as the user types (Photon only)
  useEffect(() => {
    if (skipNextAutoSearch.current) {
      skipNextAutoSearch.current = false;
      return;
    }
    if (locationText.trim().length < 3) {
      setResults([]);
      setShowDropdown(false);
      return;
    }
    const timer = window.setTimeout(() => {
      runSearch(locationText, false);
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationText, city?.id]);

  function handlePick(place: PlaceResult) {
    skipNextAutoSearch.current = true;
    onSelectPlace(place);
    setResults([]);
    setShowDropdown(false);
    setSearchMessage(null);
  }

  function applyManualCoords(nextLatStr: string, nextLngStr: string) {
    setLatDraft(nextLatStr);
    setLngDraft(nextLngStr);
    const latTrim = nextLatStr.trim();
    const lngTrim = nextLngStr.trim();

    if (!latTrim && !lngTrim) {
      setCoordError(null);
      onCoordsChange(null, null);
      return;
    }
    if (!latTrim || !lngTrim) {
      setCoordError('Enter both latitude and longitude to set a manual pin.');
      return;
    }

    const parsedLat = Number(latTrim);
    const parsedLng = Number(lngTrim);
    if (
      !Number.isFinite(parsedLat) ||
      !Number.isFinite(parsedLng) ||
      parsedLat < -90 ||
      parsedLat > 90 ||
      parsedLng < -180 ||
      parsedLng > 180
    ) {
      setCoordError('Latitude must be between -90 and 90, longitude between -180 and 180.');
      return;
    }

    setCoordError(null);
    onCoordsChange(parsedLat, parsedLng);
  }

  return (
    <div ref={containerRef} className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-700">{label}</label>
        <button
          type="button"
          onClick={() => setShowManualCoords((v) => !v)}
          className="text-[11px] font-medium text-slate-500 hover:text-teal-700"
        >
          {showManualCoords ? 'Hide coordinates' : 'Manual pin'}
        </button>
      </div>

      {/* Search input + explicit Find button */}
      <div className="flex gap-1.5 relative">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={locationText}
            onChange={(e) => onLocationTextChange(e.target.value)}
            onFocus={() => {
              if (results.length > 0) setShowDropdown(true);
            }}
            placeholder={placeholder}
            className="w-full pl-9 pr-8 py-2 text-base sm:text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          {locationText && (
            <button
              type="button"
              onClick={() => {
                skipNextAutoSearch.current = true;
                onLocationTextChange('');
                onCoordsChange(null, null);
                setResults([]);
                setShowDropdown(false);
                setSearchMessage(null);
              }}
              aria-label="Clear place"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          disabled={searching || locationText.trim().length < 2}
          onClick={() => runSearch(locationText, true)}
          className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shrink-0 disabled:opacity-50 inline-flex items-center gap-1"
        >
          {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Find'}
        </button>
      </div>

      {/* Search Results Dropdown */}
      {showDropdown && results.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-md divide-y divide-slate-100 max-h-52 overflow-y-auto">
          {results.map((place) => (
            <button
              key={place.id}
              type="button"
              onClick={() => handlePick(place)}
              className="w-full text-left px-3 py-2.5 hover:bg-teal-50/70 transition flex items-start gap-2.5"
            >
              <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-900 truncate">{place.name}</div>
                <div className="text-[11px] text-slate-500 line-clamp-2">{place.address}</div>
              </div>
            </button>
          ))}
        </div>
      )}

      {searchMessage && <p className="text-[11px] text-slate-500">{searchMessage}</p>}

      {/* Active Map Pin Status */}
      {lat !== null && lng !== null && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            Map pin set ({lat.toFixed(4)}, {lng.toFixed(4)})
          </span>
          <button
            type="button"
            onClick={() => onCoordsChange(null, null)}
            className="text-emerald-700 hover:underline font-semibold"
          >
            Clear pin
          </button>
        </div>
      )}

      {/* Optional Manual Coordinate Inputs */}
      {showManualCoords && (
        <div className="space-y-1.5 pt-1">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              inputMode="decimal"
              aria-label="Latitude"
              value={latDraft}
              onChange={(e) => applyManualCoords(e.target.value, lngDraft)}
              placeholder="Latitude"
              className="w-full px-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-200"
            />
            <input
              type="text"
              inputMode="decimal"
              aria-label="Longitude"
              value={lngDraft}
              onChange={(e) => applyManualCoords(latDraft, e.target.value)}
              placeholder="Longitude"
              className="w-full px-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-200"
            />
          </div>
          {coordError && <p className="text-[11px] text-red-600">{coordError}</p>}
          {city && (
            <button
              type="button"
              onClick={() => onCoordsChange(city.center_lat, city.center_lng)}
              className="text-[11px] font-medium text-teal-700 hover:underline"
            >
              Use {city.name} center coordinates
            </button>
          )}
        </div>
      )}
    </div>
  );
}
