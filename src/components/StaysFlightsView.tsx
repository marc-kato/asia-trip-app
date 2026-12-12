import { useState, type FormEvent } from 'react';
import { Building2, Check, Copy, ExternalLink, Luggage, Pencil, Plane, Plus, X } from 'lucide-react';
import type { City, Flight, Stay, Traveler } from '../data/types';
import type { NewStayInput } from '../lib/tripService';
import type { PlaceResult } from '../lib/placeSearch';
import { PlaceSearchBox } from './PlaceSearchBox';

interface StaysFlightsViewProps {
  city: City;
  stays: Stay[];
  flights: Flight[];
  travelers: Traveler[];
  onSaveStay: (input: NewStayInput, editingId: number | null) => Promise<void>;
}

export function StaysFlightsView({ city, stays, flights, travelers, onSaveStay }: StaysFlightsViewProps) {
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

  const travelerById = new Map(travelers.map((t) => [t.id, t]));
  const cityStays = stays.filter((s) => s.city_id === city.id);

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
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  function toggleGuest(id: number) {
    setGuestIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmitStay(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    await onSaveStay(
      {
        city_id: editingStay?.city_id ?? city.id,
        name: name.trim(),
        address: address.trim() || null,
        lat: stayLat ?? city.center_lat,
        lng: stayLng ?? city.center_lng,
        check_in: checkIn,
        check_out: checkOut,
        traveler_ids: guestIds,
        notes: notes.trim() || null
      },
      editingStay?.id ?? null
    );
    setSaving(false);
    setModalOpen(false);
  }

  return (
    <div className="space-y-5 pb-20">
      {/* Hotels / Stays Section */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-teal-700" />
            {city.name} Hotels &amp; Stays
          </h2>
          <button
            type="button"
            onClick={openAddStay}
            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900"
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
                    rel="noreferrer"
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
            <Plane className="w-4 h-4 text-teal-700" />
            Group Flights &amp; Seats
          </h2>
          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium">
            <Luggage className="w-3 h-3" />
            7 kg carry-on limit
          </span>
        </div>

        {flights.map((f) => (
          <article key={f.id} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">{f.route}</h3>
              <span className="text-xs font-medium text-slate-500">{f.flight_date}</span>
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
                {f.seats.map((s) => (
                  <span
                    key={`${f.id}-${s.name}`}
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
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl max-h-[85vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">{editingStay ? 'Edit Stay' : `Add Stay in ${city.name}`}</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 rounded-lg text-slate-500">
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
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Check-in</label>
                  <input type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Check-out</label>
                  <input type="date" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300" />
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
                <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300" />
              </div>
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="flex-1 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-semibold">
                  {saving ? 'Saving…' : 'Save Stay'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
