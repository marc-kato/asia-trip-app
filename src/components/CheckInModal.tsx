import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  Footprints,
  Loader2,
  LocateFixed,
  MapPin,
  RotateCcw,
  Trash2,
  X
} from 'lucide-react';
import type { CheckIn, City } from '../data/types';
import {
  addEtaMinutes,
  buildArrivingAtIso,
  CHECKIN_MAX_ETA_MINUTES,
  CHECKIN_MAX_HERE_DURATION_MINUTES,
  clampEtaMinutes,
  DEFAULT_HERE_DURATION_MINUTES,
  DEFAULT_ON_THE_WAY_MINUTES,
  estimateWalkMinutesBetween,
  formatCheckInPinSubtitle,
  formatEtaMinutes,
  formatShortClockTime,
  getCheckInState,
  HERE_DURATION_PRESET_MINUTES,
  NEARBY_ON_THE_WAY_MINUTES,
  ON_THE_WAY_ADD_MINUTES,
  ON_THE_WAY_PRESET_MINUTES
} from '../lib/checkIns';
import type { UpsertCheckInInput } from '../lib/tripService';
import { ModalShell } from './ModalShell';
import { PlaceSearchBox } from './PlaceSearchBox';

interface QuickPlace {
  key: string;
  name: string;
  lat: number;
  lng: number;
}

export type CheckInMode = 'here' | 'on_the_way';

export interface CheckInOrigin {
  name: string;
  lat: number;
  lng: number;
}

export interface CheckInModalDraft {
  placeName: string;
  lat: number;
  lng: number;
  mode: CheckInMode;
  etaMinutes?: number;
  baselineEtaMinutes?: number;
  etaSourceLabel?: string;
  /** When true, render a focused sheet showing only arrival & stay-here time controls. */
  timingOnly?: boolean;
}

interface BaselineEtaEstimate {
  minutes: number;
  sourceLabel: string;
}

const HOUR_OPTIONS = Array.from({ length: 13 }, (_, i) => i); // 0..12 hr
const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, i) => i); // 0..59 min

interface CheckInModalProps {
  city: City;
  currentTravelerId: number;
  myCheckIn: CheckIn | null;
  quickPlaces: QuickPlace[];
  origin?: CheckInOrigin | null;
  initialDraft?: CheckInModalDraft | null;
  nowMs?: number;
  onClose: () => void;
  onSave: (input: UpsertCheckInInput) => Promise<string | null>;
  onClear: () => Promise<string | null>;
}

