import { useState, type FormEvent } from 'react';
import { Car, Plane, Ship, TrainFront, Trash2, User, Users, X } from 'lucide-react';
import type { City, ItemCategory, ItemScope, ItemStatus, ItineraryItem, TransitMode, Traveler } from '../data/types';
import type { NewItineraryInput } from '../lib/tripService';
import type { PlaceResult } from '../lib/placeSearch';
import { inferTransitMode } from '../lib/transitMode';
import { ModalShell } from './ModalShell';
import { PlaceSearchBox } from './PlaceSearchBox';
import { normalizeUserUrlInput } from '../lib/url';

interface PlanModalProps {
  cities: City[];
  defaultCityId: number | null;
  defaultDate?: string | null;
  travelers: Traveler[];
  currentTravelerId: number;
  editingItem: ItineraryItem | null;
  onClose: () => void;
  onSave: (input: NewItineraryInput, editingId: number | null) => Promise<string | null>;
  onDelete?: (item: ItineraryItem) => Promise<boolean>;
}

export function PlanModal({
  cities,
  defaultCityId,
  defaultDate = null,
  travelers,
  currentTravelerId,
  editingItem,
  onClose,
  onSave,
  onDelete
}: PlanModalProps) {
  const initialCityId: number | null = editingItem ? editingItem.city_id : defaultCityId;
  const initialCity = initialCityId !== null ? (cities.find((c) => c.id === initialCityId) ?? null) : null;

  const [cityId, setCityId] = useState<number | null>(initialCity ? initialCity.id : null);
  const [title, setTitle] = useState(editingItem?.title ?? '');
  const [isUnscheduled, setIsUnscheduled] = useState<boolean>(
    editingItem ? editingItem.item_date === null : false
  );
  const [itemDate, setItemDate] = useState(
    editingItem?.item_date ?? defaultDate ?? initialCity?.start_date ?? cities[0]?.start_date ?? '2027-01-04'
  );
  const [timeLabel, setTimeLabel] = useState(editingItem?.time_label ?? '');
  const [category, setCategory] = useState<ItemCategory>(
    editingItem?.category ?? (initialCityId === null ? 'transit' : 'activity')
  );
  const [categoryTouched, setCategoryTouched] = useState(Boolean(editingItem));
  const [transitMode, setTransitMode] = useState<TransitMode>(
    editingItem?.transit_mode ?? inferTransitMode(editingItem?.title ?? '', editingItem?.notes)
  );
  const [transitModeTouched, setTransitModeTouched] = useState(Boolean(editingItem?.transit_mode));
  const [status, setStatus] = useState<ItemStatus>(editingItem?.status ?? 'tentative');
  const [statusTouched, setStatusTouched] = useState(Boolean(editingItem));
  const [scope, setScope] = useState<ItemScope>(editingItem?.scope ?? 'all');
  const [selectedTravelers, setSelectedTravelers] = useState<number[]>(
    editingItem?.scope === 'individual' && editingItem.traveler_ids.length > 0
      ? editingItem.traveler_ids
      : [currentTravelerId]
  );
  const [locationName, setLocationName] = useState(editingItem?.location_name ?? '');
  const [lat, setLat] = useState<number | null>(editingItem?.lat ?? null);
  const [lng, setLng] = useState<number | null>(editingItem?.lng ?? null);
  const [notes, setNotes] = useState(editingItem?.notes ?? '');
  const [url, setUrl] = useState(editingItem?.url ?? '');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const selectedCity = cityId !== null ? (cities.find((c) => c.id === cityId) ?? null) : null;

  function toggleTraveler(id: number) {
    setSelectedTravelers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleCityChange(nextValue: string) {
    const nextCityId = nextValue === '' ? null : Number(nextValue);
    setCityId(nextCityId);
    if (nextCityId !== null && !editingItem && !defaultDate) {
      const found = cities.find((c) => c.id === nextCityId);
      if (found) {
        setItemDate(found.start_date);
      }
    }
  }

  function handleSelectPlace(place: PlaceResult) {
    setLocationName(place.fullLabel);
    setLat(place.lat);
    setLng(place.lng);
    if (!title.trim()) {
      setTitle(place.name);
    }
    if (!categoryTouched && place.suggestedCategory) {
      setCategory(place.suggestedCategory);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setFormError(null);

    const nextDate = isUnscheduled ? null : itemDate;
    const nextTimeLabel = timeLabel.trim() || null;
    const timingChanged =
      !editingItem ||
      editingItem.item_date !== nextDate ||
      (editingItem.time_label ?? '').trim() !== (nextTimeLabel ?? '');

    const urlCheck = normalizeUserUrlInput(url);
    if (urlCheck.error) {
      setFormError(urlCheck.error);
      setSaving(false);
      return;
    }

    const payload: NewItineraryInput = {
      city_id: cityId,
      item_date: nextDate,
      time_label: nextTimeLabel,
      // 0 = auto-sort chronologically by time_label; keep custom order if time/date didn't change
      sort_order: timingChanged ? 0 : editingItem.sort_order,
      title: title.trim(),
      category,
      transit_mode: category === 'transit' ? transitMode : null,
      status,
      scope,
      traveler_ids: scope === 'all' ? [] : selectedTravelers.length > 0 ? selectedTravelers : [currentTravelerId],
      location_name: locationName.trim() || null,
      lat,
      lng,
      notes: notes.trim() || null,
      url: urlCheck.value,
      created_by: editingItem?.created_by ?? currentTravelerId
    };

    try {
      const err = await onSave(payload, editingItem?.id ?? null);
      if (err) {
        setFormError(err);
        return;
      }
      onClose();
    } catch {
      setFormError('Could not save plan. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!editingItem || !onDelete) return;
    const deleted = await onDelete(editingItem);
    if (deleted) {
      onClose();
    }
  }

  return (
    <ModalShell onClose={onClose} ariaLabel={editingItem ? 'Edit Plan' : 'Add Plan'}>
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            {editingItem ? 'Edit Plan' : 'Add Itinerary Plan'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          {/* City & Date first so place search biases to the right city */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">City</label>
              <select
                value={cityId === null ? '' : String(cityId)}
                onChange={(e) => handleCityChange(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 bg-white"
              >
                <option value="">Travel / Transit (No City)</option>
                {cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-1">
                <label className="text-xs font-semibold text-slate-700">Date</label>
                <label className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isUnscheduled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setIsUnscheduled(next);
                      if (next && !statusTouched) {
                        setStatus('idea');
                      }
                    }}
                    className="accent-teal-700 rounded"
                  />
                  Anytime
                </label>
              </div>
              <input
                type="date"
                required={!isUnscheduled}
                disabled={isUnscheduled}
                value={isUnscheduled ? '' : itemDate}
                onChange={(e) => setItemDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
          </div>

          {/* Place & Address Search (Auto-populates Title, Address, Category & Map Pin) */}
          <PlaceSearchBox
            city={selectedCity}
            label={
              selectedCity
                ? `Find Place or Address in ${selectedCity.name}`
                : 'Find Place or Address (Optional)'
            }
            placeholder={
              selectedCity
                ? 'Search e.g. "Bar Leone" or paste address / Maps link…'
                : 'Search e.g. "SFO Terminal", "Thrifty SMF" or paste Maps link…'
            }
            locationText={locationName}
            lat={lat}
            lng={lng}
            onLocationTextChange={setLocationName}
            onSelectPlace={handleSelectPlace}
            onCoordsChange={(nextLat, nextLng) => {
              setLat(nextLat);
              setLng(nextLng);
            }}
          />

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Plan Title *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => {
                const nextTitle = e.target.value;
                setTitle(nextTitle);
                if (!transitModeTouched) {
                  setTransitMode(inferTransitMode(nextTitle, notes));
                }
              }}
              placeholder="Auto-filled from place search, or type a title"
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {/* Scope Picker: All Travelers vs Individual */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Who is this plan for?</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
                  scope === 'all'
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <Users className="w-4 h-4" />
                All Travelers
              </button>
              <button
                type="button"
                onClick={() => setScope('individual')}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
                  scope === 'individual'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <User className="w-4 h-4" />
                Just Me / Select
              </button>
            </div>
            {scope === 'individual' && (
              <div className="pt-1.5 flex flex-wrap gap-1.5">
                {travelers.map((t) => {
                  const active = selectedTravelers.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggleTraveler(t.id)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                        active
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      {t.display_name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Time</label>
              <input
                type="text"
                value={timeLabel}
                onChange={(e) => setTimeLabel(e.target.value)}
                placeholder="6:30 PM"
                className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-300"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Category</label>
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value as ItemCategory);
                  setCategoryTouched(true);
                }}
                className="w-full px-2 py-2 text-xs rounded-xl border border-slate-300 bg-white"
              >
                <option value="activity">Activity</option>
                <option value="food">Food</option>
                <option value="bars">Bars</option>
                <option value="sight">Sight</option>
                <option value="transit">Transit</option>
                <option value="special">Special</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Status</label>
              <select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as ItemStatus);
                  setStatusTouched(true);
                }}
                className="w-full px-2 py-2 text-xs rounded-xl border border-slate-300 bg-white"
              >
                <option value="confirmed">Confirmed</option>
                <option value="tentative">Tentative</option>
                <option value="idea">Idea</option>
              </select>
            </div>
          </div>

          {category === 'transit' && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">Transport Icon (Calendar &amp; Badge)</label>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    ['plane', 'Plane', Plane],
                    ['car', 'Car', Car],
                    ['train', 'Train', TrainFront],
                    ['boat', 'Boat', Ship]
                  ] as const
                ).map(([val, label, Icon]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => {
                      setTransitMode(val);
                      setTransitModeTouched(true);
                    }}
                    className={`flex items-center justify-center gap-1 py-2 px-2 rounded-xl border text-xs font-semibold transition ${
                      transitMode === val
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-teal-600'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Dress code, reservations, meeting point..."
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Link (optional)</label>
            <input
              type="text"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
            />
          </div>

          {formError && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
              {formError}
            </p>
          )}

          <div className="flex gap-2 pt-2">
            {editingItem && onDelete && (
              <button
                type="button"
                onClick={handleDelete}
                aria-label="Delete plan"
                title="Delete plan"
                className="px-3 py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 text-sm font-semibold inline-flex items-center justify-center"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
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
              className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving…' : editingItem ? 'Save Changes' : 'Add Plan'}
            </button>
          </div>
        </form>
    </ModalShell>
  );
}
