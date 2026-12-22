import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, MapPin, Search, Trash2, User, Users, X } from 'lucide-react';
import type { City, ItemScope, Traveler } from '../data/types';
import type { NewCityInput } from '../lib/tripService';
import { ModalShell } from './ModalShell';

interface AddCityModalProps {
  existingCities: City[];
  travelers: Traveler[];
  currentTravelerId: number;
  editingCity?: City | null;
  canDelete?: boolean;
  cityStayCount?: number;
  cityPlanCount?: number;
  onClose: () => void;
  onSave: (input: NewCityInput, editingCityId: number | null) => Promise<string | null>;
  onDelete?: (city: City) => Promise<string | null>;
}

interface CityLookupHit {
  id: string;
  name: string;
  country: string;
  display: string;
  lat: number;
  lng: number;
}

function slugify(name: string): string {
  const ascii = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return ascii || `city-${Date.now().toString(36)}`;
}

export function AddCityModal({
  existingCities,
  travelers,
  currentTravelerId,
  editingCity = null,
  canDelete = false,
  cityStayCount = 0,
  cityPlanCount = 0,
  onClose,
  onSave,
  onDelete
}: AddCityModalProps) {
  const isEditing = Boolean(editingCity);

  const [searchText, setSearchText] = useState('');
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<CityLookupHit[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [name, setName] = useState(editingCity?.name ?? '');
  const [country, setCountry] = useState(editingCity?.country ?? '');
  const [startDate, setStartDate] = useState(editingCity?.start_date ?? '2027-01-01');
  const [endDate, setEndDate] = useState(editingCity?.end_date ?? '2027-01-05');
  const [lat, setLat] = useState<number | null>(editingCity?.center_lat ?? null);
  const [lng, setLng] = useState<number | null>(editingCity?.center_lng ?? null);
  const [scope, setScope] = useState<ItemScope>(editingCity ? (editingCity.scope ?? 'all') : 'individual');
  const [selectedTravelers, setSelectedTravelers] = useState<number[]>(
    editingCity?.scope === 'individual' && (editingCity.traveler_ids?.length ?? 0) > 0
      ? editingCity.traveler_ids!
      : [currentTravelerId]
  );
  const [transitTips, setTransitTips] = useState(editingCity?.transit_tips ?? '');
  const [exchangeTips, setExchangeTips] = useState(editingCity?.exchange_tips ?? '');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => searchAbortRef.current?.abort();
  }, []);

  function toggleTraveler(id: number) {
    setSelectedTravelers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleFindCity() {
    const q = searchText.trim();
    if (q.length < 2) return;
    if (!navigator.onLine) {
      setSearchError('Connect to Wi-Fi to search cities.');
      return;
    }

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setSearching(true);
    setSearchError(null);
    setHits([]);

    try {
      const url = new URL('https://photon.komoot.io/api/');
      url.searchParams.set('q', q);
      url.searchParams.set('limit', '6');
      const res = await fetch(url.toString(), { signal: controller.signal });
      if (!res.ok) {
        setSearchError('City search service is busy right now. Please try again.');
        return;
      }
      const json = (await res.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            osm_id?: number;
            name?: string;
            city?: string;
            state?: string;
            country?: string;
          };
        }>;
      };
      const mapped: CityLookupHit[] = (json.features ?? [])
        .filter((f) => f.geometry?.coordinates && f.properties)
        .map((f, idx) => {
          const [cLng, cLat] = f.geometry!.coordinates!;
          const p = f.properties!;
          const cityName = p.name || p.city || q;
          const ctry = p.country || p.state || '';
          return {
            id: `${p.osm_id ?? idx}-${cLat.toFixed(3)}`,
            name: cityName,
            country: ctry,
            display: [cityName, p.state && p.state !== cityName ? p.state : null, ctry]
              .filter(Boolean)
              .join(', '),
            lat: cLat,
            lng: cLng
          };
        });
      setHits(mapped);
      if (mapped.length === 0) {
        setSearchError('No matching city found. Try adding the country (e.g., "Chiang Mai, Thailand").');
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setSearchError('City search unavailable right now.');
      }
    } finally {
      if (searchAbortRef.current === controller) {
        setSearching(false);
      }
    }
  }

  function pickHit(hit: CityLookupHit) {
    setName(hit.name);
    setCountry(hit.country || 'Asia');
    setLat(hit.lat);
    setLng(hit.lng);
    setSearchText(hit.display);
    setHits([]);
    setFormError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Please search for or enter a city name.');
      return;
    }

    const nextSlug = editingCity ? editingCity.slug : slugify(trimmedName);
    const duplicate = existingCities.find(
      (c) =>
        c.id !== editingCity?.id &&
        (c.slug === nextSlug || c.name.toLowerCase() === trimmedName.toLowerCase())
    );
    if (duplicate) {
      setFormError(
        `${duplicate.name} is already in the trip! You can add individual plans on any earlier/later dates right inside ${duplicate.name}.`
      );
      return;
    }

    if (lat === null || lng === null) {
      setFormError('Tap "Find" above and select a city so the Map knows where to center.');
      return;
    }

    if (endDate < startDate) {
      setFormError('End date must be on or after start date.');
      return;
    }

    setSaving(true);
    try {
      const err = await onSave(
        {
          slug: nextSlug,
          name: trimmedName,
          country: country.trim() || 'Asia',
          sort_order: editingCity ? editingCity.sort_order : existingCities.length + 1,
          start_date: startDate,
          end_date: endDate,
          center_lat: lat,
          center_lng: lng,
          scope,
          traveler_ids:
            scope === 'all' ? [] : selectedTravelers.length > 0 ? selectedTravelers : [currentTravelerId],
          transit_tips: transitTips.trim() || null,
          exchange_tips: exchangeTips.trim() || null
        },
        editingCity?.id ?? null
      );
      if (err) {
        setFormError(err);
      } else {
        onClose();
      }
    } catch {
      setFormError('Could not save city. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!editingCity || !onDelete) return;
    setFormError(null);
    setDeleting(true);
    try {
      const err = await onDelete(editingCity);
      if (err) {
        setFormError(err);
        setConfirmDelete(false);
      } else {
        onClose();
      }
    } catch {
      setFormError('Could not remove city. Please try again.');
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  const canRemoveThisCity = isEditing && canDelete && Boolean(onDelete) && existingCities.length > 1;

  return (
    <ModalShell
      onClose={onClose}
      ariaLabel={isEditing ? `Edit ${editingCity?.name}` : 'Add City or Side Trip'}
    >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            {isEditing ? `Edit ${editingCity?.name}` : 'Add City / Side Trip'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close city modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          {/* City Search */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">
              {isEditing ? 'Re-center Map Location (Optional)' : 'Find City (Auto-sets Map Center)'}
            </label>
            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleFindCity();
                    }
                  }}
                  placeholder="e.g., Chiang Mai, Phuket, Manila…"
                  className="w-full pl-9 pr-3 py-2 text-base rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <button
                type="button"
                disabled={searching || searchText.trim().length < 2}
                onClick={handleFindCity}
                className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold shrink-0 disabled:opacity-50 inline-flex items-center gap-1"
              >
                {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Find'}
              </button>
            </div>

            {hits.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white shadow-md divide-y divide-slate-100 max-h-44 overflow-y-auto">
                {hits.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => pickHit(h)}
                    className="w-full text-left px-3 py-2.5 hover:bg-teal-50/70 flex items-start gap-2"
                  >
                    <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">{h.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">{h.display}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {searchError && <p className="text-[11px] text-red-600">{searchError}</p>}

            {lat !== null && lng !== null && (
              <div className="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 inline-flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                Map center locked ({lat.toFixed(3)}, {lng.toFixed(3)})
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">City Name *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Chiang Mai"
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Country</label>
              <input
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Thailand"
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Start Date *</label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">End Date *</label>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
              />
            </div>
          </div>

          {/* Group City vs Side Trip */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Who is visiting this city?</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScope('individual')}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
                  scope === 'individual'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <User className="w-4 h-4" />
                Side Trip (Select)
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
                  scope === 'all'
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <Users className="w-4 h-4" />
                All Travelers
              </button>
            </div>
            {scope === 'individual' && (
              <div className="pt-1 flex flex-wrap gap-1.5">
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

          {/* Optional Local Tips (shown in Edit mode or for anyone who wants to add tips) */}
          {isEditing && (
            <div className="space-y-3 pt-1 border-t border-slate-100">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Transit Tips (optional)</label>
                <textarea
                  rows={2}
                  value={transitTips}
                  onChange={(e) => setTransitTips(e.target.value)}
                  placeholder="MTR, taxis, ferries, ride apps..."
                  className="w-full px-3 py-2 text-base sm:text-xs rounded-xl border border-slate-300 resize-y"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Currency / Exchange Tips (optional)</label>
                <textarea
                  rows={2}
                  value={exchangeTips}
                  onChange={(e) => setExchangeTips(e.target.value)}
                  placeholder="Octopus card, best exchange booths, cash tips..."
                  className="w-full px-3 py-2 text-base sm:text-xs rounded-xl border border-slate-300 resize-y"
                />
              </div>
            </div>
          )}

          {formError && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
              {formError}
            </p>
          )}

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
              disabled={saving || deleting}
              className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving…' : isEditing ? 'Save Changes' : 'Add City'}
            </button>
          </div>

          {/* Remove City Danger Zone */}
          {isEditing && canDelete && onDelete && (
            <div className="pt-3 border-t border-slate-100">
              {!canRemoveThisCity ? (
                <p className="text-[11px] text-slate-400 text-center">
                  At least one city must remain in the trip.
                </p>
              ) : !confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="w-full py-2 rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-50 text-red-600 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove {editingCity?.name}
                </button>
              ) : (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2.5">
                  <p className="text-xs text-red-800 leading-relaxed">
                    <strong>Remove {editingCity?.name}?</strong>
                    {cityPlanCount > 0 || cityStayCount > 0 ? (
                      <>
                        {' '}
                        This will also delete{' '}
                        <strong>
                          {[
                            cityPlanCount > 0 ? `${cityPlanCount} plan${cityPlanCount === 1 ? '' : 's'}` : null,
                            cityStayCount > 0 ? `${cityStayCount} stay${cityStayCount === 1 ? '' : 's'}` : null
                          ]
                            .filter(Boolean)
                            .join(' and ')}
                        </strong>{' '}
                        in {editingCity?.name}. This cannot be undone.
                      </>
                    ) : (
                      ' This cannot be undone.'
                    )}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                      className="flex-1 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600"
                    >
                      Keep City
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={handleConfirmDelete}
                      className="flex-1 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-60"
                    >
                      {deleting ? 'Removing…' : 'Yes, Remove'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </form>
    </ModalShell>
  );
}
