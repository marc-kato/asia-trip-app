import { useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Car, Clock, MapPin, Plane, Plus, Ship, Sparkles, TrainFront, Trash2, User, Users, X } from 'lucide-react';
import type { City, ItemCategory, ItemScope, ItemStatus, ItineraryItem, ItineraryLocation, TransitMode, Traveler } from '../data/types';
import type { NewItineraryInput } from '../lib/tripService';
import type { PlaceResult } from '../lib/placeSearch';
import { getPlanCityWarnings, type PlanModalInitialDraft } from '../lib/assistantCardUtils';
import { buildLocationFields, getItemLocations } from '../lib/itineraryLocations';
import { inferTransitMode } from '../lib/transitMode';
import { ModalShell } from './ModalShell';
import { PlaceSearchBox } from './PlaceSearchBox';
import { normalizeUserUrlInput } from '../lib/url';

interface LocationDraft {
  key: string;
  name: string;
  lat: number | null;
  lng: number | null;
  note: string;
  url: string;
  hoursNote: string;
  googlePlaceId: string | null;
  googleMapsUri: string | null;
  showExtras: boolean;
}

interface PlanModalProps {
  cities: City[];
  defaultCityId: number | null;
  defaultDate?: string | null;
  travelers: Traveler[];
  currentTravelerId: number;
  editingItem: ItineraryItem | null;
  initialDraft?: PlanModalInitialDraft | null;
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
  initialDraft = null,
  onClose,
  onSave,
  onDelete
}: PlanModalProps) {
  const initialCityId: number | null =
    initialDraft && initialDraft.city_id !== undefined
      ? initialDraft.city_id
      : editingItem
        ? editingItem.city_id
        : defaultCityId;
  const initialCity = initialCityId !== null ? (cities.find((c) => c.id === initialCityId) ?? null) : null;

  const initialDateValue =
    initialDraft && initialDraft.item_date !== undefined
      ? initialDraft.item_date
      : editingItem
        ? editingItem.item_date
        : defaultDate;

  const [cityId, setCityId] = useState<number | null>(initialCity ? initialCity.id : null);
  const [title, setTitle] = useState(initialDraft?.title ?? editingItem?.title ?? '');
  const [isUnscheduled, setIsUnscheduled] = useState<boolean>(
    initialDraft && initialDraft.item_date !== undefined
      ? initialDraft.item_date === null
      : editingItem
        ? editingItem.item_date === null
        : false
  );
  const [itemDate, setItemDate] = useState(
    initialDateValue ?? initialCity?.start_date ?? cities[0]?.start_date ?? '2027-01-04'
  );
  const [timeLabel, setTimeLabel] = useState(
    initialDraft && initialDraft.time_label !== undefined
      ? (initialDraft.time_label ?? '')
      : (editingItem?.time_label ?? '')
  );
  const [category, setCategory] = useState<ItemCategory>(
    initialDraft?.category ?? editingItem?.category ?? (initialCityId === null ? 'transit' : 'activity')
  );
  const [categoryTouched, setCategoryTouched] = useState(
    Boolean(editingItem || initialDraft?.category)
  );
  const [transitMode, setTransitMode] = useState<TransitMode>(
    initialDraft?.transit_mode ??
      editingItem?.transit_mode ??
      inferTransitMode(
        initialDraft?.title ?? editingItem?.title ?? '',
        initialDraft?.notes ?? editingItem?.notes
      )
  );
  const [transitModeTouched, setTransitModeTouched] = useState(
    Boolean(editingItem?.transit_mode || initialDraft?.transit_mode)
  );
  const [status, setStatus] = useState<ItemStatus>(
    initialDraft?.status ?? editingItem?.status ?? 'tentative'
  );
  const [statusTouched, setStatusTouched] = useState(Boolean(editingItem || initialDraft?.status));
  const [scope, setScope] = useState<ItemScope>(initialDraft?.scope ?? editingItem?.scope ?? 'all');
  const [selectedTravelers, setSelectedTravelers] = useState<number[]>(() => {
    if (initialDraft?.scope === 'individual' && initialDraft.traveler_ids && initialDraft.traveler_ids.length > 0) {
      return initialDraft.traveler_ids;
    }
    if (editingItem?.scope === 'individual' && editingItem.traveler_ids.length > 0) {
      return editingItem.traveler_ids;
    }
    return [currentTravelerId];
  });
  const nextLocKeyRef = useRef(1);
  const [locationDrafts, setLocationDrafts] = useState<LocationDraft[]>(() => {
    const existing =
      initialDraft?.locations !== undefined
        ? initialDraft.locations
        : editingItem
          ? getItemLocations(editingItem)
          : [];
    if (existing.length > 0) {
      return existing.map((loc) => ({
        key: `loc-${nextLocKeyRef.current++}`,
        name: loc.name,
        lat: loc.lat,
        lng: loc.lng,
        note: loc.note ?? '',
        url: loc.url ?? '',
        hoursNote: loc.hours_note ?? '',
        googlePlaceId: loc.google_place_id ?? null,
        googleMapsUri: loc.google_maps_uri ?? null,
        showExtras: Boolean(loc.note || loc.url || loc.hours_note)
      }));
    }
    return [
      {
        key: `loc-${nextLocKeyRef.current++}`,
        name: '',
        lat: null,
        lng: null,
        note: '',
        url: '',
        hoursNote: '',
        googlePlaceId: null,
        googleMapsUri: null,
        showExtras: false
      }
    ];
  });
  const [notes, setNotes] = useState(
    initialDraft && initialDraft.notes !== undefined
      ? (initialDraft.notes ?? '')
      : (editingItem?.notes ?? '')
  );
  const [url, setUrl] = useState(
    initialDraft && initialDraft.url !== undefined
      ? (initialDraft.url ?? '')
      : (editingItem?.url ?? '')
  );
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const selectedCity = cityId !== null ? (cities.find((c) => c.id === cityId) ?? null) : null;

  const cityWarnings = useMemo(() => {
    const resolvedPlaces: Record<string, PlaceResult> = {};
    const locInputs = locationDrafts
      .filter((d) => d.name.trim().length > 0)
      .map((d) => {
        const cleanName = d.name.trim();
        if (d.lat !== null && d.lng !== null) {
          resolvedPlaces[cleanName.toLowerCase()] = {
            id: d.key,
            googlePlaceId: d.googlePlaceId,
            name: cleanName,
            address: '',
            fullLabel: cleanName,
            lat: d.lat,
            lng: d.lng,
            suggestedCategory: null
          };
        }
        return { name: cleanName, ...(d.note.trim() ? { note: d.note.trim() } : {}) };
      });
    return getPlanCityWarnings({
      cityId,
      itemDate: isUnscheduled ? null : itemDate || null,
      locations: locInputs,
      resolvedPlaces,
      cities
    });
  }, [cityId, isUnscheduled, itemDate, locationDrafts, cities]);

  function toggleTraveler(id: number) {
    setSelectedTravelers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleCityChange(nextValue: string) {
    const nextCityId = nextValue === '' ? null : Number(nextValue);
    setCityId(nextCityId);
    if (nextCityId !== null && !editingItem && !defaultDate && !initialDraft) {
      const found = cities.find((c) => c.id === nextCityId);
      if (found) {
        setItemDate(found.start_date);
      }
    }
  }

  function updateLocationDraft(key: string, patch: Partial<LocationDraft>) {
    setLocationDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  }

  function handleAddLocation() {
    setLocationDrafts((prev) => [
      ...prev,
      {
        key: `loc-${nextLocKeyRef.current++}`,
        name: '',
        lat: null,
        lng: null,
        note: '',
        url: '',
        hoursNote: '',
        googlePlaceId: null,
        googleMapsUri: null,
        showExtras: false
      }
    ]);
  }

  function handleRemoveLocation(key: string) {
    setLocationDrafts((prev) => {
      const next = prev.filter((d) => d.key !== key);
      if (next.length > 0) return next;
      return [
        {
          key: `loc-${nextLocKeyRef.current++}`,
          name: '',
          lat: null,
          lng: null,
          note: '',
          url: '',
          hoursNote: '',
          googlePlaceId: null,
          googleMapsUri: null,
          showExtras: false
        }
      ];
    });
  }

  function handleMoveLocation(index: number, delta: -1 | 1) {
    setLocationDrafts((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  }

  function handleSelectPlace(index: number, key: string, place: PlaceResult) {
    const draft = locationDrafts.find((d) => d.key === key);
    const shouldFillSpotUrl = Boolean(
      locationDrafts.length > 1 && place.websiteUri && !draft?.url.trim()
    );
    updateLocationDraft(key, {
      name: place.fullLabel,
      lat: place.lat,
      lng: place.lng,
      googlePlaceId: place.googlePlaceId ?? null,
      googleMapsUri: place.googleMapsUri ?? null,
      ...(shouldFillSpotUrl && place.websiteUri ? { url: place.websiteUri } : {})
    });
    if (index === 0 && !title.trim()) {
      setTitle(place.name);
    }
    if (index === 0 && locationDrafts.length === 1 && place.websiteUri && !url.trim()) {
      setUrl(place.websiteUri);
    }
    if (!categoryTouched && place.suggestedCategory) {
      setCategory(place.suggestedCategory);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setFormError('Please enter a plan title.');
      return;
    }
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

    const normalizedLocationsInput: ItineraryLocation[] = [];
    for (let i = 0; i < locationDrafts.length; i++) {
      const draft = locationDrafts[i];
      const locUrlCheck = normalizeUserUrlInput(draft.url);
      if (locUrlCheck.error) {
        setFormError(`Location #${i + 1} link: ${locUrlCheck.error}`);
        setSaving(false);
        return;
      }
      normalizedLocationsInput.push({
        name: draft.name,
        lat: draft.lat,
        lng: draft.lng,
        note: draft.note.trim() || null,
        url: locUrlCheck.value,
        hours_note: draft.hoursNote.trim() || null,
        google_place_id: draft.googlePlaceId,
        google_maps_uri: draft.googleMapsUri
      });
    }

    const locationFields = buildLocationFields(normalizedLocationsInput);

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
      location_name: locationFields.location_name,
      lat: locationFields.lat,
      lng: locationFields.lng,
      locations: locationFields.locations,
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
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-white"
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
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
          </div>

          {cityWarnings.length > 0 && (
            <div className="space-y-1.5">
              {cityWarnings.map((warning) => (
                <div
                  key={warning.id}
                  className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900 space-y-1.5"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span className="leading-snug">{warning.message}</span>
                  </div>
                  {warning.suggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pl-6">
                      {warning.suggestions.map((suggestion) => (
                        <button
                          key={suggestion.label}
                          type="button"
                          onClick={() => {
                            if (suggestion.type === 'switch_city' && suggestion.cityId !== undefined) {
                              setCityId(suggestion.cityId);
                            } else if (suggestion.type === 'set_date' && suggestion.date) {
                              setIsUnscheduled(false);
                              setItemDate(suggestion.date);
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 transition"
                        >
                          {suggestion.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Place & Address Search (Supports 1 or multiple pinned locations on one card) */}
          <div className="space-y-2.5">
            {locationDrafts.length === 1 ? (
              <div className="space-y-2">
                <PlaceSearchBox
                  key={locationDrafts[0].key}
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
                  locationText={locationDrafts[0].name}
                  lat={locationDrafts[0].lat}
                  lng={locationDrafts[0].lng}
                  onLocationTextChange={(text) =>
                    updateLocationDraft(locationDrafts[0].key, {
                      name: text,
                      googlePlaceId: null,
                      googleMapsUri: null
                    })
                  }
                  onSelectPlace={(place) => handleSelectPlace(0, locationDrafts[0].key, place)}
                  onCoordsChange={(nextLat, nextLng) =>
                    updateLocationDraft(locationDrafts[0].key, { lat: nextLat, lng: nextLng })
                  }
                />
                {locationDrafts[0].googlePlaceId && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-teal-50/70 border border-teal-200/80 text-[11px] text-teal-800">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Sparkles className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      Linked to Google Places — live hours, rating &amp; taxi card enabled
                    </span>
                  </div>
                )}
                {locationDrafts[0].showExtras ? (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="relative">
                      <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={locationDrafts[0].hoursNote}
                        onChange={(e) =>
                          updateLocationDraft(locationDrafts[0].key, { hoursNote: e.target.value })
                        }
                        placeholder="Hours note / offline override (e.g. Tue–Sun 11:30–22:00, Last entry 4:30 PM)"
                        className="w-full pl-8 pr-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-200 bg-white"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={locationDrafts[0].note}
                        onChange={(e) =>
                          updateLocationDraft(locationDrafts[0].key, { note: e.target.value })
                        }
                        placeholder="Spot note (e.g. Speakeasy, Live music)"
                        className="w-full px-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-200 bg-white"
                      />
                      <input
                        type="text"
                        inputMode="url"
                        value={locationDrafts[0].url}
                        onChange={(e) =>
                          updateLocationDraft(locationDrafts[0].key, { url: e.target.value })
                        }
                        placeholder="Spot link (https://...)"
                        className="w-full px-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-200 bg-white"
                      />
                    </div>
                    {!locationDrafts[0].hoursNote.trim() &&
                      !locationDrafts[0].note.trim() &&
                      !locationDrafts[0].url.trim() && (
                        <button
                          type="button"
                          onClick={() => updateLocationDraft(locationDrafts[0].key, { showExtras: false })}
                          className="text-[11px] font-medium text-slate-500 hover:text-slate-700"
                        >
                          Hide hours / spot extras
                        </button>
                      )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => updateLocationDraft(locationDrafts[0].key, { showExtras: true })}
                    className="text-[11px] font-medium text-teal-700 hover:underline inline-flex items-center gap-1"
                  >
                    <Clock className="w-3 h-3" />
                    + Add custom hours (offline) or spot note
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-teal-700" />
                    Locations &amp; Addresses ({locationDrafts.length})
                  </span>
                  <span className="text-[11px] text-slate-500">Each pin appears on the map</span>
                </div>
                {locationDrafts.map((draft, idx) => (
                  <div
                    key={draft.key}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Location #{idx + 1}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveLocation(idx, -1)}
                          aria-label={`Move location ${idx + 1} up`}
                          className="p-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-teal-600 hover:text-teal-700 disabled:opacity-35 transition"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === locationDrafts.length - 1}
                          onClick={() => handleMoveLocation(idx, 1)}
                          aria-label={`Move location ${idx + 1} down`}
                          className="p-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-teal-600 hover:text-teal-700 disabled:opacity-35 transition"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveLocation(draft.key)}
                          aria-label={`Remove location ${idx + 1}`}
                          title="Remove location"
                          className="p-1 rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <PlaceSearchBox
                      city={selectedCity}
                      label={selectedCity ? `Place or Address in ${selectedCity.name}` : 'Place or Address'}
                      placeholder={
                        selectedCity
                          ? 'Search e.g. "Long Bar" or paste address / Maps link…'
                          : 'Search place or paste Google Maps link…'
                      }
                      locationText={draft.name}
                      lat={draft.lat}
                      lng={draft.lng}
                      onLocationTextChange={(text) =>
                        updateLocationDraft(draft.key, {
                          name: text,
                          googlePlaceId: null,
                          googleMapsUri: null
                        })
                      }
                      onSelectPlace={(place) => handleSelectPlace(idx, draft.key, place)}
                      onCoordsChange={(nextLat, nextLng) =>
                        updateLocationDraft(draft.key, { lat: nextLat, lng: nextLng })
                      }
                    />

                    {draft.googlePlaceId && (
                      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-50/70 border border-teal-200/80 text-[11px] text-teal-800 font-medium">
                        <Sparkles className="w-3 h-3 text-teal-700 shrink-0" />
                        Live Google hours &amp; details linked
                      </div>
                    )}

                    {draft.showExtras ? (
                      <div className="space-y-1.5 pt-0.5">
                        <div className="relative">
                          <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={draft.hoursNote}
                            onChange={(e) => updateLocationDraft(draft.key, { hoursNote: e.target.value })}
                            placeholder="Hours note / offline override (e.g. Open 18:00–01:00)"
                            className="w-full pl-8 pr-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-200 bg-white"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          <input
                            type="text"
                            value={draft.note}
                            onChange={(e) => updateLocationDraft(draft.key, { note: e.target.value })}
                            placeholder="Spot note (e.g. Speakeasy, Live music)"
                            className="w-full px-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-200 bg-white"
                          />
                          <input
                            type="text"
                            inputMode="url"
                            value={draft.url}
                            onChange={(e) => updateLocationDraft(draft.key, { url: e.target.value })}
                            placeholder="Spot link (https://...)"
                            className="w-full px-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-200 bg-white"
                          />
                        </div>
                        {!draft.hoursNote.trim() && !draft.note.trim() && !draft.url.trim() && (
                          <button
                            type="button"
                            onClick={() => updateLocationDraft(draft.key, { showExtras: false })}
                            className="text-[11px] font-medium text-slate-500 hover:text-slate-700"
                          >
                            Hide hours / spot note / link
                          </button>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => updateLocationDraft(draft.key, { showExtras: true })}
                        className="text-[11px] font-medium text-teal-700 hover:underline"
                      >
                        + Add hours, note, or link for this spot
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={handleAddLocation}
              className="w-full py-2 px-3 rounded-xl border border-dashed border-slate-300 hover:border-teal-600 hover:bg-teal-50/50 text-xs font-semibold text-teal-700 inline-flex items-center justify-center gap-1.5 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Add another address / location
            </button>
          </div>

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
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600"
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
                className="w-full px-2.5 py-2 text-base sm:text-xs rounded-xl border border-slate-300"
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
                className="w-full px-2 py-2 text-base sm:text-xs rounded-xl border border-slate-300 bg-white"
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
                className="w-full px-2 py-2 text-base sm:text-xs rounded-xl border border-slate-300 bg-white"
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
