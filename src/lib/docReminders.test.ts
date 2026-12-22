import { describe, expect, it } from 'vitest';
import type { DocItem } from '../data/types';
import {
  buildIcsCalendar,
  getActionableDocReminders,
  getDocReminderInfo
} from './docReminders';

function makeDoc(overrides: Partial<DocItem> = {}): DocItem {
  return {
    id: 1,
    kind: 'ticket',
    city_id: 3,
    title: 'Laos–China Railway',
    due_date: '2027-01-14',
    remind_date: '2027-01-11',
    remind_time: '06:30',
    url: 'https://example.com/tickets',
    notes: 'Tickets release 3 days ahead, 6:30 AM local time; bring passport.',
    track_per_person: true,
    traveler_ids: [],
    responsible_ids: [],
    checked_by: [],
    sort_order: 1,
    created_by: 1,
    ...overrides
  };
}

describe('getDocReminderInfo & getActionableDocReminders', () => {
  it('classifies overdue, today, soon (<=3d), and scheduled urgencies', () => {
    const doc = makeDoc({ remind_date: '2027-01-11' });

    expect(getDocReminderInfo(doc, 1, '2027-01-12').urgency).toBe('overdue');
    expect(getDocReminderInfo(doc, 1, '2027-01-11').urgency).toBe('today');
    expect(getDocReminderInfo(doc, 1, '2027-01-08').urgency).toBe('soon');
    expect(getDocReminderInfo(doc, 1, '2027-01-07').urgency).toBe('scheduled');
  });

  it('respects responsible_ids for shared tasks and checked_by completion', () => {
    const sharedTask = makeDoc({
      id: 5,
      track_per_person: false,
      traveler_ids: [1, 2, 3],
      responsible_ids: [1]
    });

    // Responsible traveler (id 1) gets reminded; non-responsible rider (id 2) does not
    expect(getDocReminderInfo(sharedTask, 1, '2027-01-11').shouldRemindTraveler).toBe(true);
    expect(getDocReminderInfo(sharedTask, 2, '2027-01-11').shouldRemindTraveler).toBe(false);

    // Once checked off by anyone, no longer actionable
    const doneTask = { ...sharedTask, checked_by: [1] };
    expect(getActionableDocReminders([doneTask], 1, '2027-01-11')).toHaveLength(0);
  });

  it('orders actionable reminders most-urgent first, then by time', () => {
    const docs = [
      makeDoc({ id: 1, title: 'Soon Afternoon', remind_date: '2027-01-13', remind_time: '14:00' }),
      makeDoc({ id: 2, title: 'Overdue Visa', kind: 'visa', remind_date: '2027-01-09', remind_time: null }),
      makeDoc({ id: 3, title: 'Today Morning', remind_date: '2027-01-11', remind_time: '06:30' }),
      makeDoc({ id: 4, title: 'Today Noon', remind_date: '2027-01-11', remind_time: '12:00' }),
      makeDoc({ id: 5, title: 'Far Away', remind_date: '2027-01-25', remind_time: null })
    ];

    const actionable = getActionableDocReminders(docs, 1, '2027-01-11');
    expect(actionable.map((r) => r.doc.id)).toEqual([2, 3, 4, 1]);
  });
});

describe('buildIcsCalendar', () => {
  it('generates RFC 5545 floating-time VEVENTs with escaped text, CRLF, and 75-byte line folding', () => {
    const doc = makeDoc({
      id: 42,
      title: 'Laos–China Railway, Vientiane; VIP',
      remind_date: '2027-01-11',
      remind_time: '06:30',
      notes: 'Line 1 with a very long description that definitely exceeds seventy-five UTF-8 bytes so RFC 5545 line folding kicks in cleanly.\nLine 2'
    });

    const ics = buildIcsCalendar([doc]);
    expect(ics).not.toBeNull();
    expect(ics!).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics!).toContain('UID:asia2027-doc-42@asia-trip-app\r\n');
    expect(ics!).toContain('DTSTART:20270111T063000\r\n');
    expect(ics!).toContain('DTEND:20270111T070000\r\n');
    // Timed reminder produces -PT15M and PT0M alerts
    expect(ics!).toContain('TRIGGER:-PT15M\r\n');
    expect(ics!).toContain('TRIGGER:PT0M\r\n');
    // Escaped comma/semicolon
    expect(ics!).toContain('SUMMARY:Buy Ticket: Laos–China Railway\\, Vientiane\\; VIP');

    // Every folded line must be <= 75 UTF-8 bytes
    const encoder = new TextEncoder();
    const lines = ics!.split('\r\n').filter((l) => l.length > 0);
    for (const line of lines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });

  it('uses 9:00 AM default and 1-day-before alarm when remind_time is omitted', () => {
    const visa = makeDoc({
      id: 7,
      kind: 'visa',
      title: 'Laos eVisa',
      remind_date: '2026-12-28',
      remind_time: null
    });

    const ics = buildIcsCalendar([visa]);
    expect(ics).toContain('DTSTART:20261228T090000\r\n');
    expect(ics).toContain('TRIGGER:-P1D\r\n');
    expect(ics).toContain('SUMMARY:Visa / Card: Laos eVisa\r\n');
  });
});
