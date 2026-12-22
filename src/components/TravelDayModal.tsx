import { useState, type FormEvent } from 'react';
import { CalendarDays, Car, Plane, Plus, Ship, TrainFront, Trash2, User, Users, X } from 'lucide-react';
import { ModalShell } from './ModalShell';
import type { City, ItemScope, ItineraryItem, TransitMode, TravelDay, Traveler } from '../data/types';
import type { TravelDayModalInitialDraft } from '../lib/assistantCardUtils';
import { compareItineraryItems } from '../lib/itinerarySort';
import type { NewTravelDayInput } from '../lib/tripService';

interface TravelDayModalProps {
  cities: City[];
  existingTravelDays: TravelDay[];
  travelers: Traveler[];
  currentTravelerId: number;
  editingTravelDay: TravelDay | null;
  initialDate?: string | null;
  suggestedTitle?: string;
  suggestedIcon?: TransitMode | null;
  initialDraft?: TravelDayModalInitialDraft | null;
  items: ItineraryItem[];
  onClose: () => void;
  onSave: (input: NewTravelDayInput, editingId: number | null) => Promise<string | null>;
  onDelete?: (day: TravelDay) => Promise<string | null>;
  onAddPlanForDate?: (dateIso: string) => void;
  onEditPlan?: (item: ItineraryItem) => void;
}

