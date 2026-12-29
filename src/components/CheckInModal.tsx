import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  Footprints,
  Loader2,
  LocateFixed,
  MapPin,
  Trash2,
  X
} from 'lucide-react';
import type { CheckIn, City } from '../data/types';
import {
  buildArrivingAtIso,
  clampEtaMinutes,
  DEFAULT_ON_THE_WAY_MINUTES,
  formatCheckInPinSubtitle,
  getCheckInState,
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

type CheckInMode = 'here' | 'on_the_way';

interface CheckInModalProps {
  city: City;
  currentTravelerId: number;
  myCheckIn: CheckIn | null;
  quickPlaces: QuickPlace[];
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
  nowMs,
  onClose,
  onSave,
  onClear
}: CheckInModalProps) {
  const resolvedNowMs = nowMs ?? Date.now();
  const myState = myCheckIn ? getCheckInState(myCheckIn, resolvedNowMs) : null;
  const visibleCheckIn = myCheckIn && myState?.isVisible ? myCheckIn : null;

  const [placeName, setPlaceName] = useState(visibleCheckIn?.place_name ?? '');
  const [lat, setLat] = useState<number | null>(visibleCheckIn?.lat ?? null);
  const [lng, setLng] = useState<number | null>(visibleCheckIn?.lng ?? null);
  const [mode, setMode] = useState<CheckInMode>(
    myState?.phase === 'on_the_way' ? 'on_the_way' : 'here'
  );
  const [etaMinutes, setEtaMinutes] = useState<number>(
    myState?.phase === 'on_the_way' && myState.etaMinutes
      ? clampEtaMinutes(myState.etaMinutes)
      : DEFAULT_ON_THE_WAY_MINUTES
  );
  const [note, setNote] = useState(visibleCheckIn?.note ?? '');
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
        setLat(pos.coords.latitude);
        setLng(pos.coords.longitude);
        setPlaceName((prev) => (prev.trim() ? prev : `Near ${city.name}`));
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
    try {
      const err = await onSave({
        traveler_id: currentTravelerId,
        city_id: visibleCheckIn.city_id ?? city.id,
        place_name: visibleCheckIn.place_name,
        lat: visibleCheckIn.lat,
        lng: visibleCheckIn.lng,
        status: 'here',
        arriving_at: null,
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

    setSaving(true);
    try {
      const err = await onSave({
        traveler_id: currentTravelerId,
        city_id: city.id,
        place_name: placeName.trim(),
        lat: finalLat,
        lng: finalLng,
        status: 'here',
        arriving_at: mode === 'on_the_way' ? buildArrivingAtIso(etaMinutes) : null,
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

  const etaOptions: number[] = ON_THE_WAY_PRESET_MINUTES.includes(
    etaMinutes as (typeof ON_THE_WAY_PRESET_MINUTES)[number]
  )
    ? [...ON_THE_WAY_PRESET_MINUTES]
    : [...ON_THE_WAY_PRESET_MINUTES, etaMinutes].sort((a, b) => a - b);

  return (
    <ModalShell onClose={onClose} ariaLabel="Traveler Check-In">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <h2 className="text-base font-bold text-slate-900">Traveler Check-In</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close check-in modal"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
        {/* Current Active / Last Seen Check-In Banner */}
        {visibleCheckIn && myState && (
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
        <div className="space-y-2">
          <label className="text-xs font-semibold text-slate-700">Where are you?</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('here')}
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
              onClick={() => setMode('on_the_way')}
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

          {mode === 'on_the_way' ? (
            <div className="rounded-xl bg-indigo-50/70 border border-indigo-100 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-900">
                  <Clock className="w-3.5 h-3.5 text-indigo-600" />
                  Arriving in about
                </span>
                <div className="flex items-center gap-1 flex-wrap justify-end">
                  {etaOptions.map((mins) => {
                    const active = etaMinutes === mins;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setEtaMinutes(mins)}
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
              <p className="text-[11px] text-indigo-800/80 leading-snug">
                Automatically flips to <strong>Here</strong> when you arrive — even offline — and fades after 2 hrs.
              </p>
            </div>
          ) : (
            <p className="text-[11px] text-slate-500 leading-snug">
              Stays active for 2 hrs, then fades to Last seen automatically — no need to check out.
            </p>
          )}
        </div>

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
                    onClick={() => {
                      setPlaceName(qp.name);
                      setLat(qp.lat);
                      setLng(qp.lng);
                    }}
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
          onSelectPlace={(p) => {
            setPlaceName(p.name);
            setLat(p.lat);
            setLng(p.lng);
          }}
          onCoordsChange={(nextLat, nextLng) => {
            setLat(nextLat);
            setLng(nextLng);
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

        {error && <p className="text-xs text-red-600 leading-relaxed">{error}</p>}

        <div className="flex gap-2 pt-1">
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
                ? `On the Way (~${etaMinutes}m)`
                : 'Check In Here'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
