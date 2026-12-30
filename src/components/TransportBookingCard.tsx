import {
  ArrowRight,
  Bus,
  Calendar,
  Car,
  Check,
  Copy,
  ExternalLink,
  MapPin,
  Pencil,
  Ship,
  Ticket,
  TrainFront
} from 'lucide-react';
import type { City, TransportBooking, TransportKind, Traveler } from '../data/types';
import { getCityStyle } from '../lib/cityColors';
import { getBookingSpanDays, TRANSPORT_KIND_META } from '../lib/transportBookings';
import { safeHttpUrl } from '../lib/url';
import type { TaxiCardTarget } from './TaxiCardModal';

export function TransportKindIcon({
  kind,
  className = 'w-3.5 h-3.5'
}: {
  kind: TransportKind;
  className?: string;
}) {
  if (kind === 'bus') return <Bus className={className} />;
  if (kind === 'boat') return <Ship className={className} />;
  if (kind === 'car_rental') return <Car className={className} />;
  return <TrainFront className={className} />;
}

function formatShortDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

interface TransportBookingCardProps {
  booking: TransportBooking;
  activeCity: City;
  cityById: Map<number, City>;
  travelerById: Map<number, Traveler>;
  focusTraveler: Traveler | null;
  currentTravelerId: number;
  showCityBadge: boolean;
  canEdit: boolean;
  copiedKey: string | null;
  onCopyText: (key: string, value: string) => void;
  onSelectCity: (cityId: number) => void;
  onEdit: (booking: TransportBooking) => void;
  onOpenTaxiCard: (target: TaxiCardTarget) => void;
}

