import { useState, type FormEvent } from 'react';
import { CheckSquare, Ticket, Users, X } from 'lucide-react';
import type { DocItem } from '../data/types';

export interface TicketFormInput {
  title: string;
  due_date: string | null;
  url: string | null;
  notes: string | null;
  track_per_person: boolean;
}

interface TicketModalProps {
  editingTicket: DocItem | null;
  onClose: () => void;
  onSave: (input: TicketFormInput, editingId: number | null) => Promise<string | null>;
}

export function TicketModal({ editingTicket, onClose, onSave }: TicketModalProps) {
  const [title, setTitle] = useState(editingTicket?.title ?? '');
  const [dueDate, setDueDate] = useState(editingTicket?.due_date ?? '');
  const [url, setUrl] = useState(editingTicket?.url ?? '');
  const [notes, setNotes] = useState(editingTicket?.notes ?? '');
  const [trackPerPerson, setTrackPerPerson] = useState<boolean>(editingTicket?.track_per_person ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError('Enter a ticket or pass name.');
      return;
    }

    let normalizedUrl = url.trim();
    if (normalizedUrl && !/^https?:\/\//i.test(normalizedUrl)) {
      normalizedUrl = `https://${normalizedUrl}`;
    }

    setSaving(true);
    setError(null);
    const err = await onSave(
      {
        title: title.trim(),
        due_date: dueDate.trim() || null,
        url: normalizedUrl || null,
        notes: notes.trim() || null,
        track_per_person: trackPerPerson
      },
      editingTicket?.id ?? null
    );
    setSaving(false);
    if (err) {
      setError(err);
    } else {
      onClose();
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Ticket className="w-4 h-4 text-teal-700" />
            <h2 className="text-base font-bold text-slate-900">
              {editingTicket ? 'Edit Ticket / Pass' : 'Add Ticket / Pass'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ticket modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Ticket or Pass Name *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Hong Kong → Macau Bus Ticket (HZMB)"
              className="w-full px-3 py-2 text-base rounded-xl border border-slate-300"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Travel / Ticket Date (optional)</label>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full px-3 py-2 text-base rounded-xl border border-slate-300"
            />
          </div>

          {/* Per-person check-off vs Group ticket */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Tracking Style</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTrackPerPerson(true)}
                className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
                  trackPerPerson
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                Track Per Person
              </button>
              <button
                type="button"
                onClick={() => setTrackPerPerson(false)}
                className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
                  !trackPerPerson
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                Group Info Only
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              {trackPerPerson
                ? 'Each traveler can check off when they have bought or downloaded their ticket.'
                : 'Displays booking info & link for everyone without individual checkboxes.'}
            </p>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">Booking or E-Ticket Link (optional)</label>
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
              placeholder="Terminal, pickup location, price, or confirmation instructions…"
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
              className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving…' : editingTicket ? 'Save Changes' : 'Add Ticket'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
