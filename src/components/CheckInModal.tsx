import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, LocateFixed, LogOut, MapPin, Trash2, X } from 'lucide-react';
import type { CheckIn, CheckInStatus, City } from '../data/types';
import type { UpsertCheckInInput } from '../lib/tripService';
import { ModalShell } from './ModalShell';
import { PlaceSearchBox } from './PlaceSearchBox';

interface QuickPlace {
  key: string;
  name: string;
  lat: number;
  lng: number;
}

interface CheckInModalProps {
  city: City;
  currentTravelerId: number;
  myCheckIn: CheckIn | null;
  quickPlaces: QuickPlace[];
  onClose: () => void;
  onSave: (input: UpsertCheckInInput) => Promise<string | null>;
  onMarkLeft: () => Promise<string | null>;
  onClear: () => Promise<string | null>;
}

export function CheckInModal({
  city,
  currentTravelerId,
  myCheckIn,
  quickPlaces,
  onClose,
  onSave,
  onMarkLeft,
  onClear
}: CheckInModalProps) {
  const [placeName, setPlaceName] = useState(myCheckIn?.place_name ?? '');
  const [lat, setLat] = useState<number | null>(myCheckIn?.lat ?? null);
  const [lng, setLng] = useState<number | null>(myCheckIn?.lng ?? null);
  const [status, setStatus] = useState<CheckInStatus>(myCheckIn?.status ?? 'here');
  const [note, setNote] = useState(myCheckIn?.note ?? '');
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

  async function handleQuickMarkLeft() {
    setSaving(true);
    setError(null);
    try {
      const err = await onMarkLeft();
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
        status,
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
          {/* Active Check-In Quick Actions */}
          {myCheckIn && (
            <div
              className={`rounded-2xl border p-3.5 space-y-2.5 ${
                myCheckIn.status === 'here'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                <span>
                  {myCheckIn.status === 'here' ? '🟢 Currently Here:' : '🟠 Marked Left:'}{' '}
                  <strong>{myCheckIn.place_name}</strong>
                </span>
              </div>
              <div className="flex gap-2">
                {myCheckIn.status === 'here' && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleQuickMarkLeft}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition disabled:opacity-60"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Mark as Left
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleQuickClear}
                  className="inline-flex items-center justify-center gap-1 py-2 px-3 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:text-red-600 transition disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear Pin
                </button>
              </div>
            </div>
          )}

          {/* Status Picker: Here Now (Green) vs Just Left (Amber) */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Your Status</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setStatus('here')}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
                  status === 'here'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                Here Now (Green)
              </button>
              <button
                type="button"
                onClick={() => setStatus('left')}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
                  status === 'left'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <LogOut className="w-4 h-4" />
                Just Left (Amber)
              </button>
            </div>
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
                status === 'here'
                  ? 'e.g., Grabbing drinks at the bar, come join!'
                  : 'e.g., Heading back to Motto Soho'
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
                status === 'here'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-amber-600 hover:bg-amber-700'
              }`}
            >
              {saving ? 'Saving…' : status === 'here' ? 'Check In (Here)' : 'Update as Left'}
            </button>
          </div>
        </form>
    </ModalShell>
  );
}
