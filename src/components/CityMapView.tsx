import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bed,
  Car,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Coffee,
  Crosshair,
  Download,
  ExternalLink,
  EyeOff,
  Flag,
  Footprints,
  Landmark,
  Lightbulb,
  Loader2,
  LocateFixed,
  Martini,
  Navigation,
  Radio,
  RefreshCw,
  RotateCcw,
  TrainFront,
  Utensils,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import type { CheckIn, City, ItineraryItem, Stay, Traveler } from '../data/types';
import type { UpsertCheckInInput } from '../lib/tripService';
import { CheckInModal, type CheckInModalDraft } from './CheckInModal';
import { SetStartAreaModal } from './SetStartAreaModal';
import { PlaceInsightsBar } from './PlaceInsightsBar';
import { TaxiCardModal, type TaxiCardTarget } from './TaxiCardModal';
import {
  evaluateLocationClosedToday,
  getCityNowClock,
  usePlaceDetails,
  type LocationClosedTodayStatus
} from '../lib/placeDetails';
import {
  buildAppleMapsDirectionsUrl,
  buildGoogleMapsDirectionsUrl,
  fetchDirections,
  formatDistance,
  formatDuration,
  formatShortDistance,
  haversineMeters,
  type RouteResult,
  type TravelMode,
  type TurnIconKind
} from '../lib/routing';
import {
  cacheCityMapForOffline,
  getOfflineStorageStatus,
  loadCachedCityIds
} from '../lib/mapCache';
import { loadSavedMapOrigin, saveMapOrigin, type SavedMapOrigin } from '../lib/mapOriginPrefs';
import { useCheckInClock } from '../hooks/useCheckInClock';
import {
  CHECKIN_PHASE_COLORS,
  CHECKIN_PHASE_LABELS,
  clampEtaMinutes,
  estimateWalkMinutes,
  formatCheckInStripText,
  formatEtaMinutes,
  getCheckInState,
  NEARBY_ON_THE_WAY_MINUTES
} from '../lib/checkIns';
import {
  buildCityMapPins,
  filterRecentCityCheckIns,
  PIN_COLORS,
  PIN_LABELS,
  resolveActiveOrigin,
  resolveAutoBaseOrigin,
  sortPinsByDistance,
  type MapPinItem,
  type MapPinKind
} from '../lib/mapPins';

export type { MapPinItem };

interface CityMapViewProps {
  isActive?: boolean;
  city: City;
  cities?: City[];
  stays: Stay[];
  items: ItineraryItem[];
  travelers: Traveler[];
  checkIns: CheckIn[];
  currentTravelerId: number;
  todayIso?: string;
  focusedPinKey: string | null;
  onSaveCheckIn: (input: UpsertCheckInInput) => Promise<string | null>;
  onClearCheckIn: () => Promise<string | null>;
}

const ROUTE_SOURCE_ID = 'active-route-source';
const ROUTE_LAYER_ID = 'active-route-layer';

const MARKER_ICON_PATHS: Record<Exclude<MapPinKind, 'checkin'>, string> = {
  hotel:
    '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
  food:
    '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  coffee:
    '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  bars: '<path d="M8 22h8"/><path d="M12 11v11"/><path d="m19 3-7 8-7-8Z"/>',
  sight:
    '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
  transit:
    '<path d="M8 3.1V7a4 4 0 0 0 8 0V3.1"/><path d="m9 15-1-1"/><path d="m15 15 1-1"/><path d="M9 19c-2.8 0-5-2.2-5-5v-4a8 8 0 0 1 16 0v4c0 2.8-2.2 5-5 5Z"/><path d="m8 19-2 3"/><path d="m16 19 2 3"/>'
};

function PinKindIcon({
  kind,
  className = 'w-3.5 h-3.5',
  style
}: {
  kind: MapPinKind;
  className?: string;
  style?: CSSProperties;
}) {
  switch (kind) {
    case 'hotel':
      return <Bed className={className} style={style} aria-hidden="true" />;
    case 'food':
      return <Utensils className={className} style={style} aria-hidden="true" />;
    case 'coffee':
      return <Coffee className={className} style={style} aria-hidden="true" />;
    case 'bars':
      return <Martini className={className} style={style} aria-hidden="true" />;
    case 'sight':
      return <Landmark className={className} style={style} aria-hidden="true" />;
    case 'transit':
      return <TrainFront className={className} style={style} aria-hidden="true" />;
    case 'checkin':
      return <Radio className={className} style={style} aria-hidden="true" />;
  }
}

function TurnIcon({ kind, className = 'w-6 h-6' }: { kind: TurnIconKind; className?: string }) {
  if (kind === 'left') return <ArrowLeft className={className} />;
  if (kind === 'right') return <ArrowRight className={className} />;
  if (kind === 'uturn') return <RotateCcw className={className} />;
  if (kind === 'arrive') return <Flag className={className} />;
  return <ArrowUp className={className} />;
}

