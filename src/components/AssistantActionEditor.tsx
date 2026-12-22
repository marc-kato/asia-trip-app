import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ExternalLink, MapPin, Plus, X } from 'lucide-react';
import type { TripData } from '../data/fallbackSeed';
import type { City, ItemCategory, ItemStatus } from '../data/types';
import {
  getPlanCityWarnings,
  rebuildActionSummary,
  type ActionCityWarningSuggestion
} from '../lib/assistantCardUtils';
import {
  extractLocationInputs,
  getActionLocationInputs,
  type ActionCardState,
  type AssistantAction,
  type AssistantLocationInput
} from '../lib/assistantService';

interface EditableLocationRow {
  key: string;
  name: string;
  note: string;
}

interface AssistantActionEditorProps {
  card: ActionCardState;
  tripData: TripData;
  activeCity: City;
  onSaveOnly: (nextAction: AssistantAction, resetResolved: boolean) => void;
  onSaveAndConfirm: (nextAction: AssistantAction, resetResolved: boolean) => void;
  onCancelEdit: () => void;
  onOpenFullEditor?: (draftCard: ActionCardState) => void;
}

const CATEGORY_OPTIONS: Array<{ value: ItemCategory; label: string }> = [
  { value: 'activity', label: 'Activity' },
  { value: 'food', label: 'Food' },
  { value: 'bars', label: 'Bars / Nightlife' },
  { value: 'sight', label: 'Sightseeing' },
  { value: 'transit', label: 'Transit' },
  { value: 'special', label: 'Special' }
];

const STATUS_OPTIONS: Array<{ value: ItemStatus; label: string }> = [
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'tentative', label: 'Tentative' },
  { value: 'idea', label: 'Idea' }
];

