import { describe, expect, it } from 'vitest';
import {
  buildSummaryFromLegs,
  computeLayoverBetweenLegs,
  getFlightStatusUrl,
  normalizeFlightLegs,
  parseFlightNumbersInput,
  parseFlightRoute
} from './flightLegs';

describe('flightLegs helpers', () => {
  it('parses single and connecting flight number inputs cleanly', () => {
    expect(parseFlightNumbersInput('cx873')).toEqual(['CX873']);
    expect(parseFlightNumbersInput('TG603 / TG570')).toEqual(['TG603', 'TG570']);
    expect(parseFlightNumbersInput('TG 603, tg-570 + 3K 512')).toEqual(['TG603', 'TG570', '3K512']);
    expect(parseFlightNumbersInput('TG603 / TG603')).toEqual(['TG603']);
    expect(parseFlightNumbersInput('2027')).toEqual([]);
  });

  it('parses multi-stop routes with unicode or ascii arrows', () => {
    expect(parseFlightRoute('HKG -> BKK -> VTE')).toEqual({
      from: 'HKG',
      to: 'VTE',
      via: ['BKK']
    });
    expect(parseFlightRoute('SFO → HKG')).toEqual({
      from: 'SFO',
      to: 'HKG',
      via: []
    });
  });

  it('builds synced route, flight_no, airline, and depart/arrive summary from connecting legs', () => {
    const legs = normalizeFlightLegs([
      {
        flight_no: 'tg603',
        airline: 'Thai Airways',
        from_code: 'hkg',
        to_code: 'bkk',
        depart_label: 'Mon Jan 11 · 7:55 AM',
        arrive_label: 'Mon Jan 11 · 9:50 AM',
        depart_terminal: 'T1'
      },
      {
        flight_no: 'tg570',
        airline: 'Thai Airways',
        from_code: 'bkk',
        to_code: 'vte',
        depart_label: 'Mon Jan 11 · 11:45 AM',
        arrive_label: 'Mon Jan 11 · 1:05 PM'
      }
    ]);

    expect(buildSummaryFromLegs(legs)).toEqual({
      route: 'HKG → BKK → VTE',
      flight_no: 'TG603 / TG570',
      airline: 'Thai Airways',
      depart_label: 'Mon Jan 11 · 7:55 AM',
      arrive_label: 'Mon Jan 11 · 1:05 PM'
    });
  });

  it('computes layover duration, tight-connection flag, overnight rollovers, and airport changes', () => {
    const leg1 = {
      flight_no: 'TG603',
      airline: 'Thai Airways',
      from_code: 'HKG',
      to_code: 'BKK',
      depart_label: 'Mon Jan 11 · 7:55 AM',
      arrive_label: 'Mon Jan 11 · 9:50 AM'
    };
    const leg2 = {
      flight_no: 'TG570',
      airline: 'Thai Airways',
      from_code: 'BKK',
      to_code: 'VTE',
      depart_label: 'Mon Jan 11 · 11:45 AM',
      arrive_label: 'Mon Jan 11 · 1:05 PM'
    };

    expect(computeLayoverBetweenLegs(leg1, leg2, '2027-01-11')).toEqual({
      airportLabel: 'BKK',
      isAirportChange: false,
      minutes: 115,
      durationLabel: '1h 55m',
      isTight: false
    });

    // Tight connection (< 75 min)
    const tightNext = { ...leg2, depart_label: 'Mon Jan 11 · 10:45 AM' };
    expect(computeLayoverBetweenLegs(leg1, tightNext, '2027-01-11')).toMatchObject({
      minutes: 55,
      durationLabel: '55m',
      isTight: true
    });

    // Overnight layover across midnight
    const lateArr = { ...leg1, arrive_label: '11:15 PM' };
    const earlyDep = { ...leg2, depart_label: '1:10 AM' };
    expect(computeLayoverBetweenLegs(lateArr, earlyDep, '2027-01-11')).toMatchObject({
      minutes: 115,
      durationLabel: '1h 55m',
      isTight: false
    });

    // Airport change (BKK -> DMK)
    const airportChange = { ...leg2, from_code: 'DMK', depart_label: 'Mon Jan 11 · 1:50 PM' };
    expect(computeLayoverBetweenLegs(leg1, airportChange, '2027-01-11')).toMatchObject({
      airportLabel: 'BKK → DMK',
      isAirportChange: true,
      durationLabel: '4h'
    });
  });

  it('builds a Google flight status link for valid flight numbers', () => {
    expect(getFlightStatusUrl('TG603')).toBe('https://www.google.com/search?q=TG603%20flight%20status');
    expect(getFlightStatusUrl('')).toBeNull();
  });
});
