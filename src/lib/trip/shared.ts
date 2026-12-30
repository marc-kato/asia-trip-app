import type {
  CheckIn,
  City,
  DocItem,
  Flight,
  ItineraryItem,
  Stay,
  TransportBooking,
  TravelDay
} from '../../data/types';

export type NewCityInput = Omit<City, 'id'>;
export type NewItineraryInput = Omit<ItineraryItem, 'id' | 'updated_at'>;
export type NewStayInput = Omit<Stay, 'id'>;
export type NewFlightInput = Omit<Flight, 'id'>;
export type NewTransportBookingInput = Omit<TransportBooking, 'id'>;
export type NewDocInput = Omit<DocItem, 'id'>;
export type UpsertCheckInInput = Omit<CheckIn, 'updated_at'>;
export type NewTravelDayInput = Omit<TravelDay, 'id' | 'updated_at'>;
export type { NewTravelerInput } from '../travelerAdmin';

let tempIdSeq = 0;

export function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function makeTempId(): number {
  tempIdSeq = (tempIdSeq + 1) % 1000;
  return -(Date.now() * 1000 + tempIdSeq);
}

export function dbUpdateRequiredMessage(actionLabel: string, technicalHint: string): string {
  if (import.meta.env.DEV) {
    console.warn(`[tripService] Database schema update needed (${technicalHint})`);
  }
  return `Unable to ${actionLabel} right now. Ask your trip admin to apply the latest trip database update.`;
}

export function isMissingRpcError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    msg.includes('Could not find the function') ||
    msg.includes('does not exist')
  );
}

/**
 * Distinguishes permanent Postgres / PostgREST / RLS rejections from transient offline/network errors.
 */
export function isPermanentDbError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  // PostgREST JWT/auth errors (e.g. PGRST301/302/303) are transient until the session refreshes
  if (/^PGRST30\d$/.test(code) || msg.includes('jwt expired') || msg.includes('invalid jwt')) {
    return false;
  }
  if (/^(22|23|42|P0|PGRST)/.test(code)) return true;
  if (
    msg.includes('row-level security') ||
    msg.includes('permission denied') ||
    msg.includes('violates') ||
    msg.includes('not authorized')
  ) {
    return true;
  }
  return false;
}

export function isMissingLocationsColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (error.code === '42703' || error.code === 'PGRST204') && msg.includes('locations');
}

export function needsLocationsColumn(locations: NewItineraryInput['locations']): boolean {
  if (!Array.isArray(locations) || locations.length === 0) return false;
  if (locations.length > 1) return true;
  const first = locations[0];
  return Boolean(
    first &&
      (first.note || first.url || first.hours_note || first.google_place_id || first.google_maps_uri)
  );
}

export function isMissingTravelDayOrderColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (
    (error.code === '42703' || error.code === 'PGRST204') &&
    (msg.includes('sort_order') || msg.includes('time_label'))
  );
}

export function isMissingFlightLegsColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (error.code === '42703' || error.code === 'PGRST204') && msg.includes('legs');
}

export function isMissingTransportBookingsTableError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    (msg.includes('transport_bookings') &&
      (msg.includes('does not exist') ||
        msg.includes('Could not find the table') ||
        msg.includes('schema cache')))
  );
}

export function isMissingCheckInArrivingAtColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (error.code === '42703' || error.code === 'PGRST204') && msg.includes('arriving_at');
}

export function isMissingCheckInExpiresAtColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (error.code === '42703' || error.code === 'PGRST204') && msg.includes('expires_at');
}