export function TravelDayModal({
  cities,
  existingTravelDays,
  travelers,
  currentTravelerId,
  editingTravelDay,
  initialDate = null,
  suggestedTitle = '',
  suggestedIcon = null,
  initialDraft = null,
  items,
  onClose,
  onSave,
  onDelete,
  onAddPlanForDate,
  onEditPlan
}: TravelDayModalProps) {
  const isEditingExisting = Boolean(editingTravelDay);

  const [dayDate, setDayDate] = useState(
    initialDraft?.day_date ?? editingTravelDay?.day_date ?? initialDate ?? '2027-01-03'
  );
  const [timeLabel, setTimeLabel] = useState(
    initialDraft && initialDraft.time_label !== undefined
      ? (initialDraft.time_label ?? '')
      : (editingTravelDay?.time_label ?? '')
  );
  const [title, setTitle] = useState(
    initialDraft?.title ?? editingTravelDay?.title ?? suggestedTitle
  );
  const [notes, setNotes] = useState(
    initialDraft && initialDraft.notes !== undefined
      ? (initialDraft.notes ?? '')
      : (editingTravelDay?.notes ?? '')
  );
  const [icon, setIcon] = useState<TransitMode | null>(
    initialDraft && initialDraft.icon !== undefined
      ? initialDraft.icon
      : editingTravelDay
        ? editingTravelDay.icon
        : suggestedIcon
  );
  const [scope, setScope] = useState<ItemScope>(
    initialDraft?.scope ?? editingTravelDay?.scope ?? 'all'
  );
  const [selectedTravelers, setSelectedTravelers] = useState<number[]>(() => {
    if (
      initialDraft?.scope === 'individual' &&
      initialDraft.traveler_ids &&
      initialDraft.traveler_ids.length > 0
    ) {
      return initialDraft.traveler_ids;
    }
    if (editingTravelDay?.scope === 'individual' && editingTravelDay.traveler_ids.length > 0) {
      return editingTravelDay.traveler_ids;
    }
    return [currentTravelerId];
  });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const overlappingCity = cities.find((c) => dayDate >= c.start_date && dayDate <= c.end_date) ?? null;
  const dayPlans = items
    .filter((it) => it.item_date === dayDate)
    .sort(compareItineraryItems);

  function toggleTraveler(id: number) {
    setSelectedTravelers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('Please enter a title for this day card.');
      return;
    }

    const duplicate = existingTravelDays.find(
      (d) => d.day_date === dayDate && d.id !== editingTravelDay?.id
    );
    if (duplicate) {
      setFormError(`A custom day card ("${duplicate.title}") already exists for ${dayDate}.`);
      return;
    }

    const nextTimeLabel = timeLabel.trim() || null;
    const timingChanged =
      !editingTravelDay ||
      editingTravelDay.day_date !== dayDate ||
      (editingTravelDay.time_label ?? '').trim() !== (nextTimeLabel ?? '');

    setSaving(true);
    try {
      const err = await onSave(
        {
          day_date: dayDate,
          time_label: nextTimeLabel,
          sort_order: timingChanged ? 0 : (editingTravelDay.sort_order ?? 0),
          title: trimmedTitle,
          notes: notes.trim() || null,
          icon,
          scope,
          traveler_ids:
            scope === 'all' ? [] : selectedTravelers.length > 0 ? selectedTravelers : [currentTravelerId],
          created_by: editingTravelDay?.created_by ?? currentTravelerId
        },
        editingTravelDay?.id ?? null
      );
      if (err) {
        setFormError(err);
      } else {
        onClose();
      }
    } catch {
      setFormError('Could not save travel day card. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!editingTravelDay || !onDelete) return;
    setFormError(null);
    setDeleting(true);
    try {
      const err = await onDelete(editingTravelDay);
      if (err) {
        setFormError(err);
        setConfirmDelete(false);
      } else {
        onClose();
      }
    } catch {
      setFormError('Could not remove travel day card. Please try again.');
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <ModalShell
      onClose={onClose}
      ariaLabel={isEditingExisting ? 'Edit Travel Day Card' : 'Add Travel Day Card'}
    >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            {isEditingExisting
              ? 'Edit Travel Day Card'
              : suggestedTitle
                ? 'Customize Travel Day'
                : 'Add Travel Day Card'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close travel day modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Card Title *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., SFO Departure"
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Date *</label>
            <input
              type="date"
              required
              value={dayDate}
              onChange={(e) => setDayDate(e.target.value)}
              className="block w-full min-w-0 max-w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-white"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Time (optional)</label>
            <input
              type="text"
              value={timeLabel}
              onChange={(e) => setTimeLabel(e.target.value)}
              placeholder="e.g., 7:00 PM, Morning, Evening"
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <p className="text-[11px] text-slate-400">
              Used to auto-order alongside flights and plans on All Trip.
            </p>
          </div>

          {overlappingCity && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 leading-relaxed">
              Note: <strong>{overlappingCity.name}</strong> covers {dayDate}. This day card will appear as a travel highlight under {overlappingCity.name} on All Trip.
            </p>
          )}

          {/* Calendar Icon */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Calendar Icon (Optional)</label>
            <div className="grid grid-cols-5 gap-1">
              {(
                [
                  [null, 'None', CalendarDays],
                  ['plane', 'Plane', Plane],
                  ['car', 'Car', Car],
                  ['train', 'Train', TrainFront],
                  ['boat', 'Boat', Ship]
                ] as const
              ).map(([val, label, Icon]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setIcon(val)}
                  className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border text-[11px] font-semibold transition ${
                    icon === val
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

          {/* Notes / Subtitle */}
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Subtitle / Notes (optional)</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g., Crossing International Date Line, van pickup at SMF..."
              className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
            />
          </div>

          {/* Scope Picker */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Who is this day card for?</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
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
                className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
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

          {/* Plans on this day (quick access to add/edit travel-day plans without cluttering All Trip) */}
          {onAddPlanForDate && (
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  Plans on {dayDate} ({dayPlans.length})
                </span>
                <button
                  type="button"
                  onClick={() => onAddPlanForDate(dayDate)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-semibold transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Plan
                </button>
              </div>
              {dayPlans.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {dayPlans.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onEditPlan?.(p)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 hover:bg-teal-50 border border-transparent hover:border-teal-600/40 text-slate-700 text-xs transition max-w-full"
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          p.status === 'confirmed'
                            ? 'bg-emerald-600'
                            : p.status === 'tentative'
                              ? 'bg-amber-600'
                              : 'bg-slate-400'
                        }`}
                      />
                      <span className="truncate">
                        {p.time_label ? `${p.time_label} · ` : ''}
                        {p.title}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400">
                  No plans on this day yet. Tap &ldquo;Add Plan&rdquo; to add logistics like van pickup or airport check-in.
                </p>
              )}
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
              {saving ? 'Saving…' : isEditingExisting ? 'Save Changes' : 'Save Day Card'}
            </button>
          </div>

          {/* Delete Custom Travel Day */}
          {isEditingExisting && onDelete && (
            <div className="pt-3 border-t border-slate-100">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="w-full py-2 rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-50 text-red-600 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Custom Day Card
                </button>
              ) : (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2.5">
                  <p className="text-xs text-red-800 leading-relaxed">
                    <strong>Remove &ldquo;{editingTravelDay?.title}&rdquo;?</strong> This removes the custom card heading and notes for {editingTravelDay?.day_date}. Any plans or flights on that date are kept.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                      className="flex-1 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600"
                    >
                      Keep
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