export function CityMapView({
  isActive = true,
  city,
  cities = [],
  stays,
  items,
  travelers,
  checkIns,
  currentTravelerId,
  todayIso,
  focusedPinKey,
  onSaveCheckIn,
  onClearCheckIn
}: CityMapViewProps) {
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const pendingCityJumpRef = useRef(false);
  const pendingFocusTargetRef = useRef<{ lat: number; lng: number } | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);
  const markersByKeyRef = useRef<
    Map<string, { marker: maplibregl.Marker; el: HTMLButtonElement; pin: MapPinItem }>
  >(new Map());
  const cacheAbortRef = useRef<AbortController | null>(null);
  const gpsMarkerRef = useRef<maplibregl.Marker | null>(null);
  const customOriginMarkerRef = useRef<maplibregl.Marker | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const lastSpokenStepRef = useRef<number>(-1);
  const lastAppliedFocusRef = useRef<string | null>(null);
  const prevOriginScopeRef = useRef<string>(`${currentTravelerId}:${city.id}`);
  const followGpsRef = useRef(true);
  const routeRef = useRef<RouteResult | null>(null);
  const travelModeRef = useRef<TravelMode>('walking');
  const navigatingRef = useRef(false);
  const mountedRef = useRef(true);
  const gpsRequestIdRef = useRef(0);
  const gpsCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const useGpsOriginRef = useRef(false);

  const [mapError, setMapError] = useState<string | null>(null);

  const [filterKind, setFilterKind] = useState<'all' | MapPinItem['kind']>('all');
  const [hideClosed, setHideClosed] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(focusedPinKey);

  // GPS & Directions state
  const originScopeKey = `${currentTravelerId}:${city.id}`;
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [savedOriginState, setSavedOriginState] = useState<{
    scopeKey: string;
    origin: SavedMapOrigin;
  }>(() => ({
    scopeKey: originScopeKey,
    origin: loadSavedMapOrigin(currentTravelerId, city.id)
  }));
  const [useGpsOrigin, setUseGpsOrigin] = useState(false);
  const [travelMode, setTravelMode] = useState<TravelMode>('walking');
  const [directionsOpen, setDirectionsOpen] = useState(false);
  const [locatingForDirections, setLocatingForDirections] = useState(false);
  const [locatingPinKey, setLocatingPinKey] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [showSteps, setShowSteps] = useState(true);

  const savedOrigin: SavedMapOrigin = useMemo(
    () =>
      savedOriginState.scopeKey === originScopeKey
        ? savedOriginState.origin
        : loadSavedMapOrigin(currentTravelerId, city.id),
    [savedOriginState, originScopeKey, currentTravelerId, city.id]
  );

  // Live In-App Navigation state
  const [navigating, setNavigating] = useState(false);
  const [currentStepIdx, setCurrentStepIdx] = useState(0);
  const [arrived, setArrived] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [followGps, setFollowGps] = useState(true);
  const [rerouteTick, setRerouteTick] = useState(0);

  function updateFollowGps(next: boolean) {
    followGpsRef.current = next;
    setFollowGps(next);
  }

  useEffect(() => {
    routeRef.current = route;
  }, [route]);

  useEffect(() => {
    travelModeRef.current = travelMode;
  }, [travelMode]);

  useEffect(() => {
    navigatingRef.current = navigating;
  }, [navigating]);

  useEffect(() => {
    gpsCoordsRef.current = gpsCoords;
  }, [gpsCoords]);

  useEffect(() => {
    useGpsOriginRef.current = useGpsOrigin;
  }, [useGpsOrigin]);

  // Re-acquire screen wake lock when returning to the app during active navigation
  useEffect(() => {
    if (!navigating) return;
    let cancelled = false;
    const onVisibility = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const navWithWake = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (navWithWake.wakeLock) {
          const lock = await navWithWake.wakeLock.request('screen');
          if (cancelled || !mountedRef.current || !navigatingRef.current) {
            lock.release().catch(() => {});
            return;
          }
          wakeLockRef.current?.release().catch(() => {});
          wakeLockRef.current = lock;
        }
      } catch {
        // Ignore if unsupported
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [navigating]);

  // Offline Map Tile Caching state
  const [cachingMap, setCachingMap] = useState(false);
  const [cacheLabel, setCacheLabel] = useState<string | null>(null);
  const [cachedCityIds, setCachedCityIds] = useState<number[]>(() => loadCachedCityIds());
  const [offlineCacheOpen, setOfflineCacheOpen] = useState(false);
  const [checkInModalOpen, setCheckInModalOpen] = useState(false);
  const [checkInDraft, setCheckInDraft] = useState<CheckInModalDraft | null>(null);
  const [quickCheckInBusy, setQuickCheckInBusy] = useState<'here' | 'clear' | null>(null);
  const [startAreaModalOpen, setStartAreaModalOpen] = useState(false);
  const [taxiTarget, setTaxiTarget] = useState<TaxiCardTarget | null>(null);

  function openCheckInModal(draft: CheckInModalDraft | null = null) {
    setCheckInDraft(draft);
    setCheckInModalOpen(true);
  }

  function closeCheckInModal() {
    setCheckInModalOpen(false);
    setCheckInDraft(null);
  }

  const checkInNowMs = useCheckInClock(checkIns);

  const travelerObjById = useMemo(() => new Map(travelers.map((t) => [t.id, t])), [travelers]);

  const myCheckIn = useMemo(
    () => checkIns.find((c) => c.traveler_id === currentTravelerId) ?? null,
    [checkIns, currentTravelerId]
  );

  const myCheckInState = useMemo(
    () => (myCheckIn ? getCheckInState(myCheckIn, checkInNowMs) : null),
    [myCheckIn, checkInNowMs]
  );

  // Recent check-ins in this city (auto-transitioning On the way -> Here -> Last seen)
  const cityCheckIns = useMemo(
    () => filterRecentCityCheckIns(checkIns, city.id, checkInNowMs),
    [checkIns, city.id, checkInNowMs]
  );

  const pins = useMemo<MapPinItem[]>(
    () =>
      buildCityMapPins({
        cityId: city.id,
        stays,
        items,
        cityCheckIns,
        travelers,
        currentTravelerId,
        nowMs: checkInNowMs
      }),
    [city.id, stays, items, cityCheckIns, travelers, currentTravelerId, checkInNowMs]
  );

  const localTodayIso = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!isActive) return;
    setClockNowMs(Date.now());
    const id = window.setInterval(() => setClockNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [isActive]);

  const cityClock = useMemo(() => getCityNowClock(city, clockNowMs), [city, clockNowMs]);
  const effectiveTodayIso = cityClock.timeZone ? cityClock.todayIso : (todayIso ?? localTodayIso);

  const cityPinPlaceIds = useMemo(() => {
    if (!isActive) return [];
    const ids: string[] = [];
    for (const p of pins) {
      if (p.location?.google_place_id) ids.push(p.location.google_place_id);
    }
    return ids;
  }, [isActive, pins]);
  const pinPlaceDetails = usePlaceDetails(cityPinPlaceIds);

  const pinClosedStatusByKey = useMemo(() => {
    const map = new Map<string, LocationClosedTodayStatus>();
    for (const p of pins) {
      if (!p.location) continue;
      const details = p.location.google_place_id
        ? (pinPlaceDetails[p.location.google_place_id] ?? null)
        : null;
      map.set(
        p.key,
        evaluateLocationClosedToday({
          location: p.location,
          details,
          todayIso: effectiveTodayIso,
          currentMinuteOfDay: cityClock.minuteOfDay
        })
      );
    }
    return map;
  }, [pins, pinPlaceDetails, effectiveTodayIso, cityClock.minuteOfDay]);

  const kindFilteredPins = useMemo(
    () => (filterKind === 'all' ? pins : pins.filter((p) => p.kind === filterKind)),
    [pins, filterKind]
  );

  const { closedDayCountInCategory, closedNowCountInCategory, closedCountInCategory } = useMemo(() => {
    let closedDay = 0;
    let closedNow = 0;
    for (const p of kindFilteredPins) {
      const st = pinClosedStatusByKey.get(p.key);
      if (!st?.isClosed) continue;
      if (st.kind === 'closed_now') {
        closedNow += 1;
      } else {
        closedDay += 1;
      }
    }
    return {
      closedDayCountInCategory: closedDay,
      closedNowCountInCategory: closedNow,
      closedCountInCategory: closedDay + closedNow
    };
  }, [kindFilteredPins, pinClosedStatusByKey]);

  const visiblePins = useMemo(
    () =>
      hideClosed
        ? kindFilteredPins.filter((p) => !pinClosedStatusByKey.get(p.key)?.isClosed)
        : kindFilteredPins,
    [kindFilteredPins, hideClosed, pinClosedStatusByKey]
  );

  const hotelPins = useMemo(() => pins.filter((p) => p.kind === 'hotel'), [pins]);
  const planPins = useMemo(
    () => pins.filter((p) => p.kind !== 'hotel' && p.kind !== 'checkin'),
    [pins]
  );
  const checkInPins = useMemo(() => pins.filter((p) => p.kind === 'checkin'), [pins]);

  // Automatic base origin: user's assigned hotel in this city > first hotel > city center
  const autoBaseOrigin = useMemo(() => resolveAutoBaseOrigin(pins, city), [pins, city]);

  const activeOrigin = useMemo(
    () =>
      resolveActiveOrigin({
        useGpsOrigin,
        gpsCoords,
        savedOrigin,
        pins,
        autoBaseOrigin
      }),
    [useGpsOrigin, gpsCoords, savedOrigin, pins, autoBaseOrigin]
  );

  function applySavedOrigin(next: SavedMapOrigin, flyToNew = true) {
    saveMapOrigin(currentTravelerId, city.id, next);
    setSavedOriginState({ scopeKey: originScopeKey, origin: next });
    setUseGpsOrigin(false);

    if (!flyToNew || navigatingRef.current) return;
    const map = mapRef.current;
    if (!map) return;

    let targetLat = autoBaseOrigin.lat;
    let targetLng = autoBaseOrigin.lng;
    let targetZoom = autoBaseOrigin.isFallbackCenter ? 12.2 : 13.8;

    if (next.type === 'custom') {
      targetLat = next.lat;
      targetLng = next.lng;
      targetZoom = 13.8;
    } else if (next.type === 'pin') {
      const found = pins.find((p) => p.key === next.pinKey);
      if (found) {
        targetLat = found.lat;
        targetLng = found.lng;
        targetZoom = 13.8;
      }
    }

    map.flyTo({ center: [targetLng, targetLat], zoom: targetZoom, duration: 500 });
  }

  const sortedVisiblePins = useMemo(
    () => sortPinsByDistance(visiblePins, activeOrigin),
    [visiblePins, activeOrigin]
  );

  const selectedPin =
    visiblePins.find((p) => p.key === selectedKey) ??
    sortedVisiblePins[0]?.pin ??
    visiblePins[0] ??
    null;

  const selectedPinClosedStatus = selectedPin
    ? (pinClosedStatusByKey.get(selectedPin.key) ?? null)
    : null;

  const straightMeters =
    selectedPin && activeOrigin.key !== selectedPin.key
      ? haversineMeters(activeOrigin.lat, activeOrigin.lng, selectedPin.lat, selectedPin.lng)
      : null;

  function placeOrMoveGpsDot(lat: number, lng: number) {
    const map = mapRef.current;
    if (!map) return;

    if (gpsMarkerRef.current) {
      gpsMarkerRef.current.setLngLat([lng, lat]);
    } else {
      const dot = document.createElement('div');
      dot.style.width = '16px';
      dot.style.height = '16px';
      dot.style.borderRadius = '9999px';
      dot.style.backgroundColor = '#2563eb';
      dot.style.border = '3px solid #ffffff';
      dot.style.boxShadow = '0 0 0 6px rgba(37, 99, 235, 0.28)';
      gpsMarkerRef.current = new maplibregl.Marker({ element: dot }).setLngLat([lng, lat]).addTo(map);
    }
  }

  function speakInstruction(text: string) {
    if (!voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.0;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore speech synthesis failures
    }
  }

  function stopNavigation() {
    navigatingRef.current = false;
    setNavigating(false);
    setArrived(false);
    setCurrentStepIdx(0);
    lastSpokenStepRef.current = -1;
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  async function startNavigation() {
    if (!selectedPin) return;
    setDirectionsOpen(true);
    navigatingRef.current = true;
    setNavigating(true);
    setArrived(false);
    setCurrentStepIdx(0);
    updateFollowGps(true);
    lastSpokenStepRef.current = -1;

    // Request screen wake lock on phones so screen stays awake while walking
    try {
      const navWithWake = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (navWithWake.wakeLock) {
        const lock = await navWithWake.wakeLock.request('screen');
        if (!mountedRef.current || !navigatingRef.current) {
          lock.release().catch(() => {});
          return;
        }
        wakeLockRef.current?.release().catch(() => {});
        wakeLockRef.current = lock;
      }
    } catch {
      // Optional enhancement; ignore if unsupported
    }

    if (!mountedRef.current || !navigatingRef.current) return;

    if ('geolocation' in navigator) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      setGpsStatus('Live navigation active · tracking GPS…');
      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          if (!mountedRef.current) return;
          const { latitude, longitude } = pos.coords;
          const coords = { lat: latitude, lng: longitude };
          gpsCoordsRef.current = coords;
          setGpsCoords(coords);
          setGpsStatus('Live GPS tracking active');
          placeOrMoveGpsDot(latitude, longitude);
          if (!useGpsOriginRef.current) {
            useGpsOriginRef.current = true;
            setUseGpsOrigin(true);
            setRerouteTick((n) => n + 1);
          }
          if (followGpsRef.current && mapRef.current) {
            mapRef.current.easeTo({ center: [longitude, latitude], zoom: Math.max(mapRef.current.getZoom(), 15.5), duration: 400 });
          }
        },
        () => {
          if (!mountedRef.current) return;
          setGpsStatus('GPS unavailable — you can still step through directions manually.');
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
      );
    }
  }

  // Auto-advance navigation steps as GPS moves closer to the next turn or destination
  useEffect(() => {
    if (!navigating || !route || !selectedPin) return;

    const steps = route.steps;
    const activeStep = steps[currentStepIdx];

    if (activeStep && lastSpokenStepRef.current !== currentStepIdx) {
      lastSpokenStepRef.current = currentStepIdx;
      speakInstruction(activeStep.instruction);
    }

    if (!gpsCoords) return;

    // Check arrival at destination (~30m) — announce only once
    const distToDest = haversineMeters(gpsCoords.lat, gpsCoords.lng, selectedPin.lat, selectedPin.lng);
    if (distToDest <= 30) {
      if (!arrived) {
        setArrived(true);
        speakInstruction(`You have arrived at ${selectedPin.name}`);
      }
      return;
    }

    // Advance when within ~25m of next turn maneuver
    const nextStep = steps[currentStepIdx + 1];
    if (nextStep) {
      const distToNextTurn = haversineMeters(gpsCoords.lat, gpsCoords.lng, nextStep.lat, nextStep.lng);
      if (distToNextTurn <= 25) {
        setCurrentStepIdx((idx) => Math.min(idx + 1, steps.length - 1));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigating, gpsCoords, route, currentStepIdx, selectedPin?.key, voiceEnabled]);

  // Reset route, navigation, and in-flight tile caching when switching cities
  useEffect(() => {
    gpsRequestIdRef.current += 1;
    cacheAbortRef.current?.abort();
    cacheAbortRef.current = null;
    stopNavigation();
    useGpsOriginRef.current = false;
    setUseGpsOrigin(false);
    setLocatingForDirections(false);
    setLocatingPinKey(null);
    setDirectionsOpen(false);
    setRoute(null);
    setCacheLabel(null);
    setHideClosed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city.id]);

  async function handleCacheCityMap() {
    if (cachingMap) return;
    cacheAbortRef.current?.abort();
    const controller = new AbortController();
    cacheAbortRef.current = controller;

    setCachingMap(true);
    setCacheLabel('Preparing…');
    try {
      const { cachedCount, failedCount } = await cacheCityMapForOffline(
        city,
        pins.map((p) => ({ lat: p.lat, lng: p.lng })),
        (done, total) => {
          if (mountedRef.current && !controller.signal.aborted) {
            setCacheLabel(`Caching ${done}/${total}…`);
          }
        },
        controller.signal
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      setCachedCityIds(loadCachedCityIds());
      const storageStatus = cachedCount > 0 ? await getOfflineStorageStatus() : null;
      if (!mountedRef.current || controller.signal.aborted) return;
      const storageNote = storageStatus?.persisted ? ' · storage protected' : '';
      setCacheLabel(
        cachedCount > 0
          ? `Cached ${city.name} map (${cachedCount} tiles & fonts ready offline${failedCount > 0 ? `, ${failedCount} skipped` : ''}${storageNote})`
          : `Could not cache ${city.name} tiles right now. Try again on Wi-Fi.`
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (mountedRef.current) {
        setCacheLabel(err instanceof Error ? err.message : 'Map cache failed.');
      }
    } finally {
      if (cacheAbortRef.current === controller) {
        cacheAbortRef.current = null;
      }
      if (mountedRef.current) {
        setCachingMap(false);
      }
    }
  }

  async function handleCacheAllCities() {
    if (cachingMap) return;
    const allTargets = cities.length > 0 ? cities : [city];
    const uncached = allTargets.filter((c) => !cachedCityIds.includes(c.id));
    const queue = uncached.length > 0 ? uncached : allTargets;
    if (queue.length === 0) return;

    cacheAbortRef.current?.abort();
    const controller = new AbortController();
    cacheAbortRef.current = controller;

    setCachingMap(true);
    setCacheLabel(`Preparing ${queue.length} ${queue.length === 1 ? 'city' : 'cities'}…`);

    let completedCities = 0;
    let totalTiles = 0;
    let failedCities = 0;

    try {
      for (let i = 0; i < queue.length; i++) {
        if (controller.signal.aborted) return;
        const targetCity = queue[i];
        const targetPins = buildCityMapPins({
          cityId: targetCity.id,
          stays,
          items,
          cityCheckIns: filterRecentCityCheckIns(checkIns, targetCity.id),
          travelers,
          currentTravelerId
        });
        try {
          const { cachedCount } = await cacheCityMapForOffline(
            targetCity,
            targetPins.map((p) => ({ lat: p.lat, lng: p.lng })),
            (done, total) => {
              if (mountedRef.current && !controller.signal.aborted) {
                setCacheLabel(
                  `Caching ${targetCity.name} (${i + 1}/${queue.length}): ${done}/${total}…`
                );
              }
            },
            controller.signal
          );
          if (cachedCount > 0) {
            completedCities += 1;
            totalTiles += cachedCount;
          } else {
            failedCities += 1;
          }
          if (mountedRef.current) {
            setCachedCityIds(loadCachedCityIds());
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          failedCities += 1;
          if (!navigator.onLine) {
            throw err;
          }
        }
      }

      if (!mountedRef.current || controller.signal.aborted) return;
      setCachedCityIds(loadCachedCityIds());
      const storageStatus = completedCities > 0 ? await getOfflineStorageStatus() : null;
      if (!mountedRef.current || controller.signal.aborted) return;
      const storageNote = storageStatus?.persisted ? ' · storage protected' : '';
      setCacheLabel(
        completedCities > 0
          ? `Offline ready: cached ${completedCities} ${completedCities === 1 ? 'city' : 'cities'} (${totalTiles} tiles & fonts${failedCities > 0 ? `, ${failedCities} failed` : ''}${storageNote})`
          : 'Could not cache city maps right now. Try again on Wi-Fi.'
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (mountedRef.current) {
        setCacheLabel(err instanceof Error ? err.message : 'Map cache failed.');
      }
    } finally {
      if (cacheAbortRef.current === controller) {
        cacheAbortRef.current = null;
      }
      if (mountedRef.current) {
        setCachingMap(false);
      }
    }
  }

  // Cleanup GPS watch, wake lock, and in-flight tile cache on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      gpsRequestIdRef.current += 1;
      cacheAbortRef.current?.abort();
      cacheAbortRef.current = null;
      navigatingRef.current = false;
      stopNavigation();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Resize MapLibre canvas and apply any deferred city/pin jumps whenever the Map tab is shown
  useLayoutEffect(() => {
    if (!isActive) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });

    const map = mapRef.current;
    if (map) {
      map.resize();
      if (pendingFocusTargetRef.current) {
        const target = pendingFocusTargetRef.current;
        pendingFocusTargetRef.current = null;
        pendingCityJumpRef.current = false;
        map.jumpTo({
          center: [target.lng, target.lat],
          zoom: Math.max(map.getZoom(), 14)
        });
      } else if (pendingCityJumpRef.current) {
        pendingCityJumpRef.current = false;
        const origin = activeOriginRef.current;
        map.jumpTo({
          center: [origin.lng, origin.lat],
          zoom: origin.isFallbackCenter ? 12.2 : 13.8
        });
      }
    }

    const rafId = window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      mapRef.current?.resize();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isActive]);

  useEffect(() => {
    if (!focusedPinKey) {
      lastAppliedFocusRef.current = null;
      pendingFocusTargetRef.current = null;
      return;
    }
    if (lastAppliedFocusRef.current === focusedPinKey) return;
    const target = pins.find((p) => p.key === focusedPinKey);
    if (!target) return;
    lastAppliedFocusRef.current = focusedPinKey;
    setSelectedKey(focusedPinKey);
    setFilterKind((prev) => (prev === 'all' || prev === target.kind ? prev : 'all'));
    setHideClosed(false);
    if (!isActiveRef.current) {
      pendingFocusTargetRef.current = { lat: target.lat, lng: target.lng };
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    if (mapRef.current && mapLoadedRef.current) {
      mapRef.current.flyTo({
        center: [target.lng, target.lat],
        zoom: Math.max(mapRef.current.getZoom(), 14),
        duration: 500
      });
    }
  }, [focusedPinKey, pins]);

  useEffect(() => {
    if (pins.length > 0 && !pins.some((p) => p.key === selectedKey)) {
      setSelectedKey(sortedVisiblePins[0]?.pin.key ?? pins[0].key);
    }
  }, [city.id, pins, sortedVisiblePins, selectedKey]);

  function drawRouteOnMap(nextRoute: RouteResult | null, mode: TravelMode, fitToBounds = true) {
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
        'line-width': 5,
        'line-opacity': 0.92,
        ...(mode === 'walking' || nextRoute.isEstimate ? { 'line-dasharray': [2, 1.5] } : {})
      }
    });

    if (fitToBounds) {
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
  }

  // Initialize MapLibre once (starting on focused pin or the user's saved/default starting location)
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    let map: maplibregl.Map;
    const initialTarget = focusedPinKey ? pins.find((p) => p.key === focusedPinKey) : null;
    const initialCenter: [number, number] = initialTarget
      ? [initialTarget.lng, initialTarget.lat]
      : [activeOrigin.lng, activeOrigin.lat];
    const initialZoom = initialTarget ? 14 : activeOrigin.isFallbackCenter ? 12.2 : 13.8;
    try {
      map = new maplibregl.Map({
        container: mapContainerRef.current,
        style: 'https://tiles.openfreemap.org/styles/liberty',
        center: initialCenter,
        zoom: initialZoom,
        attributionControl: { compact: true }
      });
    } catch {
      setMapError('Interactive map is unavailable on this browser (WebGL disabled). Use the pin list below or open pins in Google/Apple Maps.');
      return;
    }

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('load', () => {
      mapLoadedRef.current = true;
      if (routeRef.current) {
        drawRouteOnMap(routeRef.current, travelModeRef.current, !navigatingRef.current);
      }
    });
    map.on('error', (evt) => {
      // Tile fetches can fail gracefully when offline on uncached areas; log in DEV for diagnosis
      if (import.meta.env.DEV) {
        console.warn('[CityMapView] MapLibre error:', evt?.error ?? evt);
      }
    });
    map.on('dragstart', () => {
      updateFollowGps(false);
    });
    mapRef.current = map;

    return () => {
      markersByKeyRef.current.forEach(({ marker }) => marker.remove());
      markersByKeyRef.current.clear();
      gpsMarkerRef.current?.remove();
      gpsMarkerRef.current = null;
      customOriginMarkerRef.current?.remove();
      customOriginMarkerRef.current = null;
      mapLoadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fly to the traveler's default/saved starting location when switching cities or travelers
  useEffect(() => {
    if (prevOriginScopeRef.current === originScopeKey) return;
    prevOriginScopeRef.current = originScopeKey;

    setSavedOriginState({
      scopeKey: originScopeKey,
      origin: loadSavedMapOrigin(currentTravelerId, city.id)
    });
    setUseGpsOrigin(false);

    const map = mapRef.current;
    if (!map) return;
    drawRouteOnMap(null, travelMode);

    if (focusedPinKey && pins.some((p) => p.key === focusedPinKey)) return;
    if (!isActiveRef.current) {
      pendingCityJumpRef.current = true;
      return;
    }
    map.flyTo({
      center: [activeOrigin.lng, activeOrigin.lat],
      zoom: activeOrigin.isFallbackCenter ? 12.2 : 13.8,
      duration: 650
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originScopeKey]);

  const activeOriginRef = useRef(activeOrigin);
  activeOriginRef.current = activeOrigin;

  // Exclude live-changing GPS lat/lng from auto-triggering route refetches during watchPosition;
  // explicit GPS locate & Reroute buttons increment rerouteTick instead.
  const routeOriginKey =
    activeOrigin.key === 'gps'
      ? 'gps'
      : `${activeOrigin.key}:${activeOrigin.lat.toFixed(5)},${activeOrigin.lng.toFixed(5)}`;

  // Fetch route when Directions panel is open
  useEffect(() => {
    const origin = activeOriginRef.current;
    if (!directionsOpen || locatingForDirections || !selectedPin || origin.key === selectedPin.key) {
      setRoute(null);
      drawRouteOnMap(null, travelMode);
      return;
    }

    const controller = new AbortController();
    setRouteLoading(true);

    fetchDirections(
      { lat: origin.lat, lng: origin.lng },
      { lat: selectedPin.lat, lng: selectedPin.lng },
      travelMode,
      controller.signal
    )
      .then((res) => {
        if (controller.signal.aborted || !mountedRef.current) return;
        setRoute(res);
        setCurrentStepIdx(0);
        lastSpokenStepRef.current = -1;
        drawRouteOnMap(res, travelMode, !navigatingRef.current);
      })
      .catch((err) => {
        if (!controller.signal.aborted && mountedRef.current && (err as Error).name !== 'AbortError') {
          setRoute(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && mountedRef.current) {
          setRouteLoading(false);
        }
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directionsOpen, locatingForDirections, selectedPin?.key, routeOriginKey, travelMode, rerouteTick]);

  const applyMarkerStyle = (
    el: HTMLButtonElement,
    pin: MapPinItem,
    isSelected: boolean,
    closedStatus?: LocationClosedTodayStatus | null
  ) => {
    const kindLabel = PIN_LABELS[pin.kind];
    const isClosed = Boolean(pin.kind !== 'checkin' && closedStatus?.isClosed);
    const isClosedNow = Boolean(pin.kind !== 'checkin' && closedStatus?.kind === 'closed_now');
    const isClosedAllDay = isClosed && !isClosedNow;
    const statusSuffix =
      pin.kind !== 'checkin' && closedStatus?.label ? ` · ${closedStatus.label}` : '';
    el.title = `${pin.name} (${kindLabel}${statusSuffix})`;
    el.setAttribute('aria-label', `${pin.name}, ${kindLabel}${statusSuffix}`);

    el.style.padding = '0';
    el.style.display = 'flex';
    el.style.alignItems = 'center';
    el.style.justifyContent = 'center';
    el.style.borderRadius = '9999px';
    el.style.color = '#ffffff';
    el.style.cursor = 'pointer';
    el.style.overflow = 'visible';

    if (pin.kind === 'checkin') {
      const phase = pin.checkInPhase ?? 'here';
      const bg = CHECKIN_PHASE_COLORS[phase];
      const halo =
        phase === 'on_the_way'
          ? 'rgba(79,70,229,0.35)'
          : phase === 'here'
            ? 'rgba(5,150,105,0.35)'
            : 'rgba(100,116,139,0.3)';
      el.textContent = pin.initials ?? '?';
      el.style.width = isSelected ? '34px' : '28px';
      el.style.height = isSelected ? '34px' : '28px';
      el.style.backgroundColor = bg;
      el.style.fontSize = '11px';
      el.style.fontWeight = '700';
      el.style.opacity = phase === 'last_seen' && !isSelected ? '0.82' : '1';
      el.style.border =
        phase === 'on_the_way'
          ? '2.5px dashed #e0e7ff'
          : phase === 'here'
            ? '3px solid #ffffff'
            : '2.5px solid #e2e8f0';
      el.style.boxShadow = isSelected
        ? `0 0 0 5px ${halo}, 0 4px 10px rgba(0,0,0,0.3)`
        : '0 2px 8px rgba(0,0,0,0.28)';
    } else {
      const size = isSelected ? 34 : 26;
      const iconSize = isSelected ? 17 : 13;
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      el.style.lineHeight = '0';
      el.style.backgroundColor = PIN_COLORS[pin.kind];
      el.style.opacity = isSelected
        ? '1'
        : isClosedAllDay
          ? '0.60'
          : isClosedNow
            ? '0.78'
            : '1';
      el.style.border = isClosedAllDay
        ? isSelected
          ? '3px solid #dc2626'
          : '2.5px solid #fecaca'
        : isClosedNow
          ? isSelected
            ? '3px solid #d97706'
            : '2.5px solid #fde68a'
          : isSelected
            ? '3px solid #ffffff'
            : '2.5px solid #ffffff';
      el.style.boxShadow = isSelected
        ? isClosedAllDay
          ? '0 0 0 4px rgba(220, 38, 38, 0.28), 0 4px 12px rgba(0,0,0,0.32)'
          : isClosedNow
            ? '0 0 0 4px rgba(217, 119, 6, 0.28), 0 4px 12px rgba(0,0,0,0.32)'
            : '0 0 0 4px rgba(15, 118, 110, 0.3), 0 4px 12px rgba(0,0,0,0.32)'
        : '0 2px 6px rgba(0,0,0,0.28)';

      let svg = el.querySelector('svg');
      if (!svg) {
        svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2.25');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.pointerEvents = 'none';
        svg.innerHTML = MARKER_ICON_PATHS[pin.kind];
        el.replaceChildren(svg);
      }
      svg.setAttribute('width', String(iconSize));
      svg.setAttribute('height', String(iconSize));

      const existingDot = el.querySelector<HTMLSpanElement>('[data-closed-dot="true"]');
      if (isClosed) {
        const dotColor = isClosedNow ? '#f59e0b' : '#dc2626';
        if (!existingDot) {
          const dot = document.createElement('span');
          dot.setAttribute('data-closed-dot', 'true');
          dot.setAttribute('aria-hidden', 'true');
          dot.style.position = 'absolute';
          dot.style.top = '-3px';
          dot.style.right = '-3px';
          dot.style.width = '10px';
          dot.style.height = '10px';
          dot.style.borderRadius = '9999px';
          dot.style.backgroundColor = dotColor;
          dot.style.border = '1.5px solid #ffffff';
          dot.style.boxShadow = '0 1px 2px rgba(0,0,0,0.35)';
          dot.style.pointerEvents = 'none';
          el.appendChild(dot);
        } else {
          existingDot.style.backgroundColor = dotColor;
        }
      } else if (existingDot) {
        existingDot.remove();
      }
    }
    el.style.zIndex = isSelected ? '20' : pin.kind === 'checkin' ? '10' : '1';
  };

  // Create/update MapLibre markers only when visiblePins changes (reusing DOM nodes across taps)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersByKeyRef.current.forEach(({ marker }) => marker.remove());
    markersByKeyRef.current.clear();

    for (const pin of visiblePins) {
      const el = document.createElement('button');
      el.type = 'button';
      applyMarkerStyle(el, pin, selectedPin?.key === pin.key, pinClosedStatusByKey.get(pin.key));

      el.addEventListener('click', () => {
        setSelectedKey(pin.key);
        map.flyTo({ center: [pin.lng, pin.lat], zoom: Math.max(map.getZoom(), 13.5), duration: 450 });
      });

      const marker = new maplibregl.Marker({ element: el }).setLngLat([pin.lng, pin.lat]).addTo(map);
      markersByKeyRef.current.set(pin.key, { marker, el, pin });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visiblePins]);

  // Update active marker highlight & closed-today styling in place without recreating DOM elements
  useEffect(() => {
    markersByKeyRef.current.forEach(({ el, pin }, key) => {
      applyMarkerStyle(el, pin, selectedPin?.key === key, pinClosedStatusByKey.get(key));
    });
  }, [selectedPin?.key, visiblePins, pinClosedStatusByKey]);

  // Render a distinct anchor marker when a custom starting area is active
  useEffect(() => {
    const map = mapRef.current;
    customOriginMarkerRef.current?.remove();
    customOriginMarkerRef.current = null;
    if (!map || activeOrigin.key !== 'custom') return;

    const el = document.createElement('button');
    el.type = 'button';
    el.title = `Start Area: ${activeOrigin.name}`;
    el.setAttribute('aria-label', `Start Area: ${activeOrigin.name}`);
    el.textContent = '★';
    el.style.width = '28px';
    el.style.height = '28px';
    el.style.borderRadius = '9999px';
    el.style.backgroundColor = '#0f172a';
    el.style.color = '#ffffff';
    el.style.fontSize = '13px';
    el.style.fontWeight = '700';
    el.style.display = 'flex';
    el.style.alignItems = 'center';
    el.style.justifyContent = 'center';
    el.style.border = '3px solid #ffffff';
    el.style.boxShadow = '0 0 0 4px rgba(15, 118, 110, 0.35), 0 3px 10px rgba(0,0,0,0.3)';
    el.style.cursor = 'pointer';
    el.addEventListener('click', () => {
      setStartAreaModalOpen(true);
    });

    customOriginMarkerRef.current = new maplibregl.Marker({ element: el })
      .setLngLat([activeOrigin.lng, activeOrigin.lat])
      .addTo(map);
  }, [activeOrigin.key, activeOrigin.lat, activeOrigin.lng, activeOrigin.name]);

  function closeDirections() {
    gpsRequestIdRef.current += 1;
    setLocatingForDirections(false);
    setLocatingPinKey(null);
    setDirectionsOpen(false);
    setRoute(null);
    drawRouteOnMap(null, travelMode);
  }

  function handleLocateMe() {
    if (!('geolocation' in navigator)) {
      setGpsStatus('GPS not supported on this device.');
      return;
    }
    const reqId = ++gpsRequestIdRef.current;
    setGpsStatus('Finding GPS…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!mountedRef.current || gpsRequestIdRef.current !== reqId) return;
        const { latitude, longitude } = pos.coords;
        const coords = { lat: latitude, lng: longitude };
        gpsCoordsRef.current = coords;
        useGpsOriginRef.current = true;
        setGpsCoords(coords);
        setUseGpsOrigin(true);
        setLocatingForDirections(false);
        setLocatingPinKey(null);
        setRerouteTick((n) => n + 1);
        setGpsStatus('GPS locked — distances now measured from your location');
        placeOrMoveGpsDot(latitude, longitude);
        mapRef.current?.flyTo({ center: [longitude, latitude], zoom: 14, duration: 600 });
      },
      () => {
        if (!mountedRef.current || gpsRequestIdRef.current !== reqId) return;
        setGpsStatus('Location permission denied or unavailable.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  function handleDirectionsFromCurrentLocation(targetPinKey: string) {
    const reqId = ++gpsRequestIdRef.current;
    setFilterKind('all');
    setSelectedKey(targetPinKey);
    setDirectionsOpen(true);
    setShowSteps(true);

    const existingGps = gpsCoordsRef.current;
    if (existingGps) {
      useGpsOriginRef.current = true;
      setUseGpsOrigin(true);
      setLocatingForDirections(false);
      setLocatingPinKey(null);
      setRerouteTick((n) => n + 1);
      placeOrMoveGpsDot(existingGps.lat, existingGps.lng);

      // Silently refresh GPS in the background in case the traveler moved
      if ('geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (!mountedRef.current || gpsRequestIdRef.current !== reqId) return;
            const { latitude, longitude } = pos.coords;
            const movedMeters = haversineMeters(existingGps.lat, existingGps.lng, latitude, longitude);
            const nextCoords = { lat: latitude, lng: longitude };
            gpsCoordsRef.current = nextCoords;
            setGpsCoords(nextCoords);
            placeOrMoveGpsDot(latitude, longitude);
            if (movedMeters > 25) {
              setRerouteTick((n) => n + 1);
            }
          },
          () => {
            // Keep routing smoothly from the last known GPS fix
          },
          { enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 }
        );
      }
      return;
    }

    if (!('geolocation' in navigator)) {
      setLocatingForDirections(false);
      setLocatingPinKey(null);
      const fallbackName =
        activeOriginRef.current.key === targetPinKey ? autoBaseOrigin.name : activeOriginRef.current.name;
      if (activeOriginRef.current.key === targetPinKey) {
        applySavedOrigin({ type: 'auto' }, false);
      }
      setGpsStatus(`GPS not supported — showing directions from ${fallbackName}.`);
      return;
    }

    setLocatingForDirections(true);
    setLocatingPinKey(targetPinKey);
    setGpsStatus('Finding your current location…');

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!mountedRef.current || gpsRequestIdRef.current !== reqId) return;
        const { latitude, longitude } = pos.coords;
        const coords = { lat: latitude, lng: longitude };
        gpsCoordsRef.current = coords;
        useGpsOriginRef.current = true;
        setGpsCoords(coords);
        setUseGpsOrigin(true);
        setLocatingForDirections(false);
        setLocatingPinKey(null);
        setRerouteTick((n) => n + 1);
        setGpsStatus('GPS locked — showing directions from your location');
        placeOrMoveGpsDot(latitude, longitude);
      },
      () => {
        if (!mountedRef.current || gpsRequestIdRef.current !== reqId) return;
        setLocatingForDirections(false);
        setLocatingPinKey(null);
        const sameAsTarget = activeOriginRef.current.key === targetPinKey;
        const fallbackName = sameAsTarget ? autoBaseOrigin.name : activeOriginRef.current.name;
        if (sameAsTarget) {
          applySavedOrigin({ type: 'auto' }, false);
        }
        setGpsStatus(`Location unavailable — showing directions from ${fallbackName}.`);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  const activeStep = route?.steps[currentStepIdx] ?? null;
  const nextTurn = route?.steps[currentStepIdx + 1] ?? null;
  const liveDistToNextTurn =
    navigating && gpsCoords && nextTurn
      ? haversineMeters(gpsCoords.lat, gpsCoords.lng, nextTurn.lat, nextTurn.lng)
      : activeStep?.distanceMeters ?? null;
  const liveDistToDest =
    navigating && gpsCoords && selectedPin
      ? haversineMeters(gpsCoords.lat, gpsCoords.lng, selectedPin.lat, selectedPin.lng)
      : null;

  return (
    <div className="space-y-3 pb-24 min-w-0 max-w-full">
      {/* Live In-App Navigation Banner */}
      {navigating && selectedPin && (
        <div className="bg-teal-800 text-white rounded-2xl p-4 shadow-md space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <TurnIcon kind={arrived ? 'arrive' : activeStep?.turnKind ?? 'straight'} className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-teal-200 uppercase tracking-wider">
                {arrived
                  ? 'Destination Reached'
                  : liveDistToNextTurn !== null && liveDistToNextTurn > 0
                    ? `In ${formatShortDistance(liveDistToNextTurn)}`
                    : `Step ${currentStepIdx + 1} of ${route?.steps.length ?? 1}`}
              </div>
              <div className="text-base font-bold leading-snug mt-0.5">
                {arrived ? `Arrived at ${selectedPin.name}` : activeStep?.instruction ?? `Head toward ${selectedPin.name}`}
              </div>
              {liveDistToDest !== null && !arrived && (
                <div className="text-xs text-teal-100 mt-1">
                  {formatShortDistance(liveDistToDest)} remaining to {selectedPin.name}
                </div>
              )}
            </div>
          </div>

          {/* Live Nav Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/15 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setVoiceEnabled((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 font-semibold"
              >
                {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                {voiceEnabled ? 'Voice On' : 'Voice Off'}
              </button>
              {gpsCoords && (
                <button
                  type="button"
                  onClick={() => {
                    setUseGpsOrigin(true);
                    updateFollowGps(true);
                    setRerouteTick((n) => n + 1);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 font-semibold"
                  title="Recalculate route from current GPS position"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Reroute
                </button>
              )}
              {route && route.steps.length > 1 && !arrived && (
                <button
                  type="button"
                  onClick={() =>
                    setCurrentStepIdx((idx) => (idx + 1 < route.steps.length ? idx + 1 : 0))
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 font-semibold"
                >
                  Next Step →
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={stopNavigation}
              className="px-3 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-semibold"
            >
              End
            </button>
          </div>
        </div>
      )}

      {/* Filter & GPS bar (hidden while actively navigating for cleaner screen) */}
      {!navigating && (
        <div className="space-y-2 min-w-0">
          {/* Row 1: Full-width Pin Category Filters (also serves as color + icon pin legend) */}
          <div className="flex gap-1.5 overflow-x-auto max-w-full pb-0.5">
            {(
              [
                ['all', 'All'],
                ['hotel', 'Hotels'],
                ['food', 'Food'],
                ['coffee', 'Coffee'],
                ['bars', 'Bars'],
                ['sight', 'Sights'],
                ['transit', 'Transit'],
                ...(cityCheckIns.length > 0 ? ([['checkin', 'Check-Ins']] as const) : [])
              ] as const
            ).map(([val, label]) => {
              const isActive = filterKind === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => setFilterKind(val)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap shrink-0 transition ${
                    isActive
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {val !== 'all' && (
                    <span
                      className={`w-4 h-4 rounded-full inline-flex items-center justify-center text-white shrink-0 ${
                        isActive ? 'ring-1 ring-white/75' : ''
                      }`}
                      style={{ backgroundColor: PIN_COLORS[val] }}
                    >
                      <PinKindIcon kind={val} className="w-2.5 h-2.5" />
                    </span>
                  )}
                  {label}
                </button>
              );
            })}
          </div>

          {/* Row 2: Dedicated Map Actions (Check-In + Clear + Cache + GPS) */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
            <div className="flex items-center gap-1.5 shrink-0">
              {myCheckInState?.isActive ? (
                <div
                  className={`inline-flex items-stretch rounded-full border text-xs font-semibold whitespace-nowrap overflow-hidden transition ${
                    myCheckInState.phase === 'on_the_way'
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-emerald-600 bg-emerald-600 text-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => openCheckInModal()}
                    className="inline-flex items-center gap-1 pl-2.5 pr-2 py-1.5 hover:bg-black/10 transition"
                    title="Update your check-in"
                  >
                    {myCheckInState.phase === 'on_the_way' ? (
                      <Footprints className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Radio className="w-3.5 h-3.5 shrink-0" />
                    )}
                    {myCheckInState.phase === 'on_the_way'
                      ? `On the way · ${formatEtaMinutes(myCheckInState.etaMinutes ?? 1)}`
                      : 'Here'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const err = await onClearCheckIn();
                      if (err) window.alert(err);
                    }}
                    aria-label="Clear check-in"
                    title="Clear your check-in pin"
                    className="inline-flex items-center justify-center px-2 py-1.5 border-l border-white/25 hover:bg-black/15 transition"
                  >
                    <X className="w-3.5 h-3.5 shrink-0" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => openCheckInModal()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-slate-200 bg-white text-slate-700 hover:border-teal-600 text-xs font-semibold whitespace-nowrap transition"
                  title="Check in, set On the way, or update your pin"
                >
                  <Radio className="w-3.5 h-3.5 shrink-0" />
                  Check In
                </button>
              )}
              {(closedCountInCategory > 0 || hideClosed) && (
                <button
                  type="button"
                  onClick={() => setHideClosed((v) => !v)}
                  aria-pressed={hideClosed}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap transition ${
                    hideClosed
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : closedDayCountInCategory > 0
                        ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                        : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  }`}
                  title={
                    hideClosed
                      ? 'Showing open places only — tap to show closed pins again'
                      : `Hide ${closedCountInCategory} ${closedCountInCategory === 1 ? 'place' : 'places'} closed right now`
                  }
                >
                  <EyeOff className="w-3.5 h-3.5 shrink-0" />
                  {hideClosed
                    ? 'Open now only'
                    : `Hide closed (${closedCountInCategory})`}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {(() => {
                const totalCities = cities.length;
                const cachedCount = cities.filter((c) => cachedCityIds.includes(c.id)).length;
                const isCityCached = cachedCityIds.includes(city.id);
                return (
                  <button
                    type="button"
                    onClick={() => setOfflineCacheOpen((v) => !v)}
                    aria-expanded={offlineCacheOpen}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs font-medium whitespace-nowrap transition ${
                      cachingMap || offlineCacheOpen
                        ? 'border-teal-200 bg-teal-50 text-teal-800'
                        : isCityCached
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-teal-600'
                    }`}
                    title={
                      totalCities > 1
                        ? `Offline map downloads (${cachedCount}/${totalCities} cities cached)`
                        : `Download ${city.name} map tiles for offline use`
                    }
                  >
                    {cachingMap ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700" />
                    ) : isCityCached ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Download className="w-3.5 h-3.5 text-teal-700" />
                    )}
                    <span>{isCityCached ? 'Cached' : 'Offline'}</span>
                  </button>
                );
              })()}
              <button
                type="button"
                onClick={handleLocateMe}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs font-medium whitespace-nowrap transition ${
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
          </div>

          {(offlineCacheOpen || cachingMap || cacheLabel) && (() => {
            const totalCities = cities.length;
            const cachedCount = cities.filter((c) => cachedCityIds.includes(c.id)).length;
            const isCityCached = cachedCityIds.includes(city.id);
            const allCached = totalCities > 0 && cachedCount >= totalCities;
            return (
              <div className="bg-white border border-slate-200 rounded-2xl p-2.5 space-y-2 shadow-2xs">
                {offlineCacheOpen && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-600">
                      Offline Maps{totalCities > 1 ? ` (${cachedCount}/${totalCities} cities)` : ''}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCacheCityMap}
                        disabled={cachingMap}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border text-[11px] font-semibold whitespace-nowrap transition disabled:opacity-60 ${
                          isCityCached
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-teal-600'
                        }`}
                      >
                        <Download className="w-3 h-3" />
                        {isCityCached ? `Refresh ${city.name}` : `Cache ${city.name}`}
                      </button>
                      {totalCities > 1 && !allCached && (
                        <button
                          type="button"
                          onClick={handleCacheAllCities}
                          disabled={cachingMap}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold whitespace-nowrap transition disabled:opacity-60"
                        >
                          <Download className="w-3 h-3" />
                          Cache All
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {cacheLabel && (
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] text-teal-700 font-medium">{cacheLabel}</p>
                    {cachingMap ? (
                      <button
                        type="button"
                        onClick={() => {
                          cacheAbortRef.current?.abort();
                          setCachingMap(false);
                          setCacheLabel('Map caching cancelled.');
                        }}
                        className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 underline shrink-0"
                      >
                        Cancel
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setCacheLabel(null)}
                        aria-label="Dismiss cache status"
                        className="p-0.5 rounded text-slate-400 hover:text-slate-700 shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Active Group Check-Ins Strip (Indigo = On the way, Emerald = Here, Slate = Last seen) */}
          {cityCheckIns.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto max-w-full pb-0.5">
              {cityCheckIns.map((ci) => {
                const t = travelerObjById.get(ci.traveler_id);
                if (!t) return null;
                const state = getCheckInState(ci, checkInNowMs);
                if (!state.isVisible || state.phase === 'expired') return null;
                const isOnTheWay = state.phase === 'on_the_way';
                const isHere = state.phase === 'here';
                const isMine = ci.traveler_id === currentTravelerId;
                const pinKey = `checkin-${ci.traveler_id}`;
                const isSelected = selectedPin?.key === pinKey;
                const isLocatingThis = locatingForDirections && locatingPinKey === pinKey;
                const isRoutingThis = directionsOpen && isSelected;
                return (
                  <div
                    key={ci.traveler_id}
                    className={`inline-flex items-stretch rounded-full border text-[11px] font-semibold whitespace-nowrap shrink-0 overflow-hidden transition ${
                      isOnTheWay
                        ? `bg-indigo-50 text-indigo-800 border-indigo-200 ${isSelected ? 'ring-1 ring-indigo-500' : ''}`
                        : isHere
                          ? `bg-emerald-50 text-emerald-800 border-emerald-200 ${isSelected ? 'ring-1 ring-emerald-500' : ''}`
                          : `bg-slate-100 text-slate-600 border-slate-200 ${isSelected ? 'ring-1 ring-slate-400' : ''}`
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setFilterKind('all');
                        setSelectedKey(pinKey);
                        mapRef.current?.flyTo({ center: [ci.lng, ci.lat], zoom: 14.5, duration: 450 });
                      }}
                      className="inline-flex items-center gap-1.5 pl-2.5 pr-2 py-1 text-left"
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isOnTheWay
                            ? 'bg-indigo-600'
                            : isHere
                              ? 'bg-emerald-600'
                              : 'bg-slate-400'
                        }`}
                      />
                      <span>{t.display_name}</span>
                      <span className="opacity-75">
                        {formatCheckInStripText(ci, checkInNowMs)}
                      </span>
                    </button>
                    {isMine ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const err = await onClearCheckIn();
                          if (err) window.alert(err);
                        }}
                        aria-label="Clear my check-in pin"
                        title="Clear my check-in pin"
                        className={`inline-flex items-center justify-center px-2 py-1 border-l transition ${
                          isOnTheWay
                            ? 'border-indigo-200 hover:bg-indigo-100 hover:text-red-600'
                            : isHere
                              ? 'border-emerald-200 hover:bg-emerald-100 hover:text-red-600'
                              : 'border-slate-200 hover:bg-slate-200 hover:text-red-600'
                        }`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleDirectionsFromCurrentLocation(pinKey)}
                        aria-label={`Directions from current location to ${t.display_name} at ${ci.place_name}`}
                        title={`Directions from current location to ${ci.place_name}`}
                        className={`inline-flex items-center justify-center px-2 py-1 border-l transition ${
                          isRoutingThis
                            ? isOnTheWay
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : isHere
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-slate-600 text-white border-slate-600'
                            : isOnTheWay
                              ? 'border-indigo-200 hover:bg-indigo-100'
                              : isHere
                                ? 'border-emerald-200 hover:bg-emerald-100'
                                : 'border-slate-200 hover:bg-slate-200'
                        }`}
                      >
                        {isLocatingThis ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Navigation className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {gpsStatus && <p className="text-[11px] text-slate-500 px-1">{gpsStatus}</p>}

      {/* MapLibre Canvas */}
      <div className="relative w-full h-80 sm:h-96 rounded-2xl overflow-hidden border border-slate-200 bg-slate-200">
        {mapError ? (
          <div className="w-full h-full flex items-center justify-center p-6 text-center text-xs text-slate-600 bg-slate-100">
            {mapError}
          </div>
        ) : (
          <div ref={mapContainerRef} className="w-full h-full" />
        )}
        <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-white/95 border border-slate-200 text-[11px] font-medium text-slate-700 shadow-2xs flex flex-wrap items-center gap-1.5 max-w-[calc(100%-56px)]">
          <span>
            {city.name} · {visiblePins.length} {visiblePins.length === 1 ? 'pin' : 'pins'}
          </span>
          {closedNowCountInCategory > 0 && !hideClosed && (
            <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
              <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" aria-hidden="true" />
              {closedNowCountInCategory} closed now
            </span>
          )}
          {closedDayCountInCategory > 0 && !hideClosed && (
            <span className="inline-flex items-center gap-1 text-red-600 font-semibold">
              <span className="w-2 h-2 rounded-full bg-red-600 inline-block" aria-hidden="true" />
              {closedDayCountInCategory} closed today
            </span>
          )}
        </div>
        {navigating && gpsCoords && !followGps && (
          <button
            type="button"
            onClick={() => {
              updateFollowGps(true);
              mapRef.current?.flyTo({ center: [gpsCoords.lng, gpsCoords.lat], zoom: 16, duration: 400 });
            }}
            className="absolute bottom-2.5 left-2.5 px-3 py-1.5 rounded-full bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1 shadow-md"
          >
            <LocateFixed className="w-3.5 h-3.5" />
            Re-center
          </button>
        )}
        {directionsOpen && route && !navigating && (
          <button
            type="button"
            onClick={closeDirections}
            className="absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-full bg-slate-900/90 text-white text-[11px] font-semibold inline-flex items-center gap-1 shadow-sm"
          >
            <X className="w-3 h-3" />
            Clear route
          </button>
        )}
      </div>

      {/* Starting Point Selector for Distances, Directions & Map Default (under the map) */}
      {!navigating && (
        <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 font-medium shrink-0">From:</span>
          <select
            aria-label="Default starting point for map, distances, and directions"
            value={
              useGpsOrigin && gpsCoords
                ? 'gps'
                : savedOrigin.type === 'auto'
                  ? 'auto'
                  : savedOrigin.type === 'custom'
                    ? 'custom'
                    : pins.some((p) => p.key === savedOrigin.pinKey)
                      ? savedOrigin.pinKey
                      : 'auto'
            }
            onChange={(e) => {
              const val = e.target.value;
              if (val === 'gps') {
                setUseGpsOrigin(true);
                if (gpsCoords && mapRef.current) {
                  mapRef.current.flyTo({ center: [gpsCoords.lng, gpsCoords.lat], zoom: 14, duration: 500 });
                }
              } else if (val === 'auto') {
                applySavedOrigin({ type: 'auto' });
              } else if (val === 'custom') {
                setUseGpsOrigin(false);
                if (savedOrigin.type === 'custom' && mapRef.current) {
                  mapRef.current.flyTo({ center: [savedOrigin.lng, savedOrigin.lat], zoom: 13.8, duration: 500 });
                }
              } else {
                applySavedOrigin({ type: 'pin', pinKey: val });
              }
            }}
            className="flex-1 min-w-0 bg-transparent font-semibold text-slate-800 text-xs focus:outline-none truncate"
          >
            {gpsCoords && <option value="gps">My Live GPS Location</option>}
            <option value="auto">Auto ({autoBaseOrigin.name})</option>
            {savedOrigin.type === 'custom' && (
              <option value="custom">Area: {savedOrigin.name}</option>
            )}
            {hotelPins.length > 0 && (
              <optgroup label="Hotels & Stays">
                {hotelPins.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                    {p.isUserHotel ? ' (My Stay)' : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {planPins.length > 0 && (
              <optgroup label="Saved Places">
                {planPins.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
            {checkInPins.length > 0 && (
              <optgroup label="Check-Ins">
                {checkInPins.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <div className="flex items-center gap-1 shrink-0">
            {(savedOrigin.type !== 'auto' || useGpsOrigin) && (
              <button
                type="button"
                onClick={() => applySavedOrigin({ type: 'auto' })}
                title={`Reset starting location to ${autoBaseOrigin.name}`}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:border-teal-600 text-[11px] font-semibold text-slate-600 hover:text-teal-700 transition"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            )}
            <button
              type="button"
              onClick={() => setStartAreaModalOpen(true)}
              title="Choose a hotel, GPS, or custom area as your default starting location"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-[11px] font-semibold text-teal-700 transition"
            >
              <Crosshair className="w-3 h-3" />
              Area
            </button>
          </div>
        </div>
      )}

      {/* Selected Pin Card + In-App Directions & Start Navigation */}
      {selectedPin && (
        <div
          className={`bg-white border rounded-2xl p-4 space-y-3 shadow-2xs ${
            selectedPinClosedStatus?.kind === 'closed_now'
              ? 'border-amber-300/90'
              : selectedPinClosedStatus?.isClosed
                ? 'border-red-300/90'
                : 'border-slate-200'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold text-white shrink-0"
                  style={{
                    backgroundColor:
                      selectedPin.kind === 'checkin'
                        ? CHECKIN_PHASE_COLORS[selectedPin.checkInPhase ?? 'here']
                        : PIN_COLORS[selectedPin.kind]
                  }}
                >
                  <PinKindIcon kind={selectedPin.kind} className="w-3 h-3" />
                  {selectedPin.kind === 'checkin'
                    ? CHECKIN_PHASE_LABELS[selectedPin.checkInPhase ?? 'here']
                    : PIN_LABELS[selectedPin.kind]}
                </span>
                {selectedPinClosedStatus?.isClosed && selectedPinClosedStatus.label ? (
                  selectedPinClosedStatus.kind === 'closed_now' ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-semibold shrink-0">
                      <Clock className="w-3 h-3 text-amber-700 shrink-0" />
                      {selectedPinClosedStatus.label}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 text-[11px] font-semibold shrink-0">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      {selectedPinClosedStatus.label}
                    </span>
                  )
                ) : selectedPinClosedStatus?.isOpenNow ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold shrink-0">
                    Open now
                  </span>
                ) : null}
                {activeOrigin.key === selectedPin.key ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full">
                    <Crosshair className="w-3 h-3" />
                    Start
                  </span>
                ) : (
                  straightMeters !== null &&
                  !directionsOpen && (
                    <span className="text-[11px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-full">
                      {formatShortDistance(straightMeters)} away
                    </span>
                  )
                )}
              </div>
              <h3 className="text-sm font-bold text-slate-900 mt-0.5">{selectedPin.name}</h3>
              <p className="text-xs text-slate-600">{selectedPin.subtitle}</p>
            </div>

            {!navigating && (activeOrigin.key !== selectedPin.key || selectedPin.kind === 'checkin') && (
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (directionsOpen) {
                      closeDirections();
                    } else if (selectedPin.kind === 'checkin') {
                      handleDirectionsFromCurrentLocation(selectedPin.key);
                    } else {
                      setDirectionsOpen(true);
                      setShowSteps(true);
                    }
                  }}
                  title={
                    selectedPin.kind === 'checkin' && !directionsOpen
                      ? 'Route from your current GPS location to this check-in'
                      : undefined
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition ${
                    directionsOpen
                      ? 'bg-slate-100 hover:bg-slate-200/80 text-slate-800 border border-slate-300'
                      : 'bg-teal-700 hover:bg-teal-800 text-white'
                  }`}
                >
                  {locatingForDirections && locatingPinKey === selectedPin.key ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Navigation className="w-3.5 h-3.5" />
                  )}
                  {directionsOpen ? 'Hide Route' : 'Directions'}
                </button>
                {activeOrigin.key !== selectedPin.key && (
                  <button
                    type="button"
                    onClick={() => applySavedOrigin({ type: 'pin', pinKey: selectedPin.key }, false)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline"
                    title={`Use ${selectedPin.name} as your default starting point in ${city.name}`}
                  >
                    <Crosshair className="w-3 h-3" />
                    Set as Start
                  </button>
                )}
              </div>
            )}
          </div>

          {!navigating && selectedPin.key === `checkin-${currentTravelerId}` && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => openCheckInModal()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-semibold transition"
              >
                <Radio className="w-3.5 h-3.5 text-teal-700" />
                Update Check-In
              </button>
              <button
                type="button"
                disabled={quickCheckInBusy !== null}
                onClick={async () => {
                  setQuickCheckInBusy('clear');
                  try {
                    const err = await onClearCheckIn();
                    if (err) window.alert(err);
                  } finally {
                    setQuickCheckInBusy(null);
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-red-600 hover:border-red-300 text-xs font-semibold transition disabled:opacity-60"
              >
                <X className="w-3.5 h-3.5" />
                {quickCheckInBusy === 'clear' ? 'Clearing…' : 'Clear My Pin'}
              </button>
            </div>
          )}

          {!navigating && selectedPin.kind !== 'checkin' && (() => {
            const isCheckedInAtSelected =
              Boolean(
                myCheckIn &&
                  myCheckInState?.isActive &&
                  myCheckIn.city_id === city.id &&
                  myCheckIn.place_name.trim().toLowerCase() ===
                    selectedPin.name.trim().toLowerCase()
              );
            const isHereHere = isCheckedInAtSelected && myCheckInState?.phase === 'here';
            const isOnTheWayHere = isCheckedInAtSelected && myCheckInState?.phase === 'on_the_way';
            const hasActiveRouteEta = Boolean(directionsOpen && route && !locatingForDirections);
            const hasWalkEstimate = straightMeters !== null && straightMeters > 100;
            const suggestedEtaMinutes =
              hasActiveRouteEta && route
                ? clampEtaMinutes(Math.round(route.durationSeconds / 60))
                : hasWalkEstimate
                  ? estimateWalkMinutes(straightMeters)
                  : NEARBY_ON_THE_WAY_MINUTES;
            const suggestedEtaSourceLabel = hasActiveRouteEta
              ? `Active ${travelMode} route from ${activeOrigin.name}`
              : hasWalkEstimate
                ? `Est. walk from ${activeOrigin.name}`
                : undefined;

            async function handlePinQuickHere() {
              if (!selectedPin) return;
              setQuickCheckInBusy('here');
              try {
                const err = await onSaveCheckIn({
                  traveler_id: currentTravelerId,
                  city_id: city.id,
                  place_name: selectedPin.name,
                  lat: selectedPin.lat,
                  lng: selectedPin.lng,
                  status: 'here',
                  arriving_at: null,
                  expires_at: null,
                  note: null
                });
                if (err) window.alert(err);
              } finally {
                setQuickCheckInBusy(null);
              }
            }

            async function handlePinQuickClear() {
              setQuickCheckInBusy('clear');
              try {
                const err = await onClearCheckIn();
                if (err) window.alert(err);
              } finally {
                setQuickCheckInBusy(null);
              }
            }

            return (
              <div className="flex flex-wrap items-center gap-1.5">
                {isHereHere ? (
                  <>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 text-white text-xs font-semibold">
                      <Check className="w-3.5 h-3.5" />
                      Checked in here
                    </span>
                    <button
                      type="button"
                      disabled={quickCheckInBusy !== null}
                      onClick={handlePinQuickClear}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-red-600 hover:border-red-300 text-xs font-semibold transition disabled:opacity-60"
                    >
                      {quickCheckInBusy === 'clear' ? 'Clearing…' : 'Clear'}
                    </button>
                  </>
                ) : isOnTheWayHere ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        openCheckInModal({
                          placeName: selectedPin.name,
                          lat: selectedPin.lat,
                          lng: selectedPin.lng,
                          mode: 'on_the_way',
                          etaMinutes: myCheckInState?.etaMinutes ?? suggestedEtaMinutes,
                          baselineEtaMinutes: suggestedEtaMinutes,
                          etaSourceLabel: suggestedEtaSourceLabel,
                          timingOnly: true
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition"
                      title="Tap to adjust your arrival or stay time"
                    >
                      <Footprints className="w-3.5 h-3.5" />
                      On the way · ~{formatEtaMinutes(myCheckInState?.etaMinutes ?? 1)}
                    </button>
                    <button
                      type="button"
                      disabled={quickCheckInBusy !== null}
                      onClick={handlePinQuickHere}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold transition disabled:opacity-60"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {quickCheckInBusy === 'here' ? 'Saving…' : "I'm Here"}
                    </button>
                    <button
                      type="button"
                      disabled={quickCheckInBusy !== null}
                      onClick={handlePinQuickClear}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-red-600 hover:border-red-300 text-xs font-semibold transition disabled:opacity-60"
                    >
                      {quickCheckInBusy === 'clear' ? 'Clearing…' : 'Clear'}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={quickCheckInBusy !== null}
                      onClick={handlePinQuickHere}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold transition disabled:opacity-60"
                      title={`Check in at ${selectedPin.name} (auto-fades after 2 hrs)`}
                    >
                      <Radio className="w-3.5 h-3.5 text-emerald-600" />
                      {quickCheckInBusy === 'here' ? 'Checking in…' : 'Check In Here'}
                    </button>
                    <button
                      type="button"
                      disabled={quickCheckInBusy !== null}
                      onClick={() =>
                        openCheckInModal({
                          placeName: selectedPin.name,
                          lat: selectedPin.lat,
                          lng: selectedPin.lng,
                          mode: 'on_the_way',
                          etaMinutes: suggestedEtaMinutes,
                          etaSourceLabel: suggestedEtaSourceLabel,
                          timingOnly: true
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold transition disabled:opacity-60"
                      title={`Set your ETA to ${selectedPin.name} (defaults to ~${formatEtaMinutes(suggestedEtaMinutes)})`}
                    >
                      <Footprints className="w-3.5 h-3.5 text-indigo-600" />
                      {`On the way (~${formatEtaMinutes(suggestedEtaMinutes)})`}
                    </button>
                  </>
                )}
              </div>
            );
          })()}

          {(selectedPin.locationNote || selectedPin.details) && (
            <div className="space-y-2">
              {selectedPin.locationNote && (
                <div className="flex items-start gap-2 rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                  <Lightbulb className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Location Tip
                    </span>
                    <p className="text-xs font-medium text-slate-700 leading-snug whitespace-pre-line break-words">
                      {selectedPin.locationNote}
                    </p>
                  </div>
                </div>
              )}
              {selectedPin.details && (
                <p className="text-xs text-slate-500 leading-relaxed break-words">
                  {selectedPin.details}
                </p>
              )}
            </div>
          )}

          {selectedPin.location && (
            <PlaceInsightsBar
              location={selectedPin.location}
              fallbackTitle={selectedPin.name}
              details={
                selectedPin.location.google_place_id
                  ? (pinPlaceDetails[selectedPin.location.google_place_id] ?? null)
                  : null
              }
              itemDate={null}
              timeLabel={null}
              todayIso={effectiveTodayIso}
              city={city}
              highlightClosedToday
              onShowTaxi={setTaxiTarget}
            />
          )}

          {/* Active Directions & Step-by-Step Drawer */}
          {directionsOpen && (locatingForDirections || activeOrigin.key !== selectedPin.key) && (() => {
            const externalOrigin =
              useGpsOrigin || locatingForDirections
                ? null
                : { lat: activeOrigin.lat, lng: activeOrigin.lng };
            const googleMapsDirUrl = buildGoogleMapsDirectionsUrl({
              to: { lat: selectedPin.lat, lng: selectedPin.lng },
              from: externalOrigin,
              mode: travelMode
            });
            const appleMapsDirUrl = buildAppleMapsDirectionsUrl({
              to: { lat: selectedPin.lat, lng: selectedPin.lng },
              from: externalOrigin,
              mode: travelMode
            });
            return (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-600 truncate">
                    From{' '}
                    <strong className="text-slate-900">
                      {locatingForDirections ? 'Current Location…' : activeOrigin.name}
                    </strong>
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

                {locatingForDirections ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-1">
                    <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
                    Finding your current location…
                  </div>
                ) : routeLoading ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-1">
                    <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
                    Calculating {travelMode} route…
                  </div>
                ) : route ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-bold text-slate-900">
                        {formatDuration(route.durationSeconds)}{' '}
                        <span className="text-xs font-medium text-slate-600">
                          · {formatDistance(route.distanceMeters)}
                        </span>
                      </div>
                      {!navigating && (
                        <button
                          type="button"
                          onClick={startNavigation}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                          Start Live Nav
                        </button>
                      )}
                    </div>

                    {route.isEstimate && (
                      <div className="text-[11px] px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
                        Offline mode: showing cached/estimated distance. Live GPS dot still tracks you!
                      </div>
                    )}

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
                          <ol className="mt-2 space-y-1 max-h-56 overflow-y-auto pr-1 text-xs">
                            {route.steps.map((step, idx) => {
                              const isCurrent = navigating && idx === currentStepIdx;
                              return (
                                <li key={idx}>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (navigating) setCurrentStepIdx(idx);
                                      mapRef.current?.flyTo({ center: [step.lng, step.lat], zoom: 16, duration: 350 });
                                    }}
                                    className={`w-full text-left flex items-start gap-2 p-2 rounded-lg cursor-pointer transition ${
                                      isCurrent
                                        ? 'bg-teal-100/80 text-teal-950 font-semibold border border-teal-300'
                                        : 'text-slate-700 hover:bg-slate-100'
                                    }`}
                                  >
                                    <TurnIcon kind={step.turnKind} className="w-4 h-4 shrink-0 mt-0.5 text-teal-700" />
                                    <span className="flex-1 leading-snug">{step.instruction}</span>
                                    {step.distanceMeters > 0 && (
                                      <span className="text-[11px] text-slate-400 shrink-0">
                                        {formatShortDistance(step.distanceMeters)}
                                      </span>
                                    )}
                                  </button>
                                </li>
                              );
                            })}
                          </ol>
                        )}
                      </div>
                    )}
                  </div>
                ) : null}

                {/* External Maps Handoff (great for live transit/walking turn-by-turn) */}
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/80 text-[11px]">
                  <span className="text-slate-500 font-medium">Open in:</span>
                  <a
                    href={googleMapsDirUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-600 text-slate-700 font-semibold transition"
                  >
                    <ExternalLink className="w-3 h-3 text-teal-700" />
                    Google Maps
                  </a>
                  <a
                    href={appleMapsDirUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-600 text-slate-700 font-semibold transition"
                  >
                    <ExternalLink className="w-3 h-3 text-teal-700" />
                    Apple Maps
                  </a>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Offline-Safe Pin Directory sorted by distance (Start at top) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {city.name} Saved Pins
          </h3>
          <span className="text-[11px] text-slate-400 truncate max-w-[180px]">
            From {activeOrigin.name}
          </span>
        </div>
        {sortedVisiblePins.length === 0 && hideClosed && closedCountInCategory > 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-4 text-center space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              All {closedCountInCategory} {closedCountInCategory === 1 ? 'pin' : 'pins'} in this view are closed right now.
            </p>
            <button
              type="button"
              onClick={() => setHideClosed(false)}
              className="px-3 py-1 rounded-xl text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 transition"
            >
              Show closed pins
            </button>
          </div>
        ) : (
          sortedVisiblePins.map(({ pin, dist }) => {
            const active = selectedPin?.key === pin.key;
            const closedStatus = pinClosedStatusByKey.get(pin.key);
            const isClosed = Boolean(closedStatus?.isClosed);
            const isClosedNow = Boolean(closedStatus?.kind === 'closed_now');
            const isClosedAllDay = isClosed && !isClosedNow;

            return (
              <button
                key={pin.key}
                type="button"
                onClick={() => {
                  setSelectedKey(pin.key);
                  mapRef.current?.flyTo({ center: [pin.lng, pin.lat], zoom: 14, duration: 450 });
                }}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 transition ${
                  active
                    ? isClosedAllDay
                      ? 'bg-white border-red-500 ring-1 ring-red-500'
                      : isClosedNow
                        ? 'bg-white border-amber-500 ring-1 ring-amber-500'
                        : 'bg-white border-teal-600 ring-1 ring-teal-600'
                    : isClosedAllDay
                      ? 'bg-red-50/35 border-red-200/80'
                      : isClosedNow
                        ? 'bg-amber-50/35 border-amber-200/80'
                        : 'bg-white border-slate-200'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-6 h-6 rounded-full inline-flex items-center justify-center text-white shrink-0 text-[10px] font-bold ${
                      isClosedAllDay
                        ? 'opacity-60 ring-2 ring-red-200'
                        : isClosedNow
                          ? 'opacity-80 ring-2 ring-amber-200'
                          : ''
                    }`}
                    title={
                      isClosed && closedStatus?.label
                        ? `${PIN_LABELS[pin.kind]} · ${closedStatus.label}`
                        : PIN_LABELS[pin.kind]
                    }
                    style={{
                      backgroundColor:
                        pin.kind === 'checkin'
                          ? CHECKIN_PHASE_COLORS[pin.checkInPhase ?? 'here']
                          : PIN_COLORS[pin.kind]
                    }}
                  >
                    {pin.kind === 'checkin' ? (
                      pin.initials ?? '?'
                    ) : (
                      <PinKindIcon kind={pin.kind} className="w-3.5 h-3.5" />
                    )}
                  </span>
                  <span
                    className={`truncate font-medium ${
                      isClosedAllDay ? 'text-slate-600' : 'text-slate-900'
                    }`}
                  >
                    {pin.name}
                  </span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {isClosed && closedStatus?.shortLabel && (
                    <span
                      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border text-[10px] font-semibold ${
                        isClosedNow
                          ? 'bg-amber-100 text-amber-900 border-amber-300'
                          : 'bg-red-100 text-red-700 border-red-200'
                      }`}
                    >
                      {closedStatus.shortLabel}
                    </span>
                  )}
                  <span className="text-[11px] text-slate-500 font-medium">
                    {dist !== null ? formatShortDistance(dist) : 'Start'}
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>
      {/* Check-In Modal */}
      {checkInModalOpen && (
        <CheckInModal
          city={city}
          currentTravelerId={currentTravelerId}
          myCheckIn={myCheckIn}
          quickPlaces={pins
            .filter((p) => p.kind !== 'checkin')
            .slice(0, 12)
            .map((p) => ({ key: p.key, name: p.name, lat: p.lat, lng: p.lng }))}
          origin={{ name: activeOrigin.name, lat: activeOrigin.lat, lng: activeOrigin.lng }}
          initialDraft={checkInDraft}
          nowMs={checkInNowMs}
          onClose={closeCheckInModal}
          onSave={onSaveCheckIn}
          onClear={onClearCheckIn}
        />
      )}
      {/* Default Starting Location / Custom Area Modal */}
      {startAreaModalOpen && (
        <SetStartAreaModal
          city={city}
          autoLabel={autoBaseOrigin.name}
          currentSavedOrigin={savedOrigin}
          hotelPins={hotelPins.map((p) => ({
            key: p.key,
            name: p.name,
            isUserHotel: p.isUserHotel
          }))}
          mapCenter={
            mapRef.current
              ? (() => {
                  const c = mapRef.current.getCenter();
                  return { lat: c.lat, lng: c.lng };
                })()
              : null
          }
          onClose={() => setStartAreaModalOpen(false)}
          onSelectOrigin={(next) => applySavedOrigin(next)}
        />
      )}
      {taxiTarget && (
        <TaxiCardModal target={taxiTarget} onClose={() => setTaxiTarget(null)} />
      )}
    </div>
  );
}
