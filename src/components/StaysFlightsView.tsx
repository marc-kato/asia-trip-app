import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Building2, Check, Copy, ExternalLink, Luggage, Pencil, Plane, Plus, Trash2, X } from 'lucide-react';
import type { City, Flight, FlightSeat, Stay, Traveler } from '../data/types';
import { compareFlights } from '../lib/itinerarySort';
import type { NewFlightInput, NewStayInput } from '../lib/tripService';
import type { PlaceResult } from '../lib/placeSearch';
import { ModalShell } from './ModalShell';
import { PlaceSearchBox } from './PlaceSearchBox';

interface StaysFlightsViewProps {
  city: City;
  stays: Stay[];
  flights: Flight[];
  travelers: Traveler[];
  onSaveStay: (input: NewStayInput, editingId: number | null) => Promise<string | null>;
  onSaveFlight: (input: NewFlightInput, editingId: number | null) => Promise<string | null>;
}

export function StaysFlightsView({ city, stays, flights, travelers, onSaveStay, onSaveFlight }: StaysFlightsViewProps) {
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStay, setEditingStay] = useState<Stay | null>(null);

  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [stayLat, setStayLat] = useState<number | null>(null);
  const [stayLng, setStayLng] = useState<number | null>(null);
  const [checkIn, setCheckIn] = useState(city.start_date);
  const [checkOut, setCheckOut] = useState(city.end_date);
  const [notes, setNotes] = useState('');
  const [guestIds, setGuestIds] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [stayError, setStayError] = useState<string | null>(null);

  // Flight editor modal state
  const [flightModalOpen, setFlightModalOpen] = useState(false);
  const [editingFlight, setEditingFlight] = useState<Flight | null>(null);
  const [fRoute, setFRoute] = useState('');
  const [fDate, setFDate] = useState('2027-01-04');
  const [fAirline, setFAirline] = useState('');
  const [fNo, setFNo] = useState('');
  const [fDepart, setFDepart] = useState('');
  const [fArrive, setFArrive] = useState('');
  const [fBaggage, setFBaggage] = useState('');
  const [fNotes, setFNotes] = useState('');
  const [fSeats, setFSeats] = useState<FlightSeat[]>([]);
  const [savingFlight, setSavingFlight] = useState(false);
  const [flightError, setFlightError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const travelerById = new Map(travelers.map((t) => [t.id, t]));
  const cityStays = stays.filter((s) => s.city_id === city.id);
  const sortedFlights = [...flights].sort(compareFlights);

  function openAddFlight() {
    setEditingFlight(null);
    setFRoute('');
    setFDate(city.start_date);
    setFAirline('');
    setFNo('');
    setFDepart('');
    setFArrive('');
    setFBaggage('');
    setFNotes('');
    setFSeats([]);
    setFlightError(null);
    setFlightModalOpen(true);
  }

  function openEditFlight(f: Flight) {
    setEditingFlight(f);
    setFRoute(f.route);
    setFDate(f.flight_date);
    setFAirline(f.airline);
    setFNo(f.flight_no ?? '');
    setFDepart(f.depart_label);
    setFArrive(f.arrive_label);
    setFBaggage(f.baggage_note ?? '');
    setFNotes(f.notes ?? '');
    setFSeats(f.seats.map((s) => ({ ...s })));
    setFlightError(null);
    setFlightModalOpen(true);
  }

  async function handleSubmitFlight(e: FormEvent) {
    e.preventDefault();
    setFlightError(null);
    if (!fRoute.trim() || !fAirline.trim() || !fDate.trim()) {
      setFlightError('Route, date, and airline are required.');
      return;
    }
    setSavingFlight(true);
    try {
      const cleanedSeats = fSeats
        .map((s) => ({ name: s.name.trim(), seat: s.seat.trim() || 'TBD' }))
        .filter((s) => s.name.length > 0);
      const nextDepart = fDepart.trim() || fDate;
      const timingChanged =
        !editingFlight ||
        editingFlight.flight_date !== fDate ||
        editingFlight.depart_label.trim() !== nextDepart;
      const err = await onSaveFlight(
        {
          route: fRoute.trim(),
          flight_date: fDate,
          airline: fAirline.trim(),
          flight_no: fNo.trim() || null,
          depart_label: nextDepart,
          arrive_label: fArrive.trim() || 'TBD',
          seats: cleanedSeats,
          baggage_note: fBaggage.trim() || null,
          notes: fNotes.trim() || null,
          sort_order: timingChanged ? 0 : editingFlight.sort_order
        },
        editingFlight?.id ?? null
      );
      if (err) {
        setFlightError(err);
        return;
      }
      setFlightModalOpen(false);
    } catch {
      setFlightError('Could not save flight. Please try again.');
    } finally {
      setSavingFlight(false);
    }
  }

  function openAddStay() {
    setEditingStay(null);
    setName('');
    setAddress('');
    setStayLat(null);
    setStayLng(null);
    setCheckIn(city.start_date);
    setCheckOut(city.end_date);
    setNotes('');
    setGuestIds([]);
    setStayError(null);
    setModalOpen(true);
  }

  function openEditStay(stay: Stay) {
    setEditingStay(stay);
    setName(stay.name);
    setAddress(stay.address ?? '');
    setStayLat(stay.lat);
    setStayLng(stay.lng);
    setCheckIn(stay.check_in);
    setCheckOut(stay.check_out);
    setNotes(stay.notes ?? '');
    setGuestIds(stay.traveler_ids);
    setStayError(null);
    setModalOpen(true);
  }

  function handleSelectStayPlace(place: PlaceResult) {
    setAddress(place.address);
    setStayLat(place.lat);
    setStayLng(place.lng);
    if (!name.trim()) {
      setName(place.name);
    }
  }

  async function handleCopyAddress(stay: Stay) {
    if (!stay.address) return;
    try {
      await navigator.clipboard.writeText(stay.address);
      setCopiedId(stay.id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(null);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  function toggleGuest(id: number) {
    setGuestIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmitStay(e: FormEvent) {
    e.preventDefault();
    setStayError(null);
    if (!name.trim()) {
      setStayError('Hotel or Airbnb name is required.');
      return;
    }
    if (!checkIn || !checkOut) {
      setStayError('Both check-in and check-out dates are required.');
      return;
    }
    if (checkOut < checkIn) {
      setStayError('Check-out date must be on or after check-in date.');
      return;
    }
    setSaving(true);
    try {
      const err = await onSaveStay(
        {
          city_id: editingStay?.city_id ?? city.id,
          name: name.trim(),
          address: address.trim() || null,
          lat: stayLat,
          lng: stayLng,
          check_in: checkIn,
          check_out: checkOut,
          traveler_ids: guestIds,
          notes: notes.trim() || null
        },
        editingStay?.id ?? null
      );
      if (err) {
        setStayError(err);
        return;
      }
      setModalOpen(false);
    } catch {
      setStayError('Could not save stay. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5 pb-20">
      {/* Hotels / Stays Section */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-teal-700 shrink-0" />
            {city.name} Hotels &amp; Stays
          </h2>
          <button
            type="button"
            onClick={openAddStay}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold shrink-0 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Stay
          </button>
        </div>

        {cityStays.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 text-center text-xs text-slate-500">
            No hotels listed in {city.name} yet.
          </div>
        ) : (
          cityStays.map((stay) => (
            <article key={stay.id} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 shadow-2xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{stay.name}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {stay.check_in} → {stay.check_out}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openEditStay(stay)}
                  aria-label="Edit stay"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <Pencil className="w-4 h-4" />
                </button>
              </div>

              {stay.address && <p className="text-xs text-slate-600">{stay.address}</p>}

              <div className="flex flex-wrap gap-1.5">
                {stay.traveler_ids.map((tid) => {
                  const t = travelerById.get(tid);
                  if (!t) return null;
                  return (
                    <span
                      key={tid}
                      className="text-[11px] px-2.5 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-100 font-medium"
                    >
                      {t.display_name}
                    </span>
                  );
                })}
              </div>

              {stay.notes && <p className="text-xs text-slate-500">{stay.notes}</p>}

              <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                {stay.address && (
                  <button
                    type="button"
                    onClick={() => handleCopyAddress(stay)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 px-2.5 py-1 rounded-lg bg-slate-100"
                  >
                    {copiedId === stay.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedId === stay.id ? 'Copied' : 'Copy Address'}
                  </button>
                )}
                {stay.lat !== null && stay.lng !== null && (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${stay.lat},${stay.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 px-2.5 py-1 rounded-lg bg-teal-50"
                  >
                    Open in Maps
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </article>
          ))
        )}
      </section>

      {/* Flights Section */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Plane className="w-4 h-4 text-teal-700 shrink-0" />
            Group Flights &amp; Seats
          </h2>
          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium">
              <Luggage className="w-3 h-3" />
              7 kg limit
            </span>
            <button
              type="button"
              onClick={openAddFlight}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold shrink-0 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </div>
        </div>

        {sortedFlights.map((f) => (
          <article key={f.id} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">{f.route}</h3>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium text-slate-500">{f.flight_date}</span>
                <button
                  type="button"
                  onClick={() => openEditFlight(f)}
                  aria-label={`Edit flight ${f.route}`}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="text-xs font-semibold text-teal-800">
              {f.airline} {f.flight_no ? `· ${f.flight_no}` : ''}
            </div>
            <div className="text-xs text-slate-600">
              {f.depart_label} → {f.arrive_label}
            </div>
            {f.baggage_note && (
              <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-2.5 py-1">
                {f.baggage_note}
              </div>
            )}
            {f.seats.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {f.seats.map((s, seatIdx) => (
                  <span
                    key={`${f.id}-${seatIdx}-${s.name}`}
                    className="text-[11px] px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-medium"
                  >
                    {s.name}: <strong>{s.seat}</strong>
                  </span>
                ))}
              </div>
            )}
            {f.notes && <p className="text-xs text-slate-500 pt-0.5">{f.notes}</p>}
          </article>
        ))}
      </section>

      {/* Add / Edit Stay Modal */}
      {modalOpen && (
        <ModalShell
          onClose={() => setModalOpen(false)}
          ariaLabel={editingStay ? 'Edit Stay' : `Add Stay in ${city.name}`}
          maxHeightClass="max-h-[85vh]"
        >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">{editingStay ? 'Edit Stay' : `Add Stay in ${city.name}`}</h3>
              <button
                type="button"
                aria-label="Close stay modal"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitStay} className="p-5 overflow-y-auto space-y-3.5">
              <PlaceSearchBox
                city={city}
                label={`Find Hotel or Airbnb Address in ${city.name}`}
                placeholder="Search hotel name or street address…"
                locationText={address}
                lat={stayLat}
                lng={stayLng}
                onLocationTextChange={setAddress}
                onSelectPlace={handleSelectStayPlace}
                onCoordsChange={(nextLat, nextLng) => {
                  setStayLat(nextLat);
                  setStayLng(nextLng);
                }}
              />
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Hotel / Airbnb Name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Check-in *</label>
                  <input type="date" required value={checkIn} onChange={(e) => setCheckIn(e.target.value)} className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Check-out *</label>
                  <input type="date" required value={checkOut} onChange={(e) => setCheckOut(e.target.value)} className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300" />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">Who is staying here?</label>
                <div className="flex flex-wrap gap-1.5">
                  {travelers.map((t) => {
                    const active = guestIds.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleGuest(t.id)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border ${
                          active ? 'bg-teal-700 text-white border-teal-700' : 'bg-slate-50 text-slate-600 border-slate-200'
                        }`}
                      >
                        {t.display_name}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Notes</label>
                <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300" />
              </div>
              {stayError && (
                <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
                  {stayError}
                </p>
              )}
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="flex-1 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-semibold disabled:opacity-60">
                  {saving ? 'Saving…' : 'Save Stay'}
                </button>
              </div>
            </form>
        </ModalShell>
      )}

      {/* Add / Edit Flight Modal */}
      {flightModalOpen && (
        <ModalShell
          onClose={() => setFlightModalOpen(false)}
          ariaLabel={editingFlight ? 'Edit Flight and Seats' : 'Add Flight'}
          maxHeightClass="max-h-[88vh]"
        >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingFlight ? 'Edit Flight & Seats' : 'Add Flight'}
              </h3>
              <button
                type="button"
                aria-label="Close flight modal"
                onClick={() => setFlightModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitFlight} className="p-5 overflow-y-auto space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Route *</label>
                  <input
                    type="text"
                    required
                    value={fRoute}
                    onChange={(e) => setFRoute(e.target.value)}
                    placeholder="LPQ → BKK"
                    className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Flight Date *</label>
                  <input
                    type="date"
                    required
                    value={fDate}
                    onChange={(e) => setFDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Airline *</label>
                  <input
                    type="text"
                    required
                    value={fAirline}
                    onChange={(e) => setFAirline(e.target.value)}
                    placeholder="Cathay Pacific"
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Flight #</label>
                  <input
                    type="text"
                    value={fNo}
                    onChange={(e) => setFNo(e.target.value)}
                    placeholder="CX873"
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Departure</label>
                  <input
                    type="text"
                    value={fDepart}
                    onChange={(e) => setFDepart(e.target.value)}
                    placeholder="Mon Jan 4 · 11:55 PM"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Arrival</label>
                  <input
                    type="text"
                    value={fArrive}
                    onChange={(e) => setFArrive(e.target.value)}
                    placeholder="Wed Jan 6 · 6:20 AM"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Baggage Note</label>
                <input
                  type="text"
                  value={fBaggage}
                  onChange={(e) => setFBaggage(e.target.value)}
                  placeholder="Carry-on limit: 7 kg"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
              </div>

              {/* Seat Assignments List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">Seat Assignments</label>
                  <button
                    type="button"
                    onClick={() => setFSeats((prev) => [...prev, { name: '', seat: '' }])}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Seat
                  </button>
                </div>
                <div className="space-y-1.5">
                  {fSeats.map((row, idx) => (
                    <div key={idx} className="flex gap-1.5 items-center">
                      <input
                        type="text"
                        value={row.name}
                        onChange={(e) =>
                          setFSeats((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                          )
                        }
                        placeholder="Traveler name"
                        className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
                      />
                      <input
                        type="text"
                        value={row.seat}
                        onChange={(e) =>
                          setFSeats((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, seat: e.target.value } : r))
                          )
                        }
                        placeholder="50J"
                        className="w-24 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
                      />
                      <button
                        type="button"
                        onClick={() => setFSeats((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Remove seat row"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Notes</label>
                <textarea
                  rows={2}
                  value={fNotes}
                  onChange={(e) => setFNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
              </div>

              {flightError && (
                <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
                  {flightError}
                </p>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFlightModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingFlight}
                  className="flex-1 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {savingFlight ? 'Saving…' : 'Save Flight'}
                </button>
              </div>
            </form>
        </ModalShell>
      )}
    </div>
  );
}
