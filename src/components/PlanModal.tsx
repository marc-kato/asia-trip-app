import { useState, type FormEvent } from 'react';
import { User, Users, X } from 'lucide-react';
import type { City, ItemCategory, ItemScope, ItemStatus, ItineraryItem, Traveler } from '../data/types';
import type { NewItineraryInput } from '../lib/tripService';

interface PlanModalProps {
  cities: City[];
  defaultCityId: number;
  travelers: Traveler[];
  currentTravelerId: number;
  editingItem: ItineraryItem | null;
  onClose: () => void;
  onSave: (input: NewItineraryInput, editingId: number | null) => Promise<void>;
}

export function PlanModal({
  cities,
  defaultCityId,
  travelers,
  currentTravelerId,
  editingItem,
  onClose,
  onSave
}: PlanModalProps) {
  const defaultCity = cities.find((c) => c.id === (editingItem?.city_id ?? defaultCityId)) ?? cities[0];

  const [cityId, setCityId] = useState<number>(defaultCity.id);
  const [title, setTitle] = useState(editingItem?.title ?? '');
  const [itemDate, setItemDate] = useState(editingItem?.item_date ?? defaultCity.start_date);
  const [timeLabel, setTimeLabel] = useState(editingItem?.time_label ?? '');
  const [category, setCategory] = useState<ItemCategory>(editingItem?.category ?? 'activity');
  const [status, setStatus] = useState<ItemStatus>(editingItem?.status ?? 'tentative');
  const [scope, setScope] = useState<ItemScope>(editingItem?.scope ?? 'all');
  const [selectedTravelers, setSelectedTravelers] = useState<number[]>(
    editingItem?.scope === 'individual' && editingItem.traveler_ids.length > 0
      ? editingItem.traveler_ids
      : [currentTravelerId]
  );
  const [locationName, setLocationName] = useState(editingItem?.location_name ?? '');
  const [latText, setLatText] = useState(editingItem?.lat !== null && editingItem?.lat !== undefined ? String(editingItem.lat) : '');
  const [lngText, setLngText] = useState(editingItem?.lng !== null && editingItem?.lng !== undefined ? String(editingItem.lng) : '');
  const [notes, setNotes] = useState(editingItem?.notes ?? '');
  const [url, setUrl] = useState(editingItem?.url ?? '');
  const [saving, setSaving] = useState(false);

  function toggleTraveler(id: number) {
    setSelectedTravelers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleCityChange(nextCityId: number) {
    setCityId(nextCityId);
    const found = cities.find((c) => c.id === nextCityId);
    if (found && !editingItem) {
      setItemDate(found.start_date);
    }
  }

  function fillCityCenterCoords() {
    const found = cities.find((c) => c.id === cityId);
    if (found) {
      setLatText(String(found.center_lat));
      setLngText(String(found.center_lng));
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);

    const parsedLat = latText.trim() ? Number(latText) : null;
    const parsedLng = lngText.trim() ? Number(lngText) : null;

    const payload: NewItineraryInput = {
      city_id: cityId,
      item_date: itemDate,
      time_label: timeLabel.trim() || null,
      sort_order: editingItem?.sort_order ?? 10,
      title: title.trim(),
      category,
      status,
      scope,
      traveler_ids: scope === 'all' ? [] : selectedTravelers.length > 0 ? selectedTravelers : [currentTravelerId],
      location_name: locationName.trim() || null,
      lat: parsedLat !== null && !Number.isNaN(parsedLat) ? parsedLat : null,
      lng: parsedLng !== null && !Number.isNaN(parsedLng) ? parsedLng : null,
      notes: notes.trim() || null,
      url: url.trim() || null,
      created_by: editingItem?.created_by ?? currentTravelerId
    };

    await onSave(payload, editingItem?.id ?? null);
    setSaving(false);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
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

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Title *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Sunset drinks at Sky Bar"
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">City</label>
              <select
                value={cityId}
                onChange={(e) => handleCityChange(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 bg-white"
              >
                {cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Date</label>
              <input
                type="date"
                required
                value={itemDate}
                onChange={(e) => setItemDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300"
              />
            </div>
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
                onChange={(e) => setCategory(e.target.value as ItemCategory)}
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
                onChange={(e) => setStatus(e.target.value as ItemStatus)}
                className="w-full px-2 py-2 text-xs rounded-xl border border-slate-300 bg-white"
              >
                <option value="confirmed">Confirmed</option>
                <option value="tentative">Tentative</option>
                <option value="idea">Idea</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">Place Name &amp; Optional Map Pin</label>
              <button
                type="button"
                onClick={fillCityCenterCoords}
                className="text-[11px] font-medium text-teal-700 hover:underline"
              >
                Use city center pin
              </button>
            </div>
            <input
              type="text"
              value={locationName}
              onChange={(e) => setLocationName(e.target.value)}
              placeholder="Restaurant, temple, or neighborhood"
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={latText}
                onChange={(e) => setLatText(e.target.value)}
                placeholder="Latitude (optional)"
                className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-slate-200"
              />
              <input
                type="text"
                value={lngText}
                onChange={(e) => setLngText(e.target.value)}
                placeholder="Longitude (optional)"
                className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Dress code, reservations, meeting point..."
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Link (optional)</label>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300"
            />
          </div>

          <div className="flex gap-2 pt-2">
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
      </div>
    </div>
  );
}
