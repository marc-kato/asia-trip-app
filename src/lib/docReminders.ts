import type { DocItem } from '../data/types';
import { safeHttpUrl } from './url';

export type ReminderUrgency = 'overdue' | 'today' | 'soon' | 'scheduled' | 'none';

export interface DocReminderInfo {
  doc: DocItem;
  remindDate: string | null;
  remindTime: string | null;
  daysUntil: number | null;
  urgency: ReminderUrgency;
  appliesToTraveler: boolean;
  isDone: boolean;
  shouldRemindTraveler: boolean;
}

/** Number of days ahead of remind_date when the in-app banner & Docs badge activate. */
export const REMINDER_SOON_WINDOW_DAYS = 3;

const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function normalizeRemindTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const match = trimmed.match(/^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
  if (!match) return null;
  return `${match[1]}:${match[2]}`;
}

export function parseIsoDateUtc(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

export function diffCalendarDays(fromIso: string, toIso: string): number | null {
  const from = parseIsoDateUtc(fromIso);
  const to = parseIsoDateUtc(toIso);
  if (!from || !to) return null;
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

export function formatShortDate(isoDate: string): string {
  const dt = parseIsoDateUtc(isoDate);
  if (!dt) return isoDate;
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

export function formatReminderTime(hhmm: string | null | undefined): string | null {
  const normalized = normalizeRemindTime(hhmm);
  if (!normalized) return null;
  const [hStr, mStr] = normalized.split(':');
  const h = Number(hStr);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr} ${suffix}`;
}

export function formatReminderDateTime(dateIso: string, timeHhmm?: string | null): string {
  const datePart = formatShortDate(dateIso);
  const timePart = formatReminderTime(timeHhmm);
  return timePart ? `${datePart} · ${timePart}` : datePart;
}

export function describeReminderLeadTime(
  remindDate: string | null | undefined,
  dueDate: string | null | undefined,
  remindTime?: string | null
): string {
  if (!remindDate) {
    return 'Pick a date (and optional release time) for tickets that can only be bought a few days ahead.';
  }

  const formattedTime = formatReminderTime(remindTime);
  const timeSuffix = formattedTime
    ? ` at ${formattedTime}`
    : ' (defaults to 9:00 AM in Calendar)';

  if (dueDate) {
    const diff = diffCalendarDays(remindDate, dueDate);
    if (diff !== null) {
      if (diff > 0) {
        return `${diff} day${diff === 1 ? '' : 's'} before travel date${timeSuffix}.`;
      }
      if (diff === 0) {
        return `Same day as travel date${timeSuffix}.`;
      }
      const after = Math.abs(diff);
      return `${after} day${after === 1 ? '' : 's'} after travel date${timeSuffix} — double-check the date.`;
    }
  }

  return `Reminder set for ${formatShortDate(remindDate)}${timeSuffix}.`;
}

export function getDocReminderInfo(
  doc: DocItem,
  travelerId: number,
  todayIso: string
): DocReminderInfo {
  const tracksPerPerson = doc.track_per_person ?? true;
  const assignedIds = doc.traveler_ids ?? [];
  const responsibleIds = doc.responsible_ids ?? [];
  const appliesToAll = assignedIds.length === 0;
  const appliesToTraveler =
    appliesToAll ||
    assignedIds.includes(travelerId) ||
    responsibleIds.includes(travelerId);

  const isDone = tracksPerPerson
    ? appliesToTraveler && doc.checked_by.includes(travelerId)
    : doc.checked_by.length > 0;

  const isReminderKind = doc.kind === 'visa' || doc.kind === 'ticket';
  const remindDate = doc.remind_date ?? null;
  const remindTime = remindDate ? normalizeRemindTime(doc.remind_time) : null;

  const isResponsibleOrIncluded = tracksPerPerson
    ? appliesToTraveler
    : responsibleIds.length > 0
      ? responsibleIds.includes(travelerId)
      : appliesToTraveler;

  const shouldRemindTraveler =
    isReminderKind && Boolean(remindDate) && !isDone && isResponsibleOrIncluded;

  const daysUntil = remindDate ? diffCalendarDays(todayIso, remindDate) : null;
  let urgency: ReminderUrgency = 'none';
  if (isReminderKind && remindDate && !isDone && daysUntil !== null) {
    if (daysUntil < 0) {
      urgency = 'overdue';
    } else if (daysUntil === 0) {
      urgency = 'today';
    } else if (daysUntil <= REMINDER_SOON_WINDOW_DAYS) {
      urgency = 'soon';
    } else {
      urgency = 'scheduled';
    }
  }

  return {
    doc,
    remindDate,
    remindTime,
    daysUntil,
    urgency,
    appliesToTraveler,
    isDone,
    shouldRemindTraveler
  };
}

/**
 * Returns unchecked visas/tickets with a reminder due now, overdue, or within the
 * upcoming window for the signed-in traveler, ordered most-urgent first.
 */
export function getActionableDocReminders(
  docs: DocItem[],
  travelerId: number,
  todayIso: string
): DocReminderInfo[] {
  return docs
    .filter((d) => d.kind === 'visa' || d.kind === 'ticket')
    .map((d) => getDocReminderInfo(d, travelerId, todayIso))
    .filter(
      (info) =>
        info.shouldRemindTraveler &&
        (info.urgency === 'overdue' || info.urgency === 'today' || info.urgency === 'soon')
    )
    .sort((a, b) => {
      const da = a.daysUntil ?? 9999;
      const db = b.daysUntil ?? 9999;
      if (da !== db) return da - db;
      const ta = a.remindTime ?? '09:00';
      const tb = b.remindTime ?? '09:00';
      const tc = ta.localeCompare(tb);
      if (tc !== 0) return tc;
      return a.doc.sort_order - b.doc.sort_order || a.doc.id - b.doc.id;
    });
}

export function formatReminderBadgeText(info: DocReminderInfo): string | null {
  if (!info.remindDate || info.isDone) return null;
  const isVisa = info.doc.kind === 'visa';
  const actionVerb = isVisa ? 'Due' : 'Buy';
  const formattedTime = formatReminderTime(info.remindTime);
  const timeTag = formattedTime ? ` · ${formattedTime}` : '';

  if (info.urgency === 'overdue') {
    return `Reminder overdue · ${formatShortDate(info.remindDate)}${timeTag}`;
  }
  if (info.urgency === 'today') {
    return `${actionVerb} today${timeTag}`;
  }
  if (info.urgency === 'soon' && info.daysUntil !== null) {
    return `${actionVerb} in ${info.daysUntil} day${info.daysUntil === 1 ? '' : 's'} · ${formatShortDate(info.remindDate)}${timeTag}`;
  }
  return `Remind ${formatShortDate(info.remindDate)}${timeTag}`;
}

// ============================================================================
// RFC 5545 .ics Calendar Export (Option B)
// Uses floating local time so e.g. a 6:30 AM ticket release fires at 6:30 AM
// local time wherever the traveler is (and works completely offline once added).
// ============================================================================

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const maxBytes = 75;
  if (encoder.encode(line).length <= maxBytes) return line;

  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    const limit = chunks.length === 0 ? maxBytes : maxBytes - 1;
    if (currentBytes + chBytes > limit && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks.join('\r\n ');
}

function formatUtcTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function computeFloatingRange(dateIso: string, timeHhmm: string | null): { start: string; end: string } | null {
  const dt = parseIsoDateUtc(dateIso);
  if (!dt) return null;

  let hours = 9;
  let minutes = 0;
  if (timeHhmm && TIME_HHMM_RE.test(timeHhmm)) {
    const [h, m] = timeHhmm.split(':').map(Number);
    hours = h;
    minutes = m;
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const startDt = new Date(
    Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), hours, minutes, 0)
  );
  const endDt = new Date(startDt.getTime() + 30 * 60_000);

  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;

  return { start: fmt(startDt), end: fmt(endDt) };
}

function buildVEventLines(doc: DocItem, dtStamp: string): string[] | null {
  const targetDate = doc.remind_date || doc.due_date;
  if (!targetDate) return null;

  const remindTime = doc.remind_date ? normalizeRemindTime(doc.remind_time) : null;
  const range = computeFloatingRange(targetDate, remindTime);
  if (!range) return null;

  const prefix = doc.kind === 'visa' ? 'Visa / Card' : 'Buy Ticket';
  const summary = `${prefix}: ${doc.title}`;

  const descParts: string[] = [];
  if (doc.due_date) {
    descParts.push(
      `${doc.kind === 'visa' ? 'Target Date' : 'Travel / Pickup Date'}: ${formatShortDate(doc.due_date)}`
    );
  }
  if (doc.notes) {
    descParts.push(doc.notes);
  }
  const cleanUrl = safeHttpUrl(doc.url);
  if (cleanUrl) {
    descParts.push(`Link: ${cleanUrl}`);
  }
  descParts.push('From Asia 2027 Travel App');

  const lines: string[] = [
    'BEGIN:VEVENT',
    `UID:asia2027-doc-${doc.id}@asia-trip-app`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${range.start}`,
    `DTEND:${range.end}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descParts.join('\n\n'))}`
  ];

  if (cleanUrl) {
    lines.push(`URL:${cleanUrl}`);
  }

  // Exact time set -> 15 min heads-up + at-time alert; date-only -> 1 day before + at-time alert
  if (remindTime) {
    lines.push(
      'BEGIN:VALARM',
      'TRIGGER:-PT15M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`In 15 min: ${summary}`)}`,
      'END:VALARM',
      'BEGIN:VALARM',
      'TRIGGER:PT0M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Now: ${summary}`)}`,
      'END:VALARM'
    );
  } else {
    lines.push(
      'BEGIN:VALARM',
      'TRIGGER:PT0M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Reminder: ${summary}`)}`,
      'END:VALARM',
      'BEGIN:VALARM',
      'TRIGGER:-P1D',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Tomorrow: ${summary}`)}`,
      'END:VALARM'
    );
  }

  lines.push('END:VEVENT');
  return lines;
}

export function buildIcsCalendar(docs: DocItem[]): string | null {
  const dtStamp = formatUtcTimestamp(new Date());
  const eventLines: string[] = [];

  for (const doc of docs) {
    const lines = buildVEventLines(doc, dtStamp);
    if (lines) {
      eventLines.push(...lines);
    }
  }

  if (eventLines.length === 0) return null;

  const allLines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Asia 2027//Trip Reminders//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...eventLines,
    'END:VCALENDAR'
  ];

  return allLines.map(foldIcsLine).join('\r\n') + '\r\n';
}

function slugifyFilename(title: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || 'reminder';
}

export function downloadIcsFile(filename: string, icsContent: string): void {
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.ics') ? filename : `${filename}.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Delay revocation slightly so iOS Safari finishes handing off to Calendar
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function exportDocReminderIcs(doc: DocItem): boolean {
  const ics = buildIcsCalendar([doc]);
  if (!ics) return false;
  downloadIcsFile(`asia2027-${slugifyFilename(doc.title)}.ics`, ics);
  return true;
}

export function exportAllRemindersIcs(docs: DocItem[]): number {
  const eligible = docs.filter((d) => Boolean(d.remind_date || d.due_date));
  const ics = buildIcsCalendar(eligible);
  if (!ics) return 0;
  downloadIcsFile('asia2027-reminders.ics', ics);
  return eligible.length;
}