export function AssistantActionEditor({
  card,
  tripData,
  activeCity,
  onSaveOnly,
  onSaveAndConfirm,
  onCancelEdit,
  onOpenFullEditor
}: AssistantActionEditorProps) {
  const { action } = card;
  const args = action.args;
  const isTravelDay = action.tool === 'save_travel_day';
  const isUpdatePlan = action.tool === 'update_plan';

  const existingItem = useMemo(
    () =>
      isUpdatePlan && typeof args.item_id === 'number'
        ? (tripData.itineraryItems.find((it) => it.id === args.item_id) ?? null)
        : null,
    [isUpdatePlan, args.item_id, tripData.itineraryItems]
  );

  const originalCityId: number | null =
    args.city_id === null
      ? null
      : typeof args.city_id === 'number'
        ? args.city_id
        : existingItem
          ? existingItem.city_id
          : activeCity.id;

  const initialCity =
    originalCityId !== null ? (tripData.cities.find((c) => c.id === originalCityId) ?? null) : null;

  const initialDateVal = isTravelDay
    ? typeof args.day_date === 'string'
      ? args.day_date
      : (tripData.cities[0]?.start_date ?? '2027-01-04')
    : args.item_date === null
      ? ''
      : typeof args.item_date === 'string'
        ? args.item_date
        : (existingItem?.item_date ?? initialCity?.start_date ?? tripData.cities[0]?.start_date ?? '');

  const initialUnscheduled =
    !isTravelDay &&
    (args.item_date === null ||
      (args.item_date === undefined && existingItem ? existingItem.item_date === null : false) ||
      (args.item_date === undefined && !existingItem && !initialDateVal));

  const locMode: 'locations' | 'add_locations' | 'replace_locations' = useMemo(() => {
    if (!isUpdatePlan) return 'locations';
    if (extractLocationInputs(args.add_locations).length > 0) return 'add_locations';
    if (
      extractLocationInputs(args.locations).length > 0 ||
      (typeof args.location_name === 'string' && args.location_name.trim().length > 0)
    ) {
      return 'replace_locations';
    }
    return 'add_locations';
  }, [isUpdatePlan, args.add_locations, args.locations, args.location_name]);

  const originalLocInputs = useMemo(() => getActionLocationInputs(action), [action]);

  const rowKeyRef = useRef(1);
  const [title, setTitle] = useState(
    typeof args.title === 'string' ? args.title : (existingItem?.title ?? '')
  );
  const [cityId, setCityId] = useState<number | null>(originalCityId);
  const [isUnscheduled, setIsUnscheduled] = useState<boolean>(initialUnscheduled);
  const [dateValue, setDateValue] = useState<string>(initialDateVal);
  const [timeLabel, setTimeLabel] = useState<string>(
    args.time_label === null
      ? ''
      : typeof args.time_label === 'string'
        ? args.time_label
        : (existingItem?.time_label ?? '')
  );
  const [category, setCategory] = useState<ItemCategory>(
    (typeof args.category === 'string'
      ? args.category
      : (existingItem?.category ?? (originalCityId === null ? 'transit' : 'activity'))) as ItemCategory
  );
  const [status, setStatus] = useState<ItemStatus>(
    (typeof args.status === 'string'
      ? args.status
      : (existingItem?.status ?? 'tentative')) as ItemStatus
  );
  const [notes, setNotes] = useState<string>(
    args.notes === null
      ? ''
      : typeof args.notes === 'string'
        ? args.notes
        : (existingItem?.notes ?? '')
  );
  const [locRows, setLocRows] = useState<EditableLocationRow[]>(() =>
    originalLocInputs.map((loc) => ({
      key: `loc-${rowKeyRef.current++}`,
      name: loc.name,
      note: loc.note ?? ''
    }))
  );
  const [removeLocations, setRemoveLocations] = useState<string[]>(() =>
    isUpdatePlan && Array.isArray(args.remove_locations)
      ? args.remove_locations.filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
      : []
  );
  const [formError, setFormError] = useState<string | null>(null);

  const cleanedLocInputs: AssistantLocationInput[] = useMemo(() => {
    const out: AssistantLocationInput[] = [];
    const seen = new Set<string>();
    for (const row of locRows) {
      const name = row.name.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const note = row.note.trim();
      out.push(note ? { name, note } : { name });
    }
    return out;
  }, [locRows]);

  const cityChanged = cityId !== originalCityId;

  const liveCityWarnings = useMemo(() => {
    if (isTravelDay) return [];
    return getPlanCityWarnings({
      cityId,
      itemDate: isUnscheduled ? null : dateValue || null,
      locations: cleanedLocInputs,
      resolvedPlace: cityChanged ? null : card.resolvedPlace,
      resolvedPlaces: cityChanged ? undefined : card.resolvedPlaces,
      cities: tripData.cities
    });
  }, [
    isTravelDay,
    cityId,
    isUnscheduled,
    dateValue,
    cleanedLocInputs,
    cityChanged,
    card.resolvedPlace,
    card.resolvedPlaces,
    tripData.cities
  ]);

  const overlappingTravelCity = useMemo(() => {
    if (!isTravelDay || !dateValue) return null;
    return (
      tripData.cities.find((c) => dateValue >= c.start_date && dateValue <= c.end_date) ?? null
    );
  }, [isTravelDay, dateValue, tripData.cities]);

  function didLocationsChange(): boolean {
    if (cleanedLocInputs.length !== originalLocInputs.length) return true;
    for (let i = 0; i < cleanedLocInputs.length; i++) {
      if (
        cleanedLocInputs[i].name.trim().toLowerCase() !==
        originalLocInputs[i].name.trim().toLowerCase()
      ) {
        return true;
      }
    }
    return false;
  }

  function buildUpdatedAction(allowIncomplete = false): {
    nextAction: AssistantAction;
    resetResolved: boolean;
  } | null {
    const cleanTitle = title.trim();
    if (!allowIncomplete && !cleanTitle) {
      setFormError('Please enter a title.');
      return null;
    }

    if (isTravelDay) {
      if (!allowIncomplete && !dateValue) {
        setFormError('Please select a date.');
        return null;
      }
      const nextArgs: Record<string, unknown> = {
        ...args,
        title: cleanTitle || (typeof args.title === 'string' ? args.title : ''),
        day_date: dateValue,
        time_label: timeLabel.trim() || null,
        notes: notes.trim() || null
      };
      const draftAction: AssistantAction = { ...action, args: nextArgs };
      draftAction.summary = rebuildActionSummary(draftAction, tripData);
      return { nextAction: draftAction, resetResolved: false };
    }

    if (!allowIncomplete && !isUnscheduled && !dateValue) {
      setFormError('Pick a date or check Anytime.');
      return null;
    }

    const nextDate: string | null = isUnscheduled ? null : dateValue || null;
    const nextTime: string | null = timeLabel.trim() || null;
    const nextNotes: string | null = notes.trim() || null;
    const nextArgs: Record<string, unknown> = { ...args };

    if (isUpdatePlan && existingItem) {
      if (cleanTitle && (cleanTitle !== existingItem.title || 'title' in args)) {
        nextArgs.title = cleanTitle;
      } else if (!cleanTitle) {
        delete nextArgs.title;
      }

      if (cityId !== existingItem.city_id || 'city_id' in args) {
        nextArgs.city_id = cityId;
      }

      if (nextDate !== existingItem.item_date || 'item_date' in args) {
        nextArgs.item_date = nextDate;
      }

      if (nextTime !== (existingItem.time_label ?? null) || 'time_label' in args) {
        nextArgs.time_label = nextTime;
      }

      if (category !== existingItem.category || 'category' in args) {
        nextArgs.category = category;
      }

      if (status !== existingItem.status || 'status' in args) {
        nextArgs.status = status;
      }

      if (nextNotes !== (existingItem.notes ?? null) || 'notes' in args) {
        nextArgs.notes = nextNotes;
      }

      if (locMode === 'add_locations') {
        if (cleanedLocInputs.length > 0) {
          nextArgs.add_locations = cleanedLocInputs;
        } else {
          delete nextArgs.add_locations;
        }
      } else {
        delete nextArgs.location_name;
        if (cleanedLocInputs.length > 0) {
          nextArgs.locations = cleanedLocInputs;
        } else {
          delete nextArgs.locations;
        }
      }

      if (removeLocations.length > 0) {
        nextArgs.remove_locations = removeLocations;
      } else {
        delete nextArgs.remove_locations;
      }
    } else {
      nextArgs.title = cleanTitle || (typeof args.title === 'string' ? args.title : '');
      nextArgs.city_id = cityId;
      nextArgs.item_date = nextDate;
      nextArgs.time_label = nextTime;
      nextArgs.category = category;
      nextArgs.status = status;
      nextArgs.notes = nextNotes;
      delete nextArgs.location_name;
      if (cleanedLocInputs.length > 0) {
        nextArgs.locations = cleanedLocInputs;
      } else {
        delete nextArgs.locations;
      }
    }

    const draftAction: AssistantAction = { ...action, args: nextArgs };
    draftAction.summary = rebuildActionSummary(draftAction, tripData);
    return {
      nextAction: draftAction,
      resetResolved: cityChanged || didLocationsChange()
    };
  }

  function handleWarningSuggestion(suggestion: ActionCityWarningSuggestion) {
    setFormError(null);
    if (suggestion.type === 'switch_city' && suggestion.cityId !== undefined) {
      setCityId(suggestion.cityId);
    } else if (suggestion.type === 'set_date' && suggestion.date) {
      setIsUnscheduled(false);
      setDateValue(suggestion.date);
    }
  }

  function handleAddLocationRow() {
    setLocRows((prev) => [
      ...prev,
      { key: `loc-${rowKeyRef.current++}`, name: '', note: '' }
    ]);
  }

  function handleSave(confirmNow: boolean) {
    setFormError(null);
    const built = buildUpdatedAction(false);
    if (!built) return;
    if (confirmNow) {
      onSaveAndConfirm(built.nextAction, built.resetResolved);
    } else {
      onSaveOnly(built.nextAction, built.resetResolved);
    }
  }

  function handleOpenFull() {
    if (!onOpenFullEditor) return;
    const built = buildUpdatedAction(true);
    if (!built) return;
    onOpenFullEditor({
      ...card,
      action: built.nextAction,
      ...(built.resetResolved ? { resolvedPlace: null, resolvedPlaces: undefined } : {})
    });
  }

  return (
    <div className="space-y-2.5 pt-1 border-t border-slate-100">
      {/* Title */}
      <div className="space-y-1">
        <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          Title
        </label>
        <input
          type="text"
          value={title}
          onChange={(e) => {
            setFormError(null);
            setTitle(e.target.value);
          }}
          placeholder={isTravelDay ? 'Travel day title…' : 'Plan title…'}
          className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
        />
      </div>

      {/* City + Date (for plans) OR Date + Time (for travel days) */}
      {isTravelDay ? (
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Date
            </label>
            <input
              type="date"
              value={dateValue}
              onChange={(e) => {
                setFormError(null);
                setDateValue(e.target.value);
              }}
              className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Time
            </label>
            <input
              type="text"
              value={timeLabel}
              onChange={(e) => setTimeLabel(e.target.value)}
              placeholder="e.g. 9:30 AM"
              className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
            />
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                City
              </label>
              <select
                value={cityId === null ? '' : String(cityId)}
                onChange={(e) => {
                  setFormError(null);
                  setCityId(e.target.value === '' ? null : Number(e.target.value));
                }}
                className="w-full px-2 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
              >
                <option value="">Travel / Transit (No City)</option>
                {tripData.cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-1">
                <label className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  Date
                </label>
                <label className="inline-flex items-center gap-1 text-[10px] font-semibold text-teal-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isUnscheduled}
                    onChange={(e) => {
                      setFormError(null);
                      setIsUnscheduled(e.target.checked);
                    }}
                    className="accent-teal-700 rounded"
                  />
                  Anytime
                </label>
              </div>
              <input
                type="date"
                disabled={isUnscheduled}
                value={isUnscheduled ? '' : dateValue}
                onChange={(e) => {
                  setFormError(null);
                  setDateValue(e.target.value);
                }}
                className="w-full px-2 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:border-teal-600"
              />
            </div>
          </div>

          {/* Live city/date/pin mismatch warnings */}
          {liveCityWarnings.length > 0 && (
            <div className="space-y-1.5">
              {liveCityWarnings.map((warning) => (
                <div
                  key={warning.id}
                  className="rounded-xl bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-900 space-y-1.5"
                >
                  <div className="flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                    <span className="leading-snug">{warning.message}</span>
                  </div>
                  {warning.suggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pl-5">
                      {warning.suggestions.map((suggestion) => (
                        <button
                          key={suggestion.label}
                          type="button"
                          onClick={() => handleWarningSuggestion(suggestion)}
                          className="px-2 py-0.5 rounded-lg bg-white border border-amber-300 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 transition"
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

          {/* Time + Category + Status */}
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Time
              </label>
              <input
                type="text"
                value={timeLabel}
                onChange={(e) => setTimeLabel(e.target.value)}
                placeholder="e.g. 7:00 PM"
                className="w-full px-2 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ItemCategory)}
                className="w-full px-1.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as ItemStatus)}
                className="w-full px-1.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Locations (supports 0, 1, or many) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 inline-flex items-center gap-1">
                <MapPin className="w-3 h-3 text-teal-700" />
                {locMode === 'add_locations'
                  ? 'Locations to add'
                  : locRows.length > 1
                    ? `Locations (${locRows.length})`
                    : 'Location'}
              </label>
              <button
                type="button"
                onClick={handleAddLocationRow}
                className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-teal-700 hover:text-teal-800 px-1.5 py-0.5 rounded-lg hover:bg-teal-50 transition"
              >
                <Plus className="w-3 h-3" />
                Add location
              </button>
            </div>

            {locRows.length > 0 && (
              <div className="space-y-1.5">
                {locRows.map((row, idx) => (
                  <div
                    key={row.key}
                    className="flex items-start gap-1.5 rounded-xl bg-slate-50 border border-slate-200 p-1.5"
                  >
                    <div className="flex-1 min-w-0 space-y-1">
                      <input
                        type="text"
                        value={row.name}
                        onChange={(e) => {
                          const next = e.target.value;
                          setLocRows((prev) =>
                            prev.map((r) => (r.key === row.key ? { ...r, name: next } : r))
                          );
                        }}
                        placeholder={`Place #${idx + 1} name…`}
                        className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                      />
                      <input
                        type="text"
                        value={row.note}
                        onChange={(e) => {
                          const next = e.target.value;
                          setLocRows((prev) =>
                            prev.map((r) => (r.key === row.key ? { ...r, note: next } : r))
                          );
                        }}
                        placeholder="Optional note (e.g. backup spot, dish to try)"
                        className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setLocRows((prev) => prev.filter((r) => r.key !== row.key))
                      }
                      aria-label="Remove location"
                      className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Remove locations chips (update_plan only) */}
          {removeLocations.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-red-500">
                Locations to remove
              </div>
              <div className="flex flex-wrap gap-1">
                {removeLocations.map((name, idx) => (
                  <span
                    key={`${name}-${idx}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-[11px] text-red-700 font-medium"
                  >
                    {name}
                    <button
                      type="button"
                      onClick={() =>
                        setRemoveLocations((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`Keep ${name}`}
                      className="hover:text-red-900"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {isTravelDay && overlappingTravelCity && (
        <p className="text-[11px] text-slate-500">
          Falls during <span className="font-semibold text-slate-700">{overlappingTravelCity.name}</span>.
        </p>
      )}

      {/* Notes */}
      <div className="space-y-1">
        <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          Notes
        </label>
        <textarea
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional notes…"
          className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 resize-none focus:outline-none focus:border-teal-600"
        />
      </div>

      {formError && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-2.5 py-1.5 text-[11px] text-red-700">
          {formError}
        </div>
      )}

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={() => handleSave(true)}
          className="flex-1 min-w-[120px] py-2 px-3 rounded-xl text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white transition inline-flex items-center justify-center gap-1.5"
        >
          <Check className="w-3.5 h-3.5" />
          Save &amp; Confirm
        </button>
        <button
          type="button"
          onClick={() => handleSave(false)}
          className="py-2 px-2.5 rounded-xl text-xs font-semibold border border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 transition"
        >
          Done
        </button>
        <button
          type="button"
          onClick={onCancelEdit}
          className="py-2 px-2.5 rounded-xl text-xs font-semibold border border-slate-200 text-slate-600 hover:bg-slate-50 transition"
        >
          Cancel
        </button>
      </div>

      {onOpenFullEditor && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleOpenFull}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-800 hover:underline transition"
          >
            <ExternalLink className="w-3 h-3" />
            More fields (map search, travelers, links)
          </button>
        </div>
      )}
    </div>
  );
}