export function TransportBookingCard({
  booking,
  activeCity,
  cityById,
  travelerById,
  focusTraveler,
  currentTravelerId,
  showCityBadge,
  canEdit,
  copiedKey,
  onCopyText,
  onSelectCity,
  onEdit,
  onOpenTaxiCard
}: TransportBookingCardProps) {
  const meta = TRANSPORT_KIND_META[booking.kind];
  const bookingCity = booking.city_id !== null ? cityById.get(booking.city_id) ?? null : null;
  const safeLink = safeHttpUrl(booking.url);
  const spanDays = getBookingSpanDays(booking.start_date, booking.end_date);
  const isCarRental = booking.kind === 'car_rental';

  const refCopyKey = `transport-ref-${booking.id}`;
  const locCopyKey = `transport-loc-${booking.id}`;

  const mapsHref =
    booking.origin_lat !== null && booking.origin_lng !== null
      ? `https://www.google.com/maps/search/?api=1&query=${booking.origin_lat},${booking.origin_lng}`
      : booking.origin_label
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
            bookingCity ? `${booking.origin_label}, ${bookingCity.name}` : booking.origin_label
          )}`
        : null;

  const hasMultiDate = Boolean(booking.end_date && booking.end_date !== booking.start_date);

  return (
    <article className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5 shadow-2xs">
      {/* Top Row: Kind Badge, City, Provider, Reference #, Edit */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${meta.badgeClass}`}
            >
              <TransportKindIcon kind={booking.kind} className="w-3 h-3 shrink-0" />
              {meta.label}
            </span>

            {showCityBadge && bookingCity && (
              <button
                type="button"
                onClick={() => onSelectCity(bookingCity.id)}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700 hover:text-teal-700 px-2 py-0.5 rounded-full bg-slate-100 transition"
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: getCityStyle(bookingCity.slug).dot }}
                />
                {bookingCity.name}
              </button>
            )}

            {isCarRental && spanDays !== null && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                {spanDays} {spanDays === 1 ? 'day' : 'days'}
              </span>
            )}

            {booking.reference_no && (
              <button
                type="button"
                onClick={() => onCopyText(refCopyKey, booking.reference_no!)}
                title="Tap to copy confirmation / route number"
                className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-slate-100 hover:bg-teal-50 text-slate-700 hover:text-teal-800 transition"
              >
                <span>{booking.reference_no}</span>
                {copiedKey === refCopyKey ? (
                  <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                ) : (
                  <Copy className="w-2.5 h-2.5 opacity-60 shrink-0" />
                )}
              </button>
            )}
          </div>

          <h3 className="text-sm font-bold text-slate-900 leading-snug">{booking.title}</h3>
          {booking.provider && (
            <div className="text-xs font-medium text-slate-500">{booking.provider}</div>
          )}
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={() => onEdit(booking)}
            aria-label={`Edit ${booking.title}`}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0 transition"
          >
            <Pencil className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Schedule & Location Details */}
      <div className="space-y-1.5 text-xs">
        <div className="flex items-start gap-1.5 font-medium text-slate-700">
          <Calendar className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
          <div className="min-w-0 leading-snug">
            {isCarRental ? (
              <div className="space-y-0.5">
                <div>
                  <span className="text-slate-500 font-normal">Pickup: </span>
                  <span>
                    {formatShortDate(booking.start_date)}
                    {booking.start_time_label ? ` · ${booking.start_time_label}` : ''}
                  </span>
                </div>
                {(booking.end_date || booking.end_time_label) && (
                  <div>
                    <span className="text-slate-500 font-normal">Drop-off: </span>
                    <span>
                      {booking.end_date ? formatShortDate(booking.end_date) : formatShortDate(booking.start_date)}
                      {booking.end_time_label ? ` · ${booking.end_time_label}` : ''}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <span>
                {formatShortDate(booking.start_date)}
                {booking.start_time_label ? ` · ${booking.start_time_label}` : ''}
                {hasMultiDate || booking.end_time_label ? (
                  <>
                    {' → '}
                    {hasMultiDate && booking.end_date ? formatShortDate(booking.end_date) : ''}
                    {hasMultiDate && booking.end_time_label ? ' · ' : ''}
                    {booking.end_time_label ?? ''}
                  </>
                ) : null}
              </span>
            )}
          </div>
        </div>

        {(booking.origin_label || booking.destination_label) && (
          <div className="flex items-start gap-1.5 text-slate-600">
            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
            <div className="min-w-0 leading-snug">
              {isCarRental ? (
                <div className="space-y-0.5">
                  {booking.origin_label && (
                    <div>
                      <span className="text-slate-500">Pickup: </span>
                      <span>{booking.origin_label}</span>
                    </div>
                  )}
                  {booking.destination_label && (
                    <div>
                      <span className="text-slate-500">Drop-off: </span>
                      <span>{booking.destination_label}</span>
                    </div>
                  )}
                </div>
              ) : booking.origin_label && booking.destination_label ? (
                <span className="inline-flex items-center gap-1 flex-wrap">
                  <span>{booking.origin_label}</span>
                  <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                  <span>{booking.destination_label}</span>
                </span>
              ) : (
                <span>{booking.origin_label || booking.destination_label}</span>
              )}
            </div>
          </div>
        )}

        {booking.seat_or_vehicle && (
          <div className="flex items-center gap-1.5 text-slate-700">
            <Ticket className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span className="font-medium">{booking.seat_or_vehicle}</span>
          </div>
        )}
      </div>

      {/* Traveler Chips */}
      {booking.traveler_ids.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {booking.traveler_ids.map((tid) => {
            const t = travelerById.get(tid);
            if (!t) return null;
            const isFocus = focusTraveler?.id === tid;
            const isMe = currentTravelerId === tid;
            return (
              <span
                key={tid}
                className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full border font-medium ${
                  isFocus
                    ? 'bg-teal-50 text-teal-800 border-teal-200 font-semibold'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: t.color }}
                />
                {t.display_name}
                {isMe ? ' (You)' : ''}
              </span>
            );
          })}
        </div>
      ) : (
        <div>
          <span className="inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
            Whole group
          </span>
        </div>
      )}

      {/* Notes */}
      {booking.notes && (
        <p className="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-xl px-2.5 py-1.5 leading-relaxed">
          {booking.notes}
        </p>
      )}

      {/* Action Bar */}
      {(booking.origin_label || mapsHref || safeLink) && (
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          {booking.origin_label && (
            <button
              type="button"
              onClick={() =>
                onOpenTaxiCard({
                  name: booking.origin_label!,
                  address: booking.origin_label,
                  googlePlaceId: null,
                  lat: booking.origin_lat,
                  lng: booking.origin_lng,
                  phone: null,
                  city: bookingCity ?? activeCity
                })
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-900 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200/80 transition"
            >
              <Car className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              Taxi Card
            </button>
          )}

          {booking.origin_label && (
            <button
              type="button"
              onClick={() => onCopyText(locCopyKey, booking.origin_label!)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/70 transition"
            >
              {copiedKey === locCopyKey ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedKey === locCopyKey
                ? 'Copied'
                : isCarRental
                  ? 'Copy Pickup'
                  : 'Copy Location'}
            </button>
          )}

          {safeLink && (
            <a
              href={safeLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 px-2.5 py-1.5 rounded-xl bg-teal-50 transition"
            >
              Booking Link
              <ExternalLink className="w-3 h-3" />
            </a>
          )}

          {mapsHref && (
            <a
              href={mapsHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 px-2.5 py-1.5 rounded-xl bg-teal-50 ml-auto transition"
            >
              Google Maps
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}
    </article>
  );
}
