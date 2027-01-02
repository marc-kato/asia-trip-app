import { useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  Car,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Globe,
  Phone,
  Star
} from 'lucide-react';
import type { City, ItineraryLocation } from '../data/types';
import {
  evaluateLocationHoursForPlan,
  formatPriceLevel,
  formatPriceRange,
  formatRatingCount,
  type GooglePlaceDetails
} from '../lib/placeDetails';
import { safeHttpUrl } from '../lib/url';
import type { TaxiCardTarget } from './TaxiCardModal';

interface PlaceInsightsBarProps {
  location: ItineraryLocation;
  fallbackTitle: string;
  details: GooglePlaceDetails | null;
  itemDate: string | null;
  timeLabel: string | null;
  todayIso: string;
  city: City | null;
  compact?: boolean;
  embedded?: boolean;
  highlightClosedToday?: boolean;
  onShowTaxi?: (target: TaxiCardTarget) => void;
}

export function PlaceInsightsBar({
  location,
  fallbackTitle,
  details,
  itemDate,
  timeLabel,
  todayIso,
  city,
  compact = false,
  embedded = false,
  highlightClosedToday = false,
  onShowTaxi
}: PlaceInsightsBarProps) {
  const [expanded, setExpanded] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);

  const manualHours = location.hours_note?.trim() || null;
  const evaluated = evaluateLocationHoursForPlan({
    location,
    details,
    itemDate,
    timeLabel,
    todayIso
  });

  const priceLabel = formatPriceLevel(details?.priceLevel);
  const priceRangeLabel = formatPriceRange(details?.priceRange);
  const ratingCount = formatRatingCount(details?.userRatingCount);
  const mapsUrl = safeHttpUrl(details?.googleMapsUri ?? location.google_maps_uri ?? null);
  const websiteUrl = safeHttpUrl(details?.websiteUri ?? null);
  const phone = details?.internationalPhoneNumber ?? null;
  const showPhoto = Boolean(!compact && details?.photoUri && !photoFailed);

  const hasExpandableDetails = Boolean(
    details &&
      (evaluated?.weekdayDescriptions.length ||
        details.editorialSummary ||
        phone ||
        websiteUrl ||
        details.reservable ||
        mapsUrl)
  );

  const showClosedTodayUnscheduledPill = Boolean(
    !itemDate && highlightClosedToday && evaluated?.isClosedDay && !evaluated.businessStatusWarning
  );

  const hasAnyContent = Boolean(
    manualHours ||
      evaluated?.dayHoursText ||
      evaluated?.businessStatusWarning ||
      evaluated?.timeConflict ||
      showClosedTodayUnscheduledPill ||
      (details?.rating !== null && details?.rating !== undefined) ||
      priceLabel ||
      priceRangeLabel ||
      mapsUrl
  );

  if (!hasAnyContent) return null;

  const highlightWeekdayPrefix = evaluated?.dayLabel && evaluated.dayLabel !== 'Today'
    ? evaluated.dayLabel.toLowerCase()
    : null;

  const safePhotoUri = safeHttpUrl(details?.photoUri);
  const isClosedDayBadge = Boolean(evaluated?.isClosedDay && evaluated.timeConflict);

  return (
    <div
      className={
        embedded
          ? 'mt-1.5 pt-1.5 border-t border-slate-200/70 space-y-1.5'
          : compact
            ? 'mt-1.5 space-y-1.5'
            : 'rounded-xl bg-slate-50/90 border border-slate-200/80 p-2.5 space-y-2'
      }
    >
      <div className="flex items-start gap-2.5">
        {showPhoto && safePhotoUri && (
          <img
            src={safePhotoUri}
            alt={details?.displayName || fallbackTitle}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setPhotoFailed(true)}
            className="w-12 h-12 rounded-lg object-cover shrink-0 border border-slate-200 bg-slate-100"
          />
        )}

        <div className="min-w-0 flex-1 space-y-1">
          {/* Status / Conflict warnings + Rating & Price badges */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {evaluated?.businessStatusWarning && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 font-semibold">
                <AlertTriangle className="w-3 h-3 shrink-0" />
                {evaluated.businessStatusWarning}
              </span>
            )}
            {evaluated?.timeConflict && (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border font-semibold ${
                  isClosedDayBadge
                    ? 'bg-red-100 text-red-700 border-red-200'
                    : 'bg-amber-100 text-amber-800 border-amber-300'
                }`}
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                {evaluated.timeConflict}
              </span>
            )}
            {showClosedTodayUnscheduledPill && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 font-semibold">
                <AlertTriangle className="w-3 h-3 shrink-0" />
                Closed today
              </span>
            )}
            {details && details.rating !== null && (
              <span className="inline-flex items-center gap-0.5 font-semibold text-slate-700">
                <Star className="w-3 h-3 fill-amber-400 text-amber-500 shrink-0" />
                {details.rating.toFixed(1)}
                {ratingCount && <span className="font-normal text-slate-400">({ratingCount})</span>}
              </span>
            )}
            {priceLabel && (
              <span className="font-semibold text-slate-600">
                {details && details.rating !== null ? '· ' : ''}
                {priceLabel}
              </span>
            )}
            {priceRangeLabel && (
              <span
                className="font-medium text-slate-600"
                title="Estimated price per person (Google Maps)"
              >
                {(details && details.rating !== null) || priceLabel ? '· ' : ''}
                {priceRangeLabel}
              </span>
            )}
            {details?.reservable && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200/80 font-medium text-[10px]">
                <CalendarCheck2 className="w-2.5 h-2.5" />
                Reservations
              </span>
            )}
          </div>

          {/* Primary 1-line Hours Display (Manual offline override + Live Google hours) */}
          {manualHours && (
            <div className="flex items-start gap-1.5 text-[11px] text-slate-700">
              <Clock
                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                  evaluated?.isClosedDay && evaluated.closedSource === 'note'
                    ? 'text-red-500'
                    : 'text-teal-700'
                }`}
              />
              <span
                className={`font-medium break-words ${
                  evaluated?.isClosedDay && evaluated.closedSource === 'note' ? 'text-red-700' : ''
                }`}
              >
                {manualHours}
              </span>
            </div>
          )}

          {evaluated?.dayHoursText && (
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-1.5 text-[11px] text-slate-600 min-w-0">
                <Clock
                  className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                    evaluated.isClosedDay ? 'text-red-500' : 'text-slate-400'
                  }`}
                />
                <span className="break-words">
                  <strong className={evaluated.isClosedDay ? 'text-red-700' : 'text-slate-700'}>
                    {evaluated.dayLabel}:
                  </strong>{' '}
                  <span className={evaluated.isClosedDay ? 'text-red-600 font-medium' : ''}>
                    {evaluated.dayHoursText}
                  </span>
                </span>
              </div>
              {hasExpandableDetails && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-teal-700 hover:underline shrink-0"
                >
                  {expanded ? 'Hide' : 'Details'}
                  {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              )}
            </div>
          )}

          {/* If no dayHoursText was returned, still allow expanding editorial summary / links / taxi */}
          {!evaluated?.dayHoursText && hasExpandableDetails && (
            <div className="flex items-center justify-between gap-2">
              {details?.editorialSummary && !expanded ? (
                <p className="text-[11px] text-slate-500 line-clamp-1">{details.editorialSummary}</p>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-teal-700 hover:underline shrink-0"
              >
                {expanded ? 'Hide' : 'Place info'}
                {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            </div>
          )}

          {/* Quick Google Maps link when no live Place Details loaded (e.g. offline or not expanded) */}
          {!details && mapsUrl && (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
            >
              <ExternalLink className="w-3 h-3" />
              Google Maps
            </a>
          )}
        </div>
      </div>

      {/* Subtle Google attribution when live Google Places content is displayed (collapsed view) */}
      {!expanded && details && (
        <div className="flex items-center justify-between gap-2 text-[9px] text-slate-400">
          <span className="truncate">{showPhoto && details.photoAuthor ? `Photo: ${details.photoAuthor}` : ''}</span>
          <span className="shrink-0">Powered by Google</span>
        </div>
      )}

      {/* Expandable Full Details Drawer (7-day hours, summary, phone, website, Show to Taxi) */}
      {expanded && details && (
        <div className="pt-2 border-t border-slate-200/80 space-y-2.5 text-[11px]">
          {details.editorialSummary && (
            <p className="text-slate-600 leading-relaxed">{details.editorialSummary}</p>
          )}

          {evaluated && evaluated.weekdayDescriptions.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {evaluated.isUsingCurrentHours ? 'Current Weekly Hours' : 'Regular Weekly Hours'}
              </div>
              <ul className="space-y-0.5 text-slate-600">
                {evaluated.weekdayDescriptions.map((line) => {
                  const isScheduledDay =
                    Boolean(highlightWeekdayPrefix) &&
                    line.toLowerCase().startsWith(highlightWeekdayPrefix!);
                  return (
                    <li
                      key={line}
                      className={
                        isScheduledDay
                          ? 'font-semibold text-teal-800 bg-teal-50/80 -mx-1.5 px-1.5 py-0.5 rounded-md'
                          : ''
                      }
                    >
                      {line}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Quick Action Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {onShowTaxi && (
              <button
                type="button"
                onClick={() =>
                  onShowTaxi({
                    name: details.displayName || location.name || fallbackTitle,
                    address: details.formattedAddress || location.name || null,
                    googlePlaceId: location.google_place_id ?? details.googlePlaceId,
                    lat: location.lat,
                    lng: location.lng,
                    phone,
                    city
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200/80 text-amber-900 font-semibold transition"
              >
                <Car className="w-3 h-3 text-amber-700 shrink-0" />
                Taxi Card
              </button>
            )}
            {mapsUrl && (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-600 text-slate-700 font-medium transition"
              >
                <ExternalLink className="w-3 h-3 text-teal-700" />
                Google Maps
              </a>
            )}
            {websiteUrl && (
              <a
                href={websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-600 text-slate-700 font-medium transition"
              >
                <Globe className="w-3 h-3 text-teal-700" />
                Website
              </a>
            )}
            {phone && (
              <a
                href={`tel:${phone.replace(/[^\d+]/g, '')}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-600 text-slate-700 font-medium transition"
              >
                <Phone className="w-3 h-3 text-teal-700" />
                Call
              </a>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
            <span>{showPhoto && details.photoAuthor ? `Photo: ${details.photoAuthor}` : ''}</span>
            <span>Powered by Google</span>
          </div>
        </div>
      )}
    </div>
  );
}