export function CheckInModal({
  city,
  currentTravelerId,
  myCheckIn,
  quickPlaces,
  origin = null,
  initialDraft = null,
  nowMs,
  onClose,
  onSave,
  onClear
}: CheckInModalProps) {
  const resolvedNowMs = nowMs ?? Date.now();
  const isTimingOnly = Boolean(initialDraft?.timingOnly);
  const myState = myCheckIn ? getCheckInState(myCheckIn, resolvedNowMs) : null;
  const visibleCheckIn = myCheckIn && myState?.isVisible ? myCheckIn : null;

  const draftMatchesExisting = Boolean(
    initialDraft &&
      visibleCheckIn &&
      visibleCheckIn.place_name.trim().toLowerCase() ===
        initialDraft.placeName.trim().toLowerCase()
  );

  const existingCustomHereMinutes = (() => {
    if (!visibleCheckIn?.expires_at || !myState) return null;
    if (initialDraft && !draftMatchesExisting) return null;
    const expiresMs = Date.parse(visibleCheckIn.expires_at);
    const refMs =
      myState.phase === 'on_the_way' && myState.arrivalMs ? myState.arrivalMs : resolvedNowMs;
    if (!Number.isFinite(expiresMs) || expiresMs <= refMs) return null;
    return Math.min(
      CHECKIN_MAX_HERE_DURATION_MINUTES,
      Math.max(1, Math.round((expiresMs - refMs) / 60_000))
    );
  })();

  function computeWalkEstimate(
    targetLat: number | null,
    targetLng: number | null
  ): BaselineEtaEstimate | null {
    if (!origin || targetLat === null || targetLng === null) return null;
    const mins = estimateWalkMinutesBetween(origin, { lat: targetLat, lng: targetLng });
    if (mins === null) return null;
    return {
      minutes: mins,
      sourceLabel: `Est. walk from ${origin.name}`
    };
  }

  const initialPlaceName = initialDraft?.placeName ?? visibleCheckIn?.place_name ?? '';
  const initialLat = initialDraft?.lat ?? visibleCheckIn?.lat ?? null;
  const initialLng = initialDraft?.lng ?? visibleCheckIn?.lng ?? null;

  const draftBaselineMinutes = initialDraft?.baselineEtaMinutes ?? initialDraft?.etaMinutes;
  const initialBaselineEstimate: BaselineEtaEstimate | null =
    draftBaselineMinutes !== undefined && initialDraft?.etaSourceLabel
      ? {
          minutes: clampEtaMinutes(draftBaselineMinutes),
          sourceLabel: initialDraft.etaSourceLabel
        }
      : computeWalkEstimate(initialLat, initialLng);

  const initialEtaMinutes = (() => {
    if (initialDraft?.etaMinutes !== undefined) {
      return clampEtaMinutes(initialDraft.etaMinutes);
    }
    if (myState?.phase === 'on_the_way' && myState.etaMinutes) {
      return clampEtaMinutes(myState.etaMinutes);
    }
    if (initialBaselineEstimate) {
      return initialBaselineEstimate.minutes;
    }
    if (origin && initialLat !== null && initialLng !== null) {
      return NEARBY_ON_THE_WAY_MINUTES;
    }
    return DEFAULT_ON_THE_WAY_MINUTES;
  })();

  const [placeName, setPlaceName] = useState(initialPlaceName);
  const [lat, setLat] = useState<number | null>(initialLat);
  const [lng, setLng] = useState<number | null>(initialLng);
  const [mode, setMode] = useState<CheckInMode>(
    initialDraft?.mode ?? (myState?.phase === 'on_the_way' ? 'on_the_way' : 'here')
  );
  const [baselineEstimate, setBaselineEstimate] = useState<BaselineEtaEstimate | null>(
    initialBaselineEstimate
  );
  const [etaMinutes, setEtaMinutes] = useState<number>(initialEtaMinutes);
  const [etaTouched, setEtaTouched] = useState<boolean>(
    Boolean(!initialDraft && myState?.phase === 'on_the_way' && myState.etaMinutes)
  );
  const [hereDurationMinutes, setHereDurationMinutes] = useState<number>(
    existingCustomHereMinutes ?? DEFAULT_HERE_DURATION_MINUTES
  );
  const [note, setNote] = useState(
    initialDraft && !draftMatchesExisting ? '' : (visibleCheckIn?.note ?? '')
  );
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const etaHours = Math.floor(etaMinutes / 60);
  const etaMinsRemainder = etaMinutes % 60;
  const hereHours = Math.floor(hereDurationMinutes / 60);
  const hereMinsRemainder = hereDurationMinutes % 60;
  const previewArrivalMs =
    mode === 'on_the_way' ? resolvedNowMs + etaMinutes * 60_000 : resolvedNowMs;
  const previewFadeMs = previewArrivalMs + hereDurationMinutes * 60_000;

  function applyDestination(nextName: string, nextLat: number | null, nextLng: number | null) {
    setPlaceName(nextName);
    setLat(nextLat);
    setLng(nextLng);
    const nextEstimate = computeWalkEstimate(nextLat, nextLng);
    setBaselineEstimate(nextEstimate);
    if (nextEstimate) {
      setEtaMinutes(nextEstimate.minutes);
      setEtaTouched(false);
    } else if (origin && nextLat !== null && nextLng !== null) {
      setEtaMinutes(NEARBY_ON_THE_WAY_MINUTES);
      setEtaTouched(false);
    }
  }

  function handleSelectMode(nextMode: CheckInMode) {
    setMode(nextMode);
    if (nextMode === 'on_the_way' && !etaTouched && baselineEstimate) {
      setEtaMinutes(baselineEstimate.minutes);
    }
  }

  function handleChangeEtaHours(nextHours: number) {
    setEtaTouched(true);
    if (nextHours >= 12) {
      setEtaMinutes(CHECKIN_MAX_ETA_MINUTES);
      return;
    }
    const nextMins = nextHours === 0 && etaMinsRemainder === 0 ? 5 : etaMinsRemainder;
    setEtaMinutes(clampEtaMinutes(nextHours * 60 + nextMins));
  }

  function handleChangeEtaMins(nextMins: number) {
    setEtaTouched(true);
    if (etaHours === 0 && nextMins === 0) {
      setEtaMinutes(1);
      return;
    }
    setEtaMinutes(clampEtaMinutes(etaHours * 60 + nextMins));
  }

  function handleSelectEtaPreset(mins: number) {
    setEtaTouched(true);
    setEtaMinutes(clampEtaMinutes(mins));
  }

  function handleAddEtaMinutes(delta: number) {
    setEtaTouched(true);
    setEtaMinutes((prev) => addEtaMinutes(prev, delta));
  }

  function handleResetToEstimate() {
    if (!baselineEstimate) return;
    setEtaMinutes(baselineEstimate.minutes);
    setEtaTouched(false);
  }

  function handleChangeHereHours(nextHours: number) {
    if (nextHours >= 12) {
      setHereDurationMinutes(CHECKIN_MAX_HERE_DURATION_MINUTES);
      return;
    }
    const nextMins = nextHours === 0 && hereMinsRemainder === 0 ? 15 : hereMinsRemainder;
    setHereDurationMinutes(
      Math.min(CHECKIN_MAX_HERE_DURATION_MINUTES, Math.max(1, nextHours * 60 + nextMins))
    );
  }

  function handleChangeHereMins(nextMins: number) {
    if (hereHours === 0 && nextMins === 0) {
      setHereDurationMinutes(1);
      return;
    }
    setHereDurationMinutes(
      Math.min(CHECKIN_MAX_HERE_DURATION_MINUTES, Math.max(1, hereHours * 60 + nextMins))
    );
  }

  function handleUseGps() {
    if (!('geolocation' in navigator)) {
      setError('GPS is not supported on this device.');
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!mountedRef.current) return;
        const nextLat = pos.coords.latitude;
        const nextLng = pos.coords.longitude;
        setLat(nextLat);
        setLng(nextLng);
        setPlaceName((prev) => (prev.trim() ? prev : `Near ${city.name}`));
        setBaselineEstimate(computeWalkEstimate(nextLat, nextLng));
        setMode('here');
        setLocating(false);
      },
      () => {
        if (!mountedRef.current) return;
        setError('Location permission denied or unavailable. Pick a saved place or search below.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function handleArrivedNow() {
    if (!visibleCheckIn) return;
    setSaving(true);
    setError(null);
    const saveNowMs = Date.now();
    const preservedExpiresAt =
      visibleCheckIn.expires_at && Date.parse(visibleCheckIn.expires_at) > saveNowMs + 60_000
        ? visibleCheckIn.expires_at
        : null;
    try {
      const err = await onSave({
        traveler_id: currentTravelerId,
        city_id: visibleCheckIn.city_id ?? city.id,
        place_name: visibleCheckIn.place_name,
        lat: visibleCheckIn.lat,
        lng: visibleCheckIn.lng,
        status: 'here',
        arriving_at: null,
        expires_at: preservedExpiresAt,
        note: visibleCheckIn.note
      });
      if (err) setError(err);
      else onClose();
    } catch {
      setError('Could not update check-in. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickClear() {
    setSaving(true);
    setError(null);
    try {
      const err = await onClear();
      if (err) setError(err);
      else onClose();
    } catch {
      setError('Could not clear check-in. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!placeName.trim()) {
      setError('Choose a place or tap Use My Live GPS.');
      return;
    }
    const finalLat = lat ?? city.center_lat;
    const finalLng = lng ?? city.center_lng;
    const saveNowMs = Date.now();
    const arrivalMs =
      mode === 'on_the_way' ? saveNowMs + clampEtaMinutes(etaMinutes) * 60_000 : saveNowMs;
    const expiresAt =
      hereDurationMinutes === DEFAULT_HERE_DURATION_MINUTES
        ? null
        : new Date(arrivalMs + hereDurationMinutes * 60_000).toISOString();

    setSaving(true);
    try {
      const err = await onSave({
        traveler_id: currentTravelerId,
        city_id: city.id,
        place_name: placeName.trim(),
        lat: finalLat,
        lng: finalLng,
        status: 'here',
        arriving_at: mode === 'on_the_way' ? buildArrivingAtIso(etaMinutes, saveNowMs) : null,
        expires_at: expiresAt,
        note: note.trim() || null
      });
      if (err) setError(err);
      else onClose();
    } catch {
      setError('Could not save check-in. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell onClose={onClose} ariaLabel={isTimingOnly ? 'On the Way Timing' : 'Traveler Check-In'}>
      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900">
            {isTimingOnly ? 'On the Way' : 'Traveler Check-In'}
          </h2>
          {placeName.trim() && (
            <p
              className={`text-xs font-medium truncate mt-0.5 ${
                mode === 'on_the_way' ? 'text-indigo-700' : 'text-emerald-700'
              }`}
            >
              {mode === 'on_the_way' ? `Heading to ${placeName.trim()}` : `At ${placeName.trim()}`}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close check-in modal"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
        <div className="p-5 overflow-y-auto space-y-4 flex-1 min-h-0">
          {/* Current Active / Last Seen Check-In Banner */}
          {!isTimingOnly && visibleCheckIn && myState && (
            <div
              className={`rounded-2xl border p-3.5 space-y-2.5 ${
                myState.phase === 'on_the_way'
                  ? 'bg-indigo-50 border-indigo-200 text-indigo-950'
                  : myState.phase === 'here'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="text-xs font-semibold">
                {formatCheckInPinSubtitle(visibleCheckIn, resolvedNowMs)}
              </div>
              <div className="flex gap-2">
                {myState.phase === 'on_the_way' && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleArrivedNow}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    I&apos;m Here Now
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleQuickClear}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:text-red-600 transition disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Mode Picker: Here Now vs On the Way */}
          <div className="space-y-3">
            {!isTimingOnly && (
              <>
                <label className="text-xs font-semibold text-slate-700">Where are you?</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectMode('here')}
                    className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
                      mode === 'here'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-300'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Here Now
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectMode('on_the_way')}
                    className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
                      mode === 'on_the_way'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                    }`}
                  >
                    <Footprints className="w-4 h-4" />
                    On the Way
                  </button>
                </div>
              </>
            )}

            {/* On the Way: Quick Chips + Hour/Minute Picker + Buffer Controls */}
            {mode === 'on_the_way' && (
              <div className="rounded-xl bg-indigo-50/70 border border-indigo-100 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-900">
                    <Clock className="w-3.5 h-3.5 text-indigo-600" />
                    Arriving in
                  </span>
                  <div className="flex items-center gap-1 flex-wrap">
                    {ON_THE_WAY_PRESET_MINUTES.map((mins) => {
                      const active = etaMinutes === mins;
                      return (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => handleSelectEtaPreset(mins)}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-indigo-800 border-indigo-200 hover:border-indigo-400'
                          }`}
                        >
                          {mins}m
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl border border-indigo-200 px-2.5 py-1.5">
                    <span className="text-[11px] font-semibold text-indigo-900">Hours</span>
                    <select
                      aria-label="Arrival hours"
                      value={etaHours}
                      onChange={(e) => handleChangeEtaHours(Number(e.target.value))}
                      className="bg-transparent text-base font-semibold text-slate-900 focus:outline-none text-right"
                    >
                      {HOUR_OPTIONS.map((h) => (
                        <option key={h} value={h}>
                          {h} hr
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl border border-indigo-200 px-2.5 py-1.5">
                    <span className="text-[11px] font-semibold text-indigo-900">Minutes</span>
                    <select
                      aria-label="Arrival minutes"
                      value={etaMinsRemainder}
                      disabled={etaHours >= 12}
                      onChange={(e) => handleChangeEtaMins(Number(e.target.value))}
                      className="bg-transparent text-base font-semibold text-slate-900 focus:outline-none text-right disabled:opacity-50"
                    >
                      {MINUTE_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          {m} min
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold text-indigo-900">Add extra time</span>
                  <div className="flex items-center gap-1 flex-wrap">
                    {ON_THE_WAY_ADD_MINUTES.map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        disabled={etaMinutes >= CHECKIN_MAX_ETA_MINUTES}
                        onClick={() => handleAddEtaMinutes(delta)}
                        className="px-2 py-1 rounded-lg text-[11px] font-semibold border border-indigo-200 bg-white text-indigo-800 hover:bg-indigo-100/70 hover:border-indigo-400 transition disabled:opacity-40"
                      >
                        +{delta}m
                      </button>
                    ))}
                    {baselineEstimate && etaMinutes !== baselineEstimate.minutes && (
                      <button
                        type="button"
                        onClick={handleResetToEstimate}
                        title={`Reset ETA to ${formatEtaMinutes(baselineEstimate.minutes)}`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border border-indigo-300 bg-indigo-100/80 text-indigo-900 hover:bg-indigo-200/70 transition"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {formatEtaMinutes(baselineEstimate.minutes)}
                      </button>
                    )}
                  </div>
                </div>

                {baselineEstimate && (
                  <p className="text-[11px] text-indigo-900/80 leading-snug flex items-center gap-1">
                    <Footprints className="w-3 h-3 text-indigo-600 shrink-0" />
                    <span>
                      {baselineEstimate.sourceLabel}:{' '}
                      <strong>~{formatEtaMinutes(baselineEstimate.minutes)}</strong>
                      {etaMinutes > baselineEstimate.minutes && (
                        <> (+{formatEtaMinutes(etaMinutes - baselineEstimate.minutes)} extra)</>
                      )}
                    </span>
                  </p>
                )}

                <p className="text-[11px] text-indigo-800/80 leading-snug">
                  Automatically flips to <strong>Here</strong> around{' '}
                  <strong>{formatShortClockTime(previewArrivalMs)}</strong> — even offline.
                </p>
              </div>
            )}

            {/* Stay "Here" For: Quick Chips (15m..4h) + Hour/Minute Picker */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                  <Clock className="w-3.5 h-3.5 text-emerald-600" />
                  Stay &ldquo;Here&rdquo; for
                </span>
                <div className="flex items-center gap-1 flex-wrap">
                  {HERE_DURATION_PRESET_MINUTES.map((mins) => {
                    const active = hereDurationMinutes === mins;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setHereDurationMinutes(mins)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400'
                        }`}
                      >
                        {formatEtaMinutes(mins)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-between gap-2 bg-white rounded-xl border border-slate-200 px-2.5 py-1.5">
                  <span className="text-[11px] font-semibold text-slate-700">Hours</span>
                  <select
                    aria-label="Stay here hours"
                    value={hereHours}
                    onChange={(e) => handleChangeHereHours(Number(e.target.value))}
                    className="bg-transparent text-base font-semibold text-slate-900 focus:outline-none text-right"
                  >
                    {HOUR_OPTIONS.map((h) => (
                      <option key={h} value={h}>
                        {h} hr
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center justify-between gap-2 bg-white rounded-xl border border-slate-200 px-2.5 py-1.5">
                  <span className="text-[11px] font-semibold text-slate-700">Minutes</span>
                  <select
                    aria-label="Stay here minutes"
                    value={hereMinsRemainder}
                    disabled={hereHours >= 12}
                    onChange={(e) => handleChangeHereMins(Number(e.target.value))}
                    className="bg-transparent text-base font-semibold text-slate-900 focus:outline-none text-right disabled:opacity-50"
                  >
                    {MINUTE_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m} min
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <p className="text-[11px] text-slate-500 leading-snug">
                Fades to Last seen around <strong>{formatShortClockTime(previewFadeMs)}</strong> — no
                need to check out.
              </p>
            </div>
          </div>

          {!isTimingOnly && (
            <>
              {/* 1-Tap GPS or Saved Places */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">Quick Pick in {city.name}</label>
                  <button
                    type="button"
                    onClick={handleUseGps}
                    disabled={locating}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-[11px] font-semibold"
                  >
                    {locating ? <Loader2 className="w-3 h-3 animate-spin" /> : <LocateFixed className="w-3 h-3" />}
                    Use My Live GPS
                  </button>
                </div>

                {quickPlaces.length > 0 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {quickPlaces.map((qp) => {
                      const active = placeName === qp.name && lat === qp.lat && lng === qp.lng;
                      return (
                        <button
                          key={qp.key}
                          type="button"
                          onClick={() => applyDestination(qp.name, qp.lat, qp.lng)}
                          className={`px-2.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap border inline-flex items-center gap-1 transition ${
                            active
                              ? 'bg-teal-700 text-white border-teal-700'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-teal-600'
                          }`}
                        >
                          <MapPin className="w-3 h-3 shrink-0" />
                          {qp.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Search Any Place */}
              <PlaceSearchBox
                city={city}
                label="Or Search Any Place / Bar / Hotel"
                placeholder={`Search a spot in ${city.name}…`}
                locationText={placeName}
                lat={lat}
                lng={lng}
                onLocationTextChange={setPlaceName}
                onSelectPlace={(p) => applyDestination(p.name, p.lat, p.lng)}
                onCoordsChange={(nextLat, nextLng) => {
                  setLat(nextLat);
                  setLng(nextLng);
                  const nextEstimate = computeWalkEstimate(nextLat, nextLng);
                  setBaselineEstimate(nextEstimate);
                  if (nextEstimate) {
                    setEtaMinutes(nextEstimate.minutes);
                    setEtaTouched(false);
                  } else if (origin && nextLat !== null && nextLng !== null) {
                    setEtaMinutes(NEARBY_ON_THE_WAY_MINUTES);
                    setEtaTouched(false);
                  }
                }}
              />

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Quick Note (optional)</label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={
                    mode === 'on_the_way'
                      ? 'e.g., Walking over for coffee, meet you there!'
                      : 'e.g., Grabbing drinks at the bar, come join!'
                  }
                  className="w-full px-3 py-2 text-base rounded-xl border border-slate-300"
                />
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-white space-y-2 shrink-0">
          {error && <p className="text-xs text-red-600 leading-relaxed">{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`flex-1 py-2.5 rounded-xl text-white text-sm font-semibold disabled:opacity-60 ${
                mode === 'on_the_way'
                  ? 'bg-indigo-600 hover:bg-indigo-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {saving
                ? 'Saving…'
                : mode === 'on_the_way'
                  ? `On the Way (~${formatEtaMinutes(etaMinutes)})`
                  : 'Check In Here'}
            </button>
          </div>
        </div>
      </form>
    </ModalShell>
  );
}
