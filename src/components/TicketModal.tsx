import { useState, type FormEvent } from 'react';
import { Bell, CheckSquare, FileCheck2, Ticket, Trash2, UserCheck, Users, X } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { describeReminderLeadTime, normalizeRemindTime } from '../lib/docReminders';
import { normalizeUserUrlInput } from '../lib/url';
import type { DocItem, Traveler } from '../data/types';

export interface TicketFormInput {
  kind: 'visa' | 'ticket';
  title: string;
  due_date: string | null;
  remind_date: string | null;
  remind_time: string | null;
  url: string | null;
  notes: string | null;
  track_per_person: boolean;
  traveler_ids: number[];
  responsible_ids: number[];
}

interface TicketModalProps {
  kind: 'visa' | 'ticket';
  travelers: Traveler[];
  editingTicket: DocItem | null;
  onClose: () => void;
  onSave: (input: TicketFormInput, editingId: number | null) => Promise<string | null>;
  onDelete?: (doc: DocItem) => Promise<boolean>;
}

type TrackingMode = 'per_person' | 'group';

export function TicketModal({
  kind,
  travelers,
  editingTicket,
  onClose,
  onSave,
  onDelete
}: TicketModalProps) {
  const isVisa = kind === 'visa';
  const initialAssigned = editingTicket?.traveler_ids ?? [];
  const initialResponsible = editingTicket?.responsible_ids ?? [];

  const initialMode: TrackingMode = isVisa
    ? 'per_person'
    : editingTicket && editingTicket.track_per_person === false
      ? 'group'
      : 'per_person';

  const [title, setTitle] = useState(editingTicket?.title ?? '');
  const [dueDate, setDueDate] = useState(editingTicket?.due_date ?? '');
  const [remindDate, setRemindDate] = useState(editingTicket?.remind_date ?? '');
  const [remindTime, setRemindTime] = useState(normalizeRemindTime(editingTicket?.remind_time) ?? '');
  const [url, setUrl] = useState(editingTicket?.url ?? '');
  const [notes, setNotes] = useState(editingTicket?.notes ?? '');
  const [trackingMode, setTrackingMode] = useState<TrackingMode>(initialMode);
  const [responsibleIds, setResponsibleIds] = useState<number[]>(initialResponsible);
  const [appliesTo, setAppliesTo] = useState<'all' | 'selected'>(initialAssigned.length > 0 ? 'selected' : 'all');
  const [selectedIds, setSelectedIds] = useState<number[]>(
    initialAssigned.length > 0
      ? initialAssigned
      : travelers.filter((t) => Boolean(t.email)).map((t) => t.id)
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleTraveler(id: number) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleResponsible(id: number) {
    setResponsibleIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError(isVisa ? 'Enter a visa or entry card name.' : 'Enter a ticket, pass, or rental name.');
      return;
    }

    const urlCheck = normalizeUserUrlInput(url);
    if (urlCheck.error) {
      setError(urlCheck.error);
      return;
    }

    if (appliesTo === 'selected' && selectedIds.length === 0) {
      setError('Select at least one traveler, or switch to All Travelers.');
      return;
    }

    const cleanRemindDate = remindDate.trim() || null;
    const cleanRemindTime = cleanRemindDate ? normalizeRemindTime(remindTime) : null;

    setSaving(true);
    setError(null);
    try {
      const err = await onSave(
        {
          kind,
          title: title.trim(),
          due_date: dueDate.trim() || null,
          remind_date: cleanRemindDate,
          remind_time: cleanRemindTime,
          url: urlCheck.value,
          notes: notes.trim() || null,
          track_per_person: isVisa ? true : trackingMode === 'per_person',
          traveler_ids: appliesTo === 'all' ? [] : selectedIds,
          responsible_ids: !isVisa && trackingMode === 'group' ? responsibleIds : []
        },
        editingTicket?.id ?? null
      );
      if (err) {
        setError(err);
      } else {
        onClose();
      }
    } catch {
      setError('Could not save item. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell
      onClose={onClose}
      ariaLabel={
        editingTicket
          ? isVisa
            ? 'Edit Visa or Entry Card'
            : 'Edit Booking or Ticket'
          : isVisa
            ? 'Add Visa or Entry Card'
            : 'Add Booking or Ticket'
      }
    >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {isVisa ? (
              <FileCheck2 className="w-4 h-4 text-teal-700" />
            ) : (
              <Ticket className="w-4 h-4 text-teal-700" />
            )}
            <h2 className="text-base font-bold text-slate-900">
              {editingTicket
                ? isVisa
                  ? 'Edit Visa / Entry Card'
                  : 'Edit Ticket, Pass or Rental'
                : isVisa
                  ? 'Add Visa / Entry Card'
                  : 'Add Ticket, Pass or Rental'}
            </h2>
          </div>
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
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">
              {isVisa ? 'Visa or Entry Card Name *' : 'Ticket, Pass or Rental Name *'}
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                isVisa
                  ? 'e.g., Laos Tourist eVisa ($50)'
                  : 'e.g., Thrifty SMF Van or HK → Macau Bus'
              }
              className="w-full px-3 py-2 text-base rounded-xl border border-slate-300"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">
              {isVisa ? 'Target / Due Date (optional)' : 'Travel / Pickup Date (optional)'}
            </label>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="block w-full min-w-0 max-w-full px-3 py-2 text-base rounded-xl border border-slate-300 bg-white"
            />
          </div>

          {/* Optional Buy / Reminder Date + Time */}
          <div className="space-y-2 rounded-xl bg-teal-50/60 border border-teal-200 p-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-teal-900 flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                {isVisa ? 'Reminder Date & Time (Optional)' : 'Buy / Remind On (Optional)'}
              </label>
              {(remindDate || remindTime) && (
                <button
                  type="button"
                  onClick={() => {
                    setRemindDate('');
                    setRemindTime('');
                  }}
                  className="text-[11px] font-semibold text-teal-700 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="space-y-1 min-w-0">
                <span className="text-[11px] font-medium text-slate-600 block">Date</span>
                <input
                  type="date"
                  aria-label={isVisa ? 'Reminder date' : 'Buy or remind date'}
                  value={remindDate}
                  onChange={(e) => {
                    const next = e.target.value;
                    setRemindDate(next);
                    if (!next) setRemindTime('');
                  }}
                  className="block w-full min-w-0 max-w-full px-3 py-2 text-base rounded-xl border border-slate-300 bg-white"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-slate-600">Time (optional)</span>
                  {remindTime && (
                    <button
                      type="button"
                      onClick={() => setRemindTime('')}
                      className="text-[11px] font-medium text-slate-500 hover:underline"
                    >
                      Reset
                    </button>
                  )}
                </div>
                <input
                  type="time"
                  aria-label="Reminder time (optional)"
                  value={remindTime}
                  disabled={!remindDate}
                  onChange={(e) => setRemindTime(e.target.value)}
                  className="block w-full min-w-0 max-w-full px-3 py-2 text-base rounded-xl border border-slate-300 bg-white disabled:bg-slate-100 disabled:text-slate-400"
                />
              </div>
            </div>
            <p className="text-[11px] text-teal-800/90 leading-snug">
              {describeReminderLeadTime(remindDate || null, dueDate || null, remindTime || null)}
            </p>
          </div>

          {/* Tracking Style: Per Person vs Group / Shared Booking */}
          {!isVisa && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">Tracking Style</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTrackingMode('per_person')}
                  className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
                    trackingMode === 'per_person'
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                  Per Person
                </button>
                <button
                  type="button"
                  onClick={() => setTrackingMode('group')}
                  className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
                    trackingMode === 'group'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  Group / Shared
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                {trackingMode === 'per_person'
                  ? 'Each included traveler checks off when they have bought or downloaded their own.'
                  : 'One shared Done ✓ checkbox for everyone included — optionally assign specific people responsible to book.'}
              </p>
            </div>
          )}

          {/* Optional Responsible People Picker (Group / Shared mode only) */}
          {!isVisa && trackingMode === 'group' && (
            <div className="space-y-2 rounded-xl bg-amber-50/70 border border-amber-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-amber-900">
                  Responsible to Book (Optional){responsibleIds.length > 0 ? ` · ${responsibleIds.length}` : ''}
                </label>
                {responsibleIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setResponsibleIds([])}
                    className="text-[11px] font-semibold text-amber-700 hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>
              <p className="text-[11px] text-amber-800/90">
                Leave blank if anyone can mark it done, or pick 1+ people sharing responsibility to book:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {travelers.map((t) => {
                  const active = responsibleIds.includes(t.id);
                  return (
                    <button
                      key={`resp-${t.id}`}
                      type="button"
                      onClick={() => toggleResponsible(t.id)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                        active
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-slate-600 border-amber-200 hover:border-amber-400'
                      }`}
                    >
                      {t.display_name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Who Needs This / Who Is Included */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">
                {isVisa
                  ? 'Who Needs This Visa / Card?'
                  : trackingMode === 'group'
                    ? 'Who Is Using / Included in This?'
                    : 'Who Is Included?'}
              </label>
              {appliesTo === 'selected' && (
                <div className="flex items-center gap-2 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setSelectedIds(travelers.map((t) => t.id))}
                    className="text-teal-700 hover:underline"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="text-slate-500 hover:underline"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAppliesTo('all')}
                className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
                  appliesTo === 'all'
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                All Travelers
              </button>
              <button
                type="button"
                onClick={() => setAppliesTo('selected')}
                className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
                  appliesTo === 'selected'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                Select Travelers
              </button>
            </div>

            {appliesTo === 'selected' && (
              <div className="space-y-1.5 pt-0.5">
                <p className="text-[11px] text-slate-500">
                  {trackingMode === 'group'
                    ? 'Select everyone using this booking (e.g., all 7 riders) so it stays visible for them:'
                    : "Tap to include/exclude travelers (excluded travelers won't be counted or asked to check off):"}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {travelers.map((t) => {
                    const checked = selectedIds.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleTraveler(t.id)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                          checked
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        {t.display_name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">
              {isVisa ? 'Official Portal Link (optional)' : 'Booking or E-Ticket Link (optional)'}
            </label>
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className="w-full px-3 py-2 text-base rounded-xl border border-slate-300"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Notes (optional)</label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                isVisa
                  ? 'e.g., Apply early and bring a printed copy of approval…'
                  : 'Terminal, pickup location, price, or confirmation instructions…'
              }
              className="w-full px-3 py-2 text-base rounded-xl border border-slate-300"
            />
          </div>

          {error && <p className="text-xs text-red-600 leading-relaxed">{error}</p>}

          <div className="flex gap-2 pt-1">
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
              {saving ? 'Saving…' : editingTicket ? 'Save Changes' : isVisa ? 'Add Visa / Card' : 'Add Booking'}
            </button>
          </div>

          {editingTicket && onDelete && (
            <div className="pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    const deleted = await onDelete(editingTicket);
                    if (deleted) onClose();
                  } finally {
                    setSaving(false);
                  }
                }}
                className="w-full py-2 rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-50 text-red-600 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {isVisa ? 'Delete Visa / Card' : 'Delete Booking'}
              </button>
            </div>
          )}
        </form>
    </ModalShell>
  );
}
