import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Car,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Footprints,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  X
} from 'lucide-react';
import type { City, ItineraryItem, Stay, Traveler } from '../data/types';
import {
  fetchDirections,
  formatDistance,
  formatDuration,
  formatShortDistance,
  haversineMeters,
  type RouteResult,
  type TravelMode
} from '../lib/routing';

export interface MapPinItem {
  key: string;
  kind: 'hotel' | 'food' | 'sight' | 'transit';
  name: string;
  subtitle: string;
  details: string | null;
  lat: number;
  lng: number;
  isUserHotel?: boolean;
}

interface CityMapViewProps {
  city: City;
  stays: Stay[];
  items: ItineraryItem[];
  travelers: Traveler[];
  currentTravelerId: number;
  focusedPinKey: string | null;
}

const PIN_COLORS: Record<MapPinItem['kind'], string> = {
  hotel: '#0f766e',
  food: '#ea580c',
  sight: '#7c3aed',
  transit: '#2563eb'
};

const ROUTE_SOURCE_ID = 'active-route-source';
const ROUTE_LAYER_ID = 'active-route-layer';

export function CityMapView({
  city,
  stays,
  items,
  travelers,
  currentTravelerId,
  focusedPinKey
}: CityMapViewProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const gpsMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [filterKind, setFilterKind] = useState<'all' | MapPinItem['kind']>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(focusedPinKey);

  // GPS & Directions state
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [originKey, setOriginKey] = useState<string>('auto');
  const [travelMode, setTravelMode] = useState<TravelMode>('walking');
  const [directionsOpen, setDirectionsOpen] = useState(false);
  const [routeLoading, setRouteLoading] = useState(false);
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [showSteps, setShowSteps] = useState(false);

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
        lng: s.lng,
        isUserHotel: s.traveler_ids.includes(currentTravelerId)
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
  }, [city.id, stays, items, travelerById, currentTravelerId]);

  const visiblePins = useMemo(
    () => (filterKind === 'all' ? pins : pins.filter((p) => p.kind === filterKind)),
    [pins, filterKind]
  );

  // Default origin: live GPS (if locked) > user's hotel in this city > first hotel > city center
  const defaultOrigin = useMemo<{ key: string; name: string; lat: number; lng: number }>(() => {
    if (gpsCoords) {
      return { key: 'gps', name: 'My GPS Location', lat: gpsCoords.lat, lng: gpsCoords.lng };
    }
    const myHotel = pins.find((p) => p.isUserHotel) ?? pins.find((p) => p.kind === 'hotel');
    if (myHotel) {
      return { key: myHotel.key, name: myHotel.name, lat: myHotel.lat, lng: myHotel.lng };
    }
    return { key: 'center', name: `${city.name} Center`, lat: city.center_lat, lng: city.center_lng };
  }, [gpsCoords, pins, city]);

  const activeOrigin = useMemo<{ key: string; name: string; lat: number; lng: number }>(() => {
    if (originKey === 'auto') return defaultOrigin;
    if (originKey === 'gps' && gpsCoords) {
      return { key: 'gps', name: 'My GPS Location', lat: gpsCoords.lat, lng: gpsCoords.lng };
    }
    const found = pins.find((p) => p.key === originKey);
    if (found) {
      return { key: found.key, name: found.name, lat: found.lat, lng: found.lng };
    }
    return defaultOrigin;
  }, [originKey, defaultOrigin, gpsCoords, pins]);

  // Reset route when switching cities
  useEffect(() => {
    setOriginKey('auto');
    setDirectionsOpen(false);
    setRoute(null);
    setShowSteps(false);
  }, [city.id]);

  useEffect(() => {
    if (focusedPinKey && pins.some((p) => p.key === focusedPinKey)) {
      setSelectedKey(focusedPinKey);
    } else if (pins.length > 0 && !pins.some((p) => p.key === selectedKey)) {
      setSelectedKey(pins[0].key);
    }
  }, [city.id, focusedPinKey, pins, selectedKey]);

  const sortedVisiblePins = useMemo(() => {
    return [...visiblePins]
      .map((pin) => ({
        pin,
        dist:
          activeOrigin.key === pin.key
            ? null
            : haversineMeters(activeOrigin.lat, activeOrigin.lng, pin.lat, pin.lng)
      }))
      .sort((a, b) => {
        if (a.dist === null && b.dist === null) return 0;
        if (a.dist === null) return -1;
        if (b.dist === null) return 1;
        return a.dist - b.dist;
      });
  }, [visiblePins, activeOrigin]);

  const selectedPin = visiblePins.find((p) => p.key === selectedKey) ?? visiblePins[0] ?? null;

  // Straight-line distance between activeOrigin and selectedPin (always available, even offline)
  const straightMeters =
    selectedPin && activeOrigin.key !== selectedPin.key
      ? haversineMeters(activeOrigin.lat, activeOrigin.lng, selectedPin.lat, selectedPin.lng)
      : null;

  // Helper to update or clear the route line on MapLibre
  function drawRouteOnMap(nextRoute: RouteResult | null, mode: TravelMode) {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;

    if (map.getLayer(ROUTE_LAYER_ID)) map.removeLayer(ROUTE_LAYER_ID);
    if (map.getSource(ROUTE_SOURCE_ID)) map.removeSource(ROUTE_SOURCE_ID);

    if (!nextRoute) return;

    map.addSource(ROUTE_SOURCE_ID, {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: {},
        geometry: nextRoute.geometry
      }
    });

    map.addLayer({
      id: ROUTE_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      layout: {
        'line-join': 'round',
        'line-cap': 'round'
      },
      paint: {
        'line-color': mode === 'walking' ? '#0f766e' : '#2563eb',
        'line-width': 4.5,
        'line-opacity': 0.9,
        ...(mode === 'walking' || nextRoute.isEstimate ? { 'line-dasharray': [2, 1.5] } : {})
      }
    });

    // Fit map bounds to show the entire route cleanly
    const coords = nextRoute.geometry.coordinates;
    if (coords.length >= 2) {
      const bounds = new maplibregl.LngLatBounds(
        [coords[0][0], coords[0][1]],
        [coords[0][0], coords[0][1]]
      );
      for (const c of coords) {
        bounds.extend([c[0], c[1]]);
      }
      map.fitBounds(bounds, { padding: 48, maxZoom: 15.5, duration: 550 });
    }
  }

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
    map.on('load', () => {
      mapLoadedRef.current = true;
    });
    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      gpsMarkerRef.current?.remove();
      mapLoadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fly to city when city changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    drawRouteOnMap(null, travelMode);
    map.flyTo({ center: [city.center_lng, city.center_lat], zoom: 12.2, duration: 700 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city.center_lat, city.center_lng]);

  // Fetch route when Directions panel is open and origin/destination/mode changes
  useEffect(() => {
    if (!directionsOpen || !selectedPin || activeOrigin.key === selectedPin.key) {
      setRoute(null);
      drawRouteOnMap(null, travelMode);
      return;
    }

    const controller = new AbortController();
    setRouteLoading(true);

    fetchDirections(
      { lat: activeOrigin.lat, lng: activeOrigin.lng },
      { lat: selectedPin.lat, lng: selectedPin.lng },
      travelMode,
      controller.signal
    )
      .then((res) => {
        setRoute(res);
        drawRouteOnMap(res, travelMode);
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setRoute(null);
        }
      })
      .finally(() => {
        setRouteLoading(false);
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directionsOpen, selectedPin?.key, activeOrigin.key, activeOrigin.lat, activeOrigin.lng, travelMode]);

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
        setGpsCoords({ lat: latitude, lng: longitude });
        setOriginKey('gps');
        setGpsStatus(`GPS locked — distances now measured from your location`);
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

  function buildGoogleDirectionsUrl(dest: MapPinItem): string {
    const modeParam = travelMode === 'walking' ? 'walking' : 'driving';
    if (activeOrigin.key !== dest.key) {
      return `https://www.google.com/maps/dir/?api=1&origin=${activeOrigin.lat},${activeOrigin.lng}&destination=${dest.lat},${dest.lng}&travelmode=${modeParam}`;
    }
    return `https://www.google.com/maps/search/?api=1&query=${dest.lat},${dest.lng}`;
  }

  function buildAppleDirectionsUrl(dest: MapPinItem): string {
    const dirflg = travelMode === 'walking' ? 'w' : 'd';
    if (activeOrigin.key !== dest.key) {
      return `https://maps.apple.com/?saddr=${activeOrigin.lat},${activeOrigin.lng}&daddr=${dest.lat},${dest.lng}&dirflg=${dirflg}`;
    }
    return `https://maps.apple.com/?ll=${dest.lat},${dest.lng}&q=${encodeURIComponent(dest.name)}`;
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
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-medium shrink-0 transition ${
            gpsCoords
              ? 'border-blue-300 bg-blue-50 text-blue-700'
              : 'border-slate-200 bg-white text-slate-700 hover:border-teal-600'
          }`}
          title="Locate me using phone GPS (works offline)"
        >
          <LocateFixed className="w-3.5 h-3.5 text-blue-600" />
          GPS
        </button>
      </div>

      {/* Starting Point Selector for Distances & Directions */}
      <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs">
        <span className="text-slate-500 font-medium shrink-0">From:</span>
        <select
          aria-label="Starting point for distances and directions"
          value={originKey}
          onChange={(e) => setOriginKey(e.target.value)}
          className="flex-1 min-w-0 bg-transparent font-semibold text-slate-800 text-xs focus:outline-none truncate"
        >
          <option value="auto">Auto ({defaultOrigin.name})</option>
          {gpsCoords && <option value="gps">My Live GPS Location</option>}
          {pins.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      {gpsStatus && <p className="text-[11px] text-slate-500 px-1">{gpsStatus}</p>}

      {/* MapLibre Canvas */}
      <div className="relative w-full h-80 sm:h-96 rounded-2xl overflow-hidden border border-slate-200 bg-slate-200">
        <div ref={mapContainerRef} className="w-full h-full" />
        <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-white/95 border border-slate-200 text-[11px] font-medium text-slate-700 shadow-2xs">
          {city.name} · {visiblePins.length} pins
        </div>
        {directionsOpen && route && (
          <button
            type="button"
            onClick={() => {
              setDirectionsOpen(false);
              setRoute(null);
              setShowSteps(false);
              drawRouteOnMap(null, travelMode);
            }}
            className="absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-full bg-slate-900/90 text-white text-[11px] font-semibold inline-flex items-center gap-1 shadow-sm"
          >
            <X className="w-3 h-3" />
            Clear route
          </button>
        )}
      </div>

      {/* Selected Pin Card + Directions & Distance */}
      {selectedPin && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                  style={{ backgroundColor: PIN_COLORS[selectedPin.kind] }}
                />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {selectedPin.kind}
                </span>
                {straightMeters !== null && !directionsOpen && (
                  <span className="text-[11px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-full">
                    {formatShortDistance(straightMeters)} away
                  </span>
                )}
              </div>
              <h3 className="text-sm font-bold text-slate-900 mt-0.5">{selectedPin.name}</h3>
              <p className="text-xs text-slate-600">{selectedPin.subtitle}</p>
            </div>

            {activeOrigin.key !== selectedPin.key && (
              <button
                type="button"
                onClick={() => setDirectionsOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold shrink-0 transition ${
                  directionsOpen
                    ? 'bg-slate-900 text-white'
                    : 'bg-teal-700 hover:bg-teal-800 text-white'
                }`}
              >
                <Navigation className="w-3.5 h-3.5" />
                {directionsOpen ? 'Hide Route' : 'Directions'}
              </button>
            )}
          </div>

          {selectedPin.details && <p className="text-xs text-slate-500 leading-relaxed">{selectedPin.details}</p>}

          {/* Active Directions & Distance Drawer */}
          {directionsOpen && activeOrigin.key !== selectedPin.key && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-600 truncate">
                  From <strong className="text-slate-900">{activeOrigin.name}</strong>
                </span>
                <div className="inline-flex rounded-lg bg-slate-200/80 p-0.5 text-[11px] font-semibold shrink-0">
                  <button
                    type="button"
                    onClick={() => setTravelMode('walking')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition ${
                      travelMode === 'walking' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    <Footprints className="w-3 h-3" />
                    Walk
                  </button>
                  <button
                    type="button"
                    onClick={() => setTravelMode('driving')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition ${
                      travelMode === 'driving' ? 'bg-white text-blue-700 shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    <Car className="w-3 h-3" />
                    Drive
                  </button>
                </div>
              </div>

              {routeLoading ? (
                <div className="flex items-center gap-2 text-xs text-slate-500 py-1">
                  <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
                  Calculating {travelMode} route…
                </div>
              ) : route ? (
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="text-sm font-bold text-slate-900">
                      {formatDuration(route.durationSeconds)}{' '}
                      <span className="text-xs font-medium text-slate-600">
                        · {formatDistance(route.distanceMeters)}
                      </span>
                    </div>
                    {route.isEstimate && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">
                        Offline est.
                      </span>
                    )}
                  </div>

                  {route.steps.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowSteps((v) => !v)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                      >
                        {showSteps ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        {showSteps ? 'Hide' : 'Show'} step-by-step directions ({route.steps.length})
                      </button>
                      {showSteps && (
                        <ol className="mt-2 space-y-1.5 max-h-48 overflow-y-auto pr-1 text-xs text-slate-700 list-decimal pl-4">
                          {route.steps.map((step, idx) => (
                            <li key={idx} className="leading-snug">
                              <span>{step.instruction}</span>
                              {step.distanceMeters > 0 && (
                                <span className="text-slate-400 ml-1">({formatShortDistance(step.distanceMeters)})</span>
                              )}
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* External Turn-by-Turn App Links */}
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
            <a
              href={buildGoogleDirectionsUrl(selectedPin)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-teal-50 text-teal-800 text-xs font-semibold hover:bg-teal-100"
            >
              Google Maps
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={buildAppleDirectionsUrl(selectedPin)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200"
            >
              Apple Maps
              <ExternalLink className="w-3 h-3" />
            </a>
            <span className="text-[11px] font-mono text-slate-400 ml-auto">
              {selectedPin.lat.toFixed(4)}, {selectedPin.lng.toFixed(4)}
            </span>
          </div>
        </div>
      )}

      {/* Offline-Safe Pin Directory with Live Distances */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {city.name} Saved Pins
          </h3>
          <span className="text-[11px] text-slate-400 truncate max-w-[180px]">
            Distance from {activeOrigin.name}
          </span>
        </div>
        {sortedVisiblePins.map(({ pin, dist }) => {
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
              <span className="text-[11px] text-slate-500 shrink-0 font-medium">
                {dist !== null ? formatShortDistance(dist) : 'Start'}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
