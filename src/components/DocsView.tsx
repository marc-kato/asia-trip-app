import { useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCheck2,
  Pencil,
  Plus,
  ShoppingBag,
  Ticket,
  Trash2,
  User
} from 'lucide-react';
import type { DocItem, Traveler } from '../data/types';
import {
  exportAllRemindersIcs,
  exportDocReminderIcs,
  formatReminderBadgeText,
  formatShortDate,
  getDocReminderInfo,
  type DocReminderInfo
} from '../lib/docReminders';
import { safeHttpUrl } from '../lib/url';
import { TicketModal, type TicketFormInput } from './TicketModal';

type DocsSectionTab = 'prep' | 'shopping';

interface DocsViewProps {
  docs: DocItem[];
  travelers: Traveler[];
  currentTraveler: Traveler;
  todayIso: string;
  onNotify?: (message: string) => void;
  onToggleDoc: (doc: DocItem, targetTravelerId: number) => Promise<void>;
  onSaveTicket: (input: TicketFormInput, editingId: number | null) => Promise<string | null>;
  onDeleteTicket: (doc: DocItem) => Promise<void>;
  onAddShopping: (title: string, targetTravelerId: number) => Promise<void>;
  onDeleteShopping: (doc: DocItem) => Promise<void>;
}

function getReminderPillClasses(info: DocReminderInfo): string {
  if (info.urgency === 'overdue') {
    return 'bg-red-50 text-red-700 border-red-200';
  }
  if (info.urgency === 'today') {
    return 'bg-amber-100 text-amber-900 border-amber-300';
  }
  if (info.urgency === 'soon') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-teal-50 text-teal-800 border-teal-200';
}

