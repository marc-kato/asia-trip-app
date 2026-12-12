import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { ExternalLink, LocateFixed, MapPin } from 'lucide-react';
import type { City, ItineraryItem, Stay, Traveler } from '../data/types';

export interface MapPinItem {
  key: string;
  kind: 'hotel' | 'food' | 'sight' | 'transit';
  name: string;
  subtitle: string;
  details: string | null;
  lat: number;
  lng: number;
}

interface CityMapViewProps {
  city: City;
  stays: Stay[];
  items: ItineraryItem[];
  travelers: Traveler[];
  focusedPinKey: string | null;
}

const PIN_COLORS: Record<MapPinItem['kind'], string> = {
  hotel: '#0f766e',
  food: '#ea580c',
  sight: '#7c3aed',
  transit: '#2563eb'
};

export function CityMapView({ city, stays, items, travelers, focusedPinKey }: CityMapViewProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const gpsMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [filterKind, setFilterKind] = useState<'all' | MapPinItem['kind']>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(focusedPinKey);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);

  const travelerById = useMemo(() => new Map(travelers.map((t) => [t.id, t.display_name])), [travelers]);

  const pins = useMemo<MapPinItem[]>(() => {
    const list: MapPinItem[] = [];
    for (const s of stays) {
      if (s.city_id !== city.id || s.lat === null || s.lng === null) continue;
      const guests = s.traveler_ids.map((id) => travelerById.get(id)).filter(Boolean).join(', ');
      list.push({
        key: `stay-${s.id}`,
        kind: 'hotel',
        name: s.name,
        subtitle: guests ? `Guests: ${guests}` : 'Hotel / Stay',
        details: s.address || s.notes,
        lat: s.lat,
        lng: s.lng
      });
    }
    for (const it of items) {
      if (it.city_id !== city.id || it.lat === null || it.lng === null) continue;
      const kind: MapPinItem['kind'] =
        it.category === 'food' || it.category === 'bars'
          ? 'food'
          : it.category === 'sight' || it.category === 'special'
            ? 'sight'
            : 'transit';
      list.push({
        key: `item-${it.id}`,
        kind,
        name: it.location_name || it.title,
        subtitle: `${it.item_date}${it.time_label ? ` · ${it.time_label}` : ''}`,
        details: it.title + (it.notes ? ` — ${it.notes}` : ''),
        lat: it.lat,
        lng: it.lng
      });
    }
    return list;
  }, [city.id, stays, items, travelerById]);

  const visiblePins = useMemo(
    () => (filterKind === 'all' ? pins : pins.filter((p) => p.kind === filterKind)),
    [pins, filterKind]
  );

  useEffect(() => {
    if (focusedPinKey && pins.some((p) => p.key === focusedPinKey)) {
      setSelectedKey(focusedPinKey);
    } else if (pins.length > 0 && !pins.some((p) => p.key === selectedKey)) {
      setSelectedKey(pins[0].key);
    }
  }, [city.id, focusedPinKey, pins, selectedKey]);

  const selectedPin = visiblePins.find((p) => p.key === selectedKey) ?? visiblePins[0] ?? null;

  // Initialize MapLibre once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: [city.center_lng, city.center_lat],
      zoom: 12.2,
      attributionControl: false
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      gpsMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fly to city when city changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({ center: [city.center_lng, city.center_lat], zoom: 12.2, duration: 700 });
  }, [city.center_lat, city.center_lng]);

  // Render markers whenever visiblePins or selectedPin changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    for (const pin of visiblePins) {
      const isSelected = selectedPin?.key === pin.key;
      const el = document.createElement('button');
      el.type = 'button';
      el.title = pin.name;
      el.style.width = isSelected ? '26px' : '18px';
      el.style.height = isSelected ? '26px' : '18px';
      el.style.borderRadius = '9999px';
      el.style.backgroundColor = PIN_COLORS[pin.kind];
      el.style.border = '3px solid #ffffff';
      el.style.boxShadow = isSelected
        ? '0 0 0 4px rgba(15, 118, 110, 0.28), 0 4px 10px rgba(0,0,0,0.28)'
        : '0 2px 6px rgba(0,0,0,0.25)';
      el.style.cursor = 'pointer';
      el.addEventListener('click', () => {
        setSelectedKey(pin.key);
        map.flyTo({ center: [pin.lng, pin.lat], zoom: Math.max(map.getZoom(), 13.5), duration: 450 });
      });

      const marker = new maplibregl.Marker({ element: el }).setLngLat([pin.lng, pin.lat]).addTo(map);
      markersRef.current.push(marker);
    }
  }, [visiblePins, selectedPin?.key]);

  function handleLocateMe() {
    if (!('geolocation' in navigator)) {
      setGpsStatus('GPS not supported on this device.');
      return;
    }
    setGpsStatus('Finding GPS…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setGpsStatus(`GPS locked (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`);
        const map = mapRef.current;
        if (!map) return;

        gpsMarkerRef.current?.remove();
        const dot = document.createElement('div');
        dot.style.width = '16px';
        dot.style.height = '16px';
        dot.style.borderRadius = '9999px';
        dot.style.backgroundColor = '#2563eb';
        dot.style.border = '3px solid #ffffff';
        dot.style.boxShadow = '0 0 0 6px rgba(37, 99, 235, 0.25)';

        gpsMarkerRef.current = new maplibregl.Marker({ element: dot }).setLngLat([longitude, latitude]).addTo(map);
        map.flyTo({ center: [longitude, latitude], zoom: 14, duration: 600 });
      },
      () => {
        setGpsStatus('Location permission denied or unavailable.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  return (
    <div className="space-y-3 pb-20">
      {/* Filter & GPS bar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {(
            [
              ['all', 'All'],
              ['hotel', 'Hotels'],
              ['food', 'Food/Bars'],
              ['sight', 'Sights'],
              ['transit', 'Transit']
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setFilterKind(val)}
              className={`px-2.5 py-1 rounded-full text-xs font-medium border whitespace-nowrap transition ${
                filterKind === val
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={handleLocateMe}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-teal-600 shrink-0"
          title="Locate me using phone GPS (works offline)"
        >
          <LocateFixed className="w-3.5 h-3.5 text-blue-600" />
          GPS
        </button>
      </div>

      {gpsStatus && <p className="text-[11px] text-slate-500 px-1">{gpsStatus}</p>}

      {/* MapLibre Canvas */}
      <div className="relative w-full h-80 sm:h-96 rounded-2xl overflow-hidden border border-slate-200 bg-slate-200">
        <div ref={mapContainerRef} className="w-full h-full" />
        <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-white/95 border border-slate-200 text-[11px] font-medium text-slate-700 shadow-2xs">
          {city.name} · {visiblePins.length} pins
        </div>
      </div>

      {/* Selected Pin Card */}
      {selectedPin && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 shadow-2xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full inline-block"
                  style={{ backgroundColor: PIN_COLORS[selectedPin.kind] }}
                />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {selectedPin.kind}
                </span>
              </div>
              <h3 className="text-sm font-bold text-slate-900 mt-0.5">{selectedPin.name}</h3>
              <p className="text-xs text-slate-600">{selectedPin.subtitle}</p>
            </div>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${selectedPin.lat},${selectedPin.lng}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-700 text-white text-xs font-semibold shrink-0 hover:bg-teal-800"
            >
              Maps
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          {selectedPin.details && <p className="text-xs text-slate-500 leading-relaxed">{selectedPin.details}</p>}
          <p className="text-[11px] font-mono text-slate-400">
            {selectedPin.lat.toFixed(4)}, {selectedPin.lng.toFixed(4)}
          </p>
        </div>
      )}

      {/* Offline-Safe Pin Directory */}
      <div className="space-y-1.5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">
          {city.name} Saved Pins (Works Offline)
        </h3>
        {visiblePins.map((pin) => {
          const active = selectedPin?.key === pin.key;
          return (
            <button
              key={pin.key}
              type="button"
              onClick={() => {
                setSelectedKey(pin.key);
                mapRef.current?.flyTo({ center: [pin.lng, pin.lat], zoom: 14, duration: 450 });
              }}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 transition ${
                active ? 'bg-white border-teal-600 ring-1 ring-teal-600' : 'bg-white border-slate-200'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <MapPin className="w-4 h-4 shrink-0" style={{ color: PIN_COLORS[pin.kind] }} />
                <span className="truncate font-medium text-slate-900">{pin.name}</span>
              </span>
              <span className="text-[11px] capitalize text-slate-500 shrink-0">{pin.kind}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
