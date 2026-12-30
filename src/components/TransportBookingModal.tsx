import { useState, type FormEvent } from 'react';
import { Trash2, X } from 'lucide-react';
import type { City, TransportBooking, TransportKind, Traveler } from '../data/types';
import type { PlaceResult } from '../lib/placeSearch';
import { TRANSPORT_KIND_META, TRANSPORT_KINDS } from '../lib/transportBookings';
import type { NewTransportBookingInput } from '../lib/tripService';
import { normalizeUserUrlInput } from '../lib/url';
import { ModalShell } from './ModalShell';
import { PlaceSearchBox } from './PlaceSearchBox';
import { TransportKindIcon } from './TransportBookingCard';

interface TransportBookingModalProps {
  activeCity: City;
  allCities: City[];
  travelers: Traveler[];
  editingBooking: TransportBooking | null;
  initialKind?: TransportKind;
  initialCityId?: number | null;
  canEdit: boolean;
  onClose: () => void;
  onSave: (input: NewTransportBookingInput, editingId: number | null) => Promise<string | null>;
  onDelete: (booking: TransportBooking) => Promise<boolean>;
}

function formatShortDateOption(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

export function TransportBookingModal({
  activeCity,
  allCities,
  travelers,
  editingBooking,
  initialKind = 'bus',
  initialCityId,
  canEdit,
  onClose,
  onSave,
  onDelete
}: TransportBookingModalProps) {
  const defaultCityId =
    editingBooking !== null
      ? editingBooking.city_id
      : initialCityId !== undefined
        ? initialCityId
        : activeCity.id;
  const initialCityObj =
    (defaultCityId !== null ? allCities.find((c) => c.id === defaultCityId) : undefined) ?? activeCity;

  const [kind, setKind] = useState<TransportKind>(editingBooking?.kind ?? initialKind);
  const [cityId, setCityId] = useState<number | null>(defaultCityId);
  const [title, setTitle] = useState(editingBooking?.title ?? '');
  const [provider, setProvider] = useState(editingBooking?.provider ?? '');
  const [referenceNo, setReferenceNo] = useState(editingBooking?.reference_no ?? '');
  const [startDate, setStartDate] = useState(editingBooking?.start_date ?? initialCityObj.start_date);
  const [endDate, setEndDate] = useState(editingBooking?.end_date ?? '');
  const [startTime, setStartTime] = useState(editingBooking?.start_time_label ?? '');
  const [endTime, setEndTime] = useState(editingBooking?.end_time_label ?? '');
  const [originLabel, setOriginLabel] = useState(editingBooking?.origin_label ?? '');
  const [destinationLabel, setDestinationLabel] = useState(editingBooking?.destination_label ?? '');
  const [originLat, setOriginLat] = useState<number | null>(editingBooking?.origin_lat ?? null);
  const [originLng, setOriginLng] = useState<number | null>(editingBooking?.origin_lng ?? null);
  const [seatOrVehicle, setSeatOrVehicle] = useState(editingBooking?.seat_or_vehicle ?? '');
  const [travelerIds, setTravelerIds] = useState<number[]>(editingBooking?.traveler_ids ?? []);
  const [url, setUrl] = useState(editingBooking?.url ?? '');
  const [notes, setNotes] = useState(editingBooking?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const meta = TRANSPORT_KIND_META[kind];
  const modalCity =
    (cityId !== null ? allCities.find((c) => c.id === cityId) : undefined) ?? activeCity;

  function handleChangeCity(nextVal: string) {
    if (!nextVal) {
      setCityId(null);
      return;
    }
    const nextId = Number(nextVal);
    setCityId(nextId);
    if (!editingBooking) {
      const nextCity = allCities.find((c) => c.id === nextId);
      if (nextCity) {
        setStartDate(nextCity.start_date);
        if (kind === 'car_rental') {
          setEndDate(nextCity.end_date);
        }
      }
    }
  }

  function handleSelectPlace(place: PlaceResult) {
    setOriginLabel(place.name ? `${place.name}${place.address && !place.address.startsWith(place.name) ? ` — ${place.address}` : ''}` : place.address);
    setOriginLat(place.lat);
    setOriginLng(place.lng);
  }

  function toggleTraveler(id: number) {
    setTravelerIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError(`${meta.titleLabel.replace(' *', '')} is required.`);
      return;
    }
    if (!startDate) {
      setError(`${meta.startDateLabel.replace(' *', '')} is required.`);
      return;
    }
    if (endDate && endDate < startDate) {
      setError('End / drop-off date must be on or after the start date.');
      return;
    }

    const normalizedUrl = normalizeUserUrlInput(url);
    if (normalizedUrl.error) {
      setError(normalizedUrl.error);
      return;
    }

    const hasBothCoords = originLat !== null && originLng !== null;

    setSaving(true);
    try {
      const err = await onSave(
        {
          kind,
          city_id: cityId,
          title: title.trim(),
          provider: provider.trim() || null,
          reference_no: referenceNo.trim() || null,
          start_date: startDate,
          end_date: endDate.trim() || null,
          start_time_label: startTime.trim() || null,
          end_time_label: endTime.trim() || null,
          origin_label: originLabel.trim() || null,
          destination_label: destinationLabel.trim() || null,
          origin_lat: hasBothCoords ? originLat : null,
          origin_lng: hasBothCoords ? originLng : null,
          seat_or_vehicle: seatOrVehicle.trim() || null,
          traveler_ids: travelerIds,
          url: normalizedUrl.value,
          notes: notes.trim() || null,
          sort_order: editingBooking?.sort_order ?? 0
        },
        editingBooking?.id ?? null
      );
      if (err) {
        setError(err);
        return;
      }
      onClose();
    } catch {
      setError('Could not save transport booking. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteClick() {
    if (!editingBooking) return;
    setSaving(true);
    try {
      const deleted = await onDelete(editingBooking);
      if (deleted) {
        onClose();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell
      onClose={onClose}
      ariaLabel={editingBooking ? `Edit ${meta.label}` : `Add ${meta.label}`}
      maxHeightClass="max-h-[88%]"
    >
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <h3 className="text-base font-bold text-slate-900">
          {editingBooking ? `Edit ${meta.label}` : `Add ${meta.label}`}
        </h3>
        <button
          type="button"
          aria-label="Close transport modal"
          onClick={onClose}
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-3.5">
        {/* Kind Selector */}
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">Transport Type</label>
          <div className="grid grid-cols-4 gap-1.5">
            {TRANSPORT_KINDS.map((k) => {
              const itemMeta = TRANSPORT_KIND_META[k];
              const active = kind === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border text-[11px] font-semibold transition ${
                    active
                      ? 'bg-teal-700 text-white border-teal-700 shadow-2xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <TransportKindIcon kind={k} className="w-4 h-4 shrink-0" />
                  <span className="truncate max-w-full">{itemMeta.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Title */}
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">{meta.titleLabel}</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={meta.titlePlaceholder}
            className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
          />
        </div>

        {/* Provider + Reference */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">{meta.providerLabel}</label>
            <input
              type="text"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder={meta.providerPlaceholder}
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">{meta.referenceLabel}</label>
            <input
              type="text"
              value={referenceNo}
              onChange={(e) => setReferenceNo(e.target.value)}
              placeholder={meta.referencePlaceholder}
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 font-mono"
            />
          </div>
        </div>

        {/* City Scope */}
        {allCities.length > 0 && (
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">City</label>
            <select
              value={cityId ?? ''}
              onChange={(e) => handleChangeCity(e.target.value)}
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-white"
            >
              <option value="">Trip-wide (All Trip / Between Cities)</option>
              {allCities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({formatShortDateOption(c.start_date)} – {formatShortDateOption(c.end_date)})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Dates */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">{meta.startDateLabel}</label>
            <input
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">{meta.endDateLabel}</label>
            <input
              type="date"
              value={endDate}
              min={startDate || undefined}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
            />
          </div>
        </div>

        {/* Times */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">{meta.startTimeLabel}</label>
            <input
              type="text"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              placeholder={meta.startTimePlaceholder}
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">{meta.endTimeLabel}</label>
            <input
              type="text"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              placeholder={meta.endTimePlaceholder}
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
            />
          </div>
        </div>

        {/* Origin / Pickup Location Search */}
        <PlaceSearchBox
          city={modalCity}
          label={meta.originSearchLabel}
          placeholder={meta.originPlaceholder}
          locationText={originLabel}
          lat={originLat}
          lng={originLng}
          onLocationTextChange={setOriginLabel}
          onSelectPlace={handleSelectPlace}
          onCoordsChange={(nextLat, nextLng) => {
            setOriginLat(nextLat);
            setOriginLng(nextLng);
          }}
        />

        {/* Destination / Drop-off */}
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">{meta.destinationLabel}</label>
          <input
            type="text"
            value={destinationLabel}
            onChange={(e) => setDestinationLabel(e.target.value)}
            placeholder={meta.destinationPlaceholder}
            className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
          />
        </div>

        {/* Seat / Vehicle / Class */}
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">{meta.seatOrVehicleLabel}</label>
          <input
            type="text"
            value={seatOrVehicle}
            onChange={(e) => setSeatOrVehicle(e.target.value)}
            placeholder={meta.seatOrVehiclePlaceholder}
            className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
          />
        </div>

        {/* Travelers */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-700">{meta.travelersLabel}</label>
            <span className="text-[11px] text-slate-400">
              {travelerIds.length === 0 ? 'Everyone (whole group)' : `${travelerIds.length} selected`}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {travelers.map((t) => {
              const active = travelerIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => toggleTraveler(t.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                    active
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: active ? 'currentColor' : t.color }}
                  />
                  {t.display_name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Booking URL */}
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">Booking / Schedule Link (optional)</label>
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
          />
        </div>

        {/* Notes */}
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">Notes</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={
              kind === 'car_rental'
                ? 'Insurance, IDP reminder, fuel policy, child seats…'
                : 'Boarding gate, baggage limit, ticket pickup details…'
            }
            className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
          />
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
            disabled={saving}
            className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60 transition"
          >
            {saving ? 'Saving…' : `Save ${meta.shortLabel}`}
          </button>
        </div>

        {editingBooking && canEdit && (
          <div className="pt-3 border-t border-slate-100">
            <button
              type="button"
              disabled={saving}
              onClick={handleDeleteClick}
              className="w-full py-2 rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-50 text-red-600 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete {meta.shortLabel}
            </button>
          </div>
        )}
      </form>
    </ModalShell>
  );
}