export function DocsView({
  docs,
  travelers,
  currentTraveler,
  todayIso,
  onNotify,
  onToggleDoc,
  onSaveTicket,
  onDeleteTicket,
  onAddShopping,
  onDeleteShopping
}: DocsViewProps) {
  const [sectionTab, setSectionTab] = useState<DocsSectionTab>('prep');
  const [selectedTravelerId, setSelectedTravelerId] = useState<number>(currentTraveler.id);
  const [newItem, setNewItem] = useState('');
  const [adding, setAdding] = useState(false);
  const [ticketModalOpen, setTicketModalOpen] = useState(false);
  const [modalKind, setModalKind] = useState<'visa' | 'ticket'>('ticket');
  const [editingTicket, setEditingTicket] = useState<DocItem | null>(null);
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'done'>('all');
  const [showCompletedVisas, setShowCompletedVisas] = useState(false);

  // Keep default synced if signed-in traveler changes (e.g. Preview Mode switcher)
  useEffect(() => {
    setSelectedTravelerId(currentTraveler.id);
  }, [currentTraveler.id]);

  const selectedTraveler = travelers.find((t) => t.id === selectedTravelerId) ?? currentTraveler;
  const isOwnList = selectedTraveler.id === currentTraveler.id;
  const canEditSelectedShopping = isOwnList || currentTraveler.role === 'admin';
  const canEditSelectedVisas = isOwnList || currentTraveler.role === 'admin';
  const canManageTickets = currentTraveler.role === 'admin' || currentTraveler.role === 'editor';

  const visas = docs.filter((d) => d.kind === 'visa');
  const applicableVisas = visas.filter((d) => {
    const assigned = d.traveler_ids ?? [];
    return assigned.length === 0 || assigned.includes(selectedTraveler.id);
  });
  const openVisaCount = applicableVisas.filter((d) => !d.checked_by.includes(selectedTraveler.id)).length;
  const allVisasDoneForSelected = applicableVisas.length > 0 && openVisaCount === 0;
  const visasCollapsed = allVisasDoneForSelected && !showCompletedVisas;

  const tickets = docs
    .filter((d) => d.kind === 'ticket')
    .sort((a, b) => {
      if (a.due_date && b.due_date) {
        const cmp = a.due_date.localeCompare(b.due_date);
        if (cmp !== 0) return cmp;
      } else if (a.due_date) {
        return -1;
      } else if (b.due_date) {
        return 1;
      }
      return a.sort_order - b.sort_order || a.id - b.id;
    });

  function getTicketState(doc: DocItem) {
    const tracksPerPerson = doc.track_per_person ?? true;
    const responsibleIds = doc.responsible_ids ?? [];
    const assignedIds = doc.traveler_ids ?? [];
    const appliesToAll = assignedIds.length === 0;
    const appliesToSelected =
      appliesToAll ||
      assignedIds.includes(selectedTraveler.id) ||
      responsibleIds.includes(selectedTraveler.id);
    const isDone = tracksPerPerson
      ? appliesToSelected && doc.checked_by.includes(selectedTraveler.id)
      : doc.checked_by.length > 0;
    return { appliesToSelected, isDone };
  }

  const openTicketCount = tickets.filter((d) => {
    const s = getTicketState(d);
    return s.appliesToSelected && !s.isDone;
  }).length;
  const doneTicketCount = tickets.filter((d) => {
    const s = getTicketState(d);
    return s.appliesToSelected && s.isDone;
  }).length;
  const filteredTickets = tickets.filter((d) => {
    if (ticketFilter === 'all') return true;
    const s = getTicketState(d);
    if (!s.appliesToSelected) return false;
    return ticketFilter === 'done' ? s.isDone : !s.isDone;
  });

  const exportableReminders = [...visas, ...tickets].filter((doc) => {
    const info = getDocReminderInfo(doc, selectedTraveler.id, todayIso);
    return info.shouldRemindTraveler && Boolean(info.remindDate);
  });
  const urgentReminderCount = exportableReminders.filter((doc) => {
    const info = getDocReminderInfo(doc, selectedTraveler.id, todayIso);
    return info.urgency === 'overdue' || info.urgency === 'today' || info.urgency === 'soon';
  }).length;

  const shopping = docs.filter((d) => d.kind === 'shopping' && d.created_by === selectedTraveler.id);
  const openShoppingCount = shopping.filter((item) => !item.checked_by.includes(selectedTraveler.id)).length;
  const totalOpenPrepCount = openVisaCount + openTicketCount;
  const travelerById = new Map(travelers.map((t) => [t.id, t.display_name]));
  const totalWithEmail = travelers.filter((t) => Boolean(t.email)).length || travelers.length;

  function handleExportSingleIcs(doc: DocItem) {
    if (exportDocReminderIcs(doc)) {
      onNotify?.(`Calendar reminder downloaded for "${doc.title}". Open the .ics file to save to your calendar.`);
    }
  }

  function handleExportAllIcs() {
    const count = exportAllRemindersIcs(exportableReminders);
    if (count > 0) {
      onNotify?.(
        `Exported ${count} calendar reminder${count === 1 ? '' : 's'} (.ics). Open the file to add them to your calendar.`
      );
    }
  }

  async function handleAddShopping(e: FormEvent) {
    e.preventDefault();
    if (!newItem.trim() || !canEditSelectedShopping) return;
    setAdding(true);
    try {
      await onAddShopping(newItem.trim(), selectedTraveler.id);
      setNewItem('');
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="space-y-4 pb-24">
      {/* Header Control Card: Person Switcher + Section Sub-Tabs */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5 shadow-2xs">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <User className="w-4 h-4 text-teal-700 shrink-0" />
            <span>Checklists for</span>
          </div>
          <select
            aria-label="Select traveler for Visas and What to Buy"
            value={selectedTraveler.id}
            onChange={(e) => setSelectedTravelerId(Number(e.target.value))}
            className="text-xs rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-800"
          >
            {travelers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.display_name}
                {t.id === currentTraveler.id ? ' (You)' : ''}
              </option>
            ))}
          </select>
        </div>

        <div
          role="tablist"
          aria-label="Docs sections"
          className="grid grid-cols-2 rounded-xl bg-slate-200/70 p-0.5 text-xs font-semibold"
        >
          <button
            type="button"
            role="tab"
            aria-selected={sectionTab === 'prep'}
            onClick={() => setSectionTab('prep')}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg transition ${
              sectionTab === 'prep' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-600'
            }`}
          >
            <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
            <span>Visas &amp; Tickets</span>
            {totalOpenPrepCount > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none font-bold ${
                  sectionTab === 'prep'
                    ? 'bg-teal-100 text-teal-800'
                    : 'bg-slate-300/80 text-slate-700'
                }`}
              >
                {totalOpenPrepCount}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sectionTab === 'shopping'}
            onClick={() => setSectionTab('shopping')}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg transition ${
              sectionTab === 'shopping' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-600'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
            <span>Shopping</span>
            {openShoppingCount > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none font-bold ${
                  sectionTab === 'shopping'
                    ? 'bg-teal-100 text-teal-800'
                    : 'bg-slate-300/80 text-slate-700'
                }`}
              >
                {openShoppingCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Visas & Tickets Tab */}
      {sectionTab === 'prep' && (
        <>
          {/* Calendar Reminders Summary & 1-Tap Bulk .ics Export */}
          {exportableReminders.length > 0 && (
            <div className="bg-teal-50/70 border border-teal-200 rounded-2xl px-3.5 py-3 flex items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-start gap-2.5 min-w-0">
                <Bell className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-teal-950">
                    {exportableReminders.length} open reminder{exportableReminders.length === 1 ? '' : 's'}
                    {urgentReminderCount > 0 ? ` · ${urgentReminderCount} due soon` : ''}
                  </div>
                  <p className="text-[11px] text-teal-800 leading-snug">
                    Save to Apple or Google Calendar for offline phone alerts.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleExportAllIcs}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold shrink-0 transition"
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                Export All
              </button>
            </div>
          )}

          {/* Visas & Digital Cards */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <FileCheck2 className="w-4 h-4 text-teal-700" />
                Visas &amp; Entry Cards ({selectedTraveler.display_name})
              </h2>
              <div className="flex items-center gap-1.5">
                {!canEditSelectedVisas && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 font-medium">
                    View only
                  </span>
                )}
                {canManageTickets && (
                  <button
                    type="button"
                    onClick={() => {
                      setModalKind('visa');
                      setEditingTicket(null);
                      setTicketModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Visa
                  </button>
                )}
              </div>
            </div>

            {visasCollapsed ? (
              <button
                type="button"
                onClick={() => setShowCompletedVisas(true)}
                className="w-full bg-emerald-50/70 border border-emerald-200 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-emerald-50 transition shadow-2xs"
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-800 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="truncate">
                    All {applicableVisas.length} visa{applicableVisas.length === 1 ? '' : 's'} &amp; entry cards completed for {selectedTraveler.display_name}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 shrink-0">
                  Show
                  <ChevronDown className="w-3.5 h-3.5" />
                </span>
              </button>
            ) : (
              <>
                {allVisasDoneForSelected && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowCompletedVisas(false)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-teal-700"
                    >
                      Collapse completed visas
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-2xs">
                  {visas.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500 text-center space-y-1">
                      <p>No visas or entry cards added yet.</p>
                      {canManageTickets && (
                        <p className="text-[11px] text-slate-400">
                          Tap <strong>+ Add Visa</strong> to track eVisas or digital arrival/departure cards.
                        </p>
                      )}
                    </div>
                  ) : (
            visas.map((doc) => {
              const assignedIds = doc.traveler_ids ?? [];
              const appliesToAll = assignedIds.length === 0;
              const appliesToSelected = appliesToAll || assignedIds.includes(selectedTraveler.id);
              const assignedNames = assignedIds
                .map((id) => travelerById.get(id))
                .filter(Boolean) as string[];
              const relevantCheckedIds = appliesToAll
                ? doc.checked_by
                : doc.checked_by.filter((id) => assignedIds.includes(id));
              const done = appliesToSelected && doc.checked_by.includes(selectedTraveler.id);
              const completedNames = relevantCheckedIds
                .map((id) => travelerById.get(id))
                .filter(Boolean) as string[];
              const requiredTotal = appliesToAll
                ? Math.max(totalWithEmail, completedNames.length)
                : assignedIds.length;
              const reminderInfo = getDocReminderInfo(doc, selectedTraveler.id, todayIso);
              const reminderBadge = formatReminderBadgeText(reminderInfo);
              const canExportCalendar = !done && appliesToSelected && Boolean(doc.remind_date || doc.due_date);
              return (
                <div
                  key={doc.id}
                  className={`p-3.5 flex items-start gap-3 ${!appliesToSelected ? 'bg-slate-50/70' : ''}`}
                >
                  {appliesToSelected && (
                    <input
                      type="checkbox"
                      aria-label={`Mark ${doc.title} completed for ${selectedTraveler.display_name}`}
                      checked={done}
                      disabled={!canEditSelectedVisas}
                      onChange={() => onToggleDoc(doc, selectedTraveler.id)}
                      className="mt-1 h-4 w-4 accent-teal-700 rounded cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div
                        className={`text-sm font-semibold ${
                          done
                            ? 'line-through text-slate-400'
                            : !appliesToSelected
                              ? 'text-slate-500'
                              : 'text-slate-900'
                        }`}
                      >
                        {doc.title}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {!appliesToSelected ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 font-medium">
                            Not needed
                          </span>
                        ) : (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
                            {completedNames.length}/{requiredTotal} done
                          </span>
                        )}
                        {canManageTickets && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setModalKind('visa');
                                setEditingTicket(doc);
                                setTicketModalOpen(true);
                              }}
                              aria-label={`Edit ${doc.title}`}
                              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteTicket(doc)}
                              aria-label={`Delete ${doc.title}`}
                              className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {reminderBadge && appliesToSelected && (
                      <div className="pt-0.5">
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${getReminderPillClasses(reminderInfo)}`}
                        >
                          <Bell className="w-3 h-3 shrink-0" />
                          {reminderBadge}
                        </span>
                      </div>
                    )}
                    {!appliesToAll && assignedNames.length > 0 && (
                      <div className="text-[11px] text-indigo-700 font-medium">
                        For: {assignedNames.join(', ')}
                      </div>
                    )}
                    {completedNames.length > 0 && (
                      <div className="text-[11px] text-emerald-700 font-medium">
                        Completed: {completedNames.join(', ')}
                      </div>
                    )}
                    {doc.due_date && (
                      <div className="text-xs font-medium text-amber-700">Target date: {formatShortDate(doc.due_date)}</div>
                    )}
                    {doc.notes && <p className="text-xs text-slate-500 leading-relaxed">{doc.notes}</p>}
                    {(safeHttpUrl(doc.url) || canExportCalendar) && (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        {safeHttpUrl(doc.url) && (
                          <a
                            href={safeHttpUrl(doc.url)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                          >
                            Open Official Portal
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {canExportCalendar && (
                          <button
                            type="button"
                            onClick={() => handleExportSingleIcs(doc)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-semibold transition"
                          >
                            <CalendarPlus className="w-3 h-3 shrink-0" />
                            Add to Calendar
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
                  )}
                </div>
              </>
            )}
          </section>

      {/* Tickets, Passes & Rentals (Bus, Ferry, Train, Attractions, Car Rentals) */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Ticket className="w-4 h-4 text-teal-700 shrink-0" />
            Tickets, Passes &amp; Rentals
          </h2>
          {canManageTickets && (
            <button
              type="button"
              onClick={() => {
                setModalKind('ticket');
                setEditingTicket(null);
                setTicketModalOpen(true);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold shrink-0 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          )}
        </div>

        {tickets.length > 0 && (
          <div className="flex items-center gap-1.5">
            {(
              [
                ['all', `All (${tickets.length})`],
                ['open', `Open (${openTicketCount})`],
                ['done', `Done (${doneTicketCount})`]
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setTicketFilter(val)}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border transition whitespace-nowrap ${
                  ticketFilter === val
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-2xs">
          {tickets.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 text-center space-y-1">
              <p>No tickets, passes, or rentals added yet.</p>
              {canManageTickets && (
                <p className="text-[11px] text-slate-400">
                  Tap <strong>+ Add</strong> for bus, ferry, train, attraction passes, or car rentals.
                </p>
              )}
            </div>
          ) : filteredTickets.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 text-center">
              {ticketFilter === 'open'
                ? 'No open items — all caught up!'
                : 'No completed items yet.'}
            </div>
          ) : (
            filteredTickets.map((doc) => {
              const tracksPerPerson = doc.track_per_person ?? true;
              const responsibleIds = doc.responsible_ids ?? [];
              const isSharedTask = !tracksPerPerson && responsibleIds.length > 0;
              const isGroupBooking = !tracksPerPerson && !isSharedTask;
              const isSingleGroupCheck = !tracksPerPerson;
              const assignedIds = doc.traveler_ids ?? [];
              const appliesToAll = assignedIds.length === 0;
              const appliesToSelected =
                appliesToAll ||
                assignedIds.includes(selectedTraveler.id) ||
                responsibleIds.includes(selectedTraveler.id);
              const assignedNames = assignedIds
                .map((id) => travelerById.get(id))
                .filter(Boolean) as string[];
              const responsibleNames = responsibleIds
                .map((id) => travelerById.get(id))
                .filter(Boolean) as string[];
              const relevantCheckedIds = appliesToAll
                ? doc.checked_by
                : doc.checked_by.filter((id) => assignedIds.includes(id));
              const done = tracksPerPerson && appliesToSelected && doc.checked_by.includes(selectedTraveler.id);
              const groupDone = isSingleGroupCheck && doc.checked_by.length > 0;
              const itemDone = done || groupDone;
              const doneByNames = isSingleGroupCheck
                ? (doc.checked_by.map((id) => travelerById.get(id)).filter(Boolean) as string[])
                : [];
              const canToggleSingleGroup = isSharedTask
                ? responsibleIds.includes(currentTraveler.id) || currentTraveler.role === 'admin'
                : isGroupBooking && canManageTickets && appliesToSelected;
              const completedNames = relevantCheckedIds
                .map((id) => travelerById.get(id))
                .filter(Boolean) as string[];
              const requiredTotal = appliesToAll
                ? Math.max(totalWithEmail, completedNames.length)
                : assignedIds.length;
              const reminderInfo = getDocReminderInfo(doc, selectedTraveler.id, todayIso);
              const reminderBadge = formatReminderBadgeText(reminderInfo);
              const canExportCalendar = !itemDone && appliesToSelected && Boolean(doc.remind_date || doc.due_date);
              return (
                <div
                  key={doc.id}
                  className={`p-3.5 flex items-start gap-3 ${!appliesToSelected ? 'bg-slate-50/70' : ''}`}
                >
                  {isSingleGroupCheck && canToggleSingleGroup && (
                    <input
                      type="checkbox"
                      checked={groupDone}
                      onChange={() => onToggleDoc(doc, currentTraveler.id)}
                      aria-label={groupDone ? `Mark ${doc.title} as not done` : `Mark ${doc.title} as done`}
                      title={groupDone ? 'Mark as not done' : 'Mark as done for everyone'}
                      className="mt-1 h-4 w-4 accent-emerald-600 rounded cursor-pointer shrink-0"
                    />
                  )}
                  {tracksPerPerson && appliesToSelected && (
                    <input
                      type="checkbox"
                      aria-label={`Mark ${doc.title} completed for ${selectedTraveler.display_name}`}
                      checked={done}
                      disabled={!canEditSelectedVisas}
                      onChange={() => onToggleDoc(doc, selectedTraveler.id)}
                      className="mt-1 h-4 w-4 accent-teal-700 rounded cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div
                        className={`text-sm font-semibold ${
                          itemDone
                            ? 'line-through text-slate-400'
                            : !appliesToSelected
                              ? 'text-slate-500'
                              : 'text-slate-900'
                        }`}
                      >
                        {doc.title}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {!appliesToSelected ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 font-medium">
                            Not needed
                          </span>
                        ) : isSingleGroupCheck ? (
                          groupDone ? (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                              Done ✓
                            </span>
                          ) : isSharedTask ? (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                              Pending
                            </span>
                          ) : (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-semibold">
                              Group booking
                            </span>
                          )
                        ) : done ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                            Done ✓ · {completedNames.length}/{requiredTotal}
                          </span>
                        ) : (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
                            {completedNames.length}/{requiredTotal} done
                          </span>
                        )}
                        {canManageTickets && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setModalKind('ticket');
                                setEditingTicket(doc);
                                setTicketModalOpen(true);
                              }}
                              aria-label={`Edit ${doc.title}`}
                              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteTicket(doc)}
                              aria-label={`Delete ${doc.title}`}
                              className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {reminderBadge && appliesToSelected && (
                      <div className="pt-0.5">
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${getReminderPillClasses(reminderInfo)}`}
                        >
                          <Bell className="w-3 h-3 shrink-0" />
                          {reminderBadge}
                        </span>
                      </div>
                    )}
                    {isSharedTask && responsibleNames.length > 0 && (
                      <div className="text-[11px] text-amber-800 font-medium">
                        Responsible: {responsibleNames.join(', ')}
                      </div>
                    )}
                    {isSingleGroupCheck && groupDone && doneByNames.length > 0 && (
                      <div className="text-[11px] text-emerald-700 font-medium">
                        Done by {doneByNames.join(', ')}
                      </div>
                    )}
                    {!appliesToAll && assignedNames.length > 0 && (
                      <div className="text-[11px] text-indigo-700 font-medium">
                        {isSingleGroupCheck ? `For (${assignedNames.length}): ` : 'For: '}
                        {assignedNames.join(', ')}
                      </div>
                    )}
                    {tracksPerPerson && completedNames.length > 0 && (
                      <div className="text-[11px] text-emerald-700 font-medium">
                        Completed: {completedNames.join(', ')}
                      </div>
                    )}
                    {doc.due_date && (
                      <div className="text-xs font-medium text-amber-700">
                        Date: {formatShortDate(doc.due_date)}
                      </div>
                    )}
                    {doc.notes && (
                      <p className="text-xs text-slate-500 leading-relaxed whitespace-pre-line">{doc.notes}</p>
                    )}
                    {(safeHttpUrl(doc.url) || canExportCalendar) && (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        {safeHttpUrl(doc.url) && (
                          <a
                            href={safeHttpUrl(doc.url)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                          >
                            Open Booking / Ticket Link
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {canExportCalendar && (
                          <button
                            type="button"
                            onClick={() => handleExportSingleIcs(doc)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-semibold transition"
                          >
                            <CalendarPlus className="w-3 h-3 shrink-0" />
                            Add to Calendar
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
        </>
      )}

      {/* Personal Shopping List (Switchable by Person) */}
      {sectionTab === 'shopping' && (
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <ShoppingBag className="w-4 h-4 text-teal-700" />
            What to Buy ({selectedTraveler.display_name})
          </h2>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-medium">
            {isOwnList ? 'Your list' : canEditSelectedShopping ? 'Admin edit' : 'View only'}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-2xs">
          {shopping.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 text-center">
              {isOwnList
                ? 'Your shopping list is empty. Add souvenirs or items you want to pick up below.'
                : `${selectedTraveler.display_name} hasn't added any items yet.`}
            </div>
          ) : (
            shopping.map((item) => {
              const done = item.checked_by.includes(selectedTraveler.id);
              return (
                <div key={item.id} className="flex items-center justify-between gap-2 px-4 py-3 text-sm">
                  <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={done}
                      disabled={!canEditSelectedShopping}
                      onChange={() => onToggleDoc(item, selectedTraveler.id)}
                      className="h-4 w-4 accent-teal-700 rounded shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                    <span className={done ? 'line-through text-slate-400 truncate' : 'text-slate-800 font-medium truncate'}>
                      {item.title}
                    </span>
                  </label>
                  {canEditSelectedShopping && (
                    <button
                      type="button"
                      onClick={() => onDeleteShopping(item)}
                      aria-label={`Remove ${item.title}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })
          )}
          {canEditSelectedShopping && (
            <form onSubmit={handleAddShopping} className="p-3 flex gap-2 bg-slate-50">
              <input
                type="text"
                aria-label={`Add item to ${isOwnList ? 'your' : `${selectedTraveler.display_name}'s`} shopping list`}
                value={newItem}
                onChange={(e) => setNewItem(e.target.value)}
                placeholder={`Add item to ${isOwnList ? 'your' : `${selectedTraveler.display_name}'s`} list…`}
                className="flex-1 px-3 py-2 text-base sm:text-xs rounded-xl border border-slate-300 bg-white"
              />
              <button
                type="submit"
                disabled={adding || !newItem.trim()}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition disabled:bg-slate-200 disabled:text-slate-600 disabled:cursor-not-allowed"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </form>
          )}
        </div>
      </section>
      )}

      {ticketModalOpen && (
        <TicketModal
          kind={modalKind}
          travelers={travelers}
          editingTicket={editingTicket}
          onClose={() => {
            setTicketModalOpen(false);
            setEditingTicket(null);
          }}
          onSave={onSaveTicket}
        />
      )}
    </div>
  );
}
