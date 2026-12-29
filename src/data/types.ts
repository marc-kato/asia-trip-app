export type TravelerRole = 'admin' | 'editor' | 'viewer';
export type ItemCategory = 'transit' | 'food' | 'coffee' | 'bars' | 'sight' | 'special' | 'activity';
export type TransitMode = 'plane' | 'car' | 'train' | 'boat';
export type ItemStatus = 'confirmed' | 'idea';
export type ItemScope = 'all' | 'individual';
export type DocKind = 'visa' | 'shopping' | 'ticket' | 'note';

export interface Traveler {
  id: number;
  auth_user_id: string | null;
  email: string | null;
  display_name: string;
  initials: string;
  color: string;
  role: TravelerRole;
}

export interface City {
  id: number;
  slug: string;
  name: string;
  country: string;
  sort_order: number;
  start_date: string;
  end_date: string;
  center_lat: number;
  center_lng: number;
  scope?: ItemScope;
  traveler_ids?: number[];
  transit_tips: string | null;
  exchange_tips: string | null;
}

export interface Stay {
  id: number;
  city_id: number;
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  check_in: string;
  check_out: string;
  traveler_ids: number[];
  notes: string | null;
}

export interface ItineraryLocation {
  name: string;
  lat: number | null;
  lng: number | null;
  note?: string | null;
  url?: string | null;
  hours_note?: string | null;
  google_place_id?: string | null;
  google_maps_uri?: string | null;
}

export interface ItineraryItem {
  id: number;
  city_id: number | null;
  item_date: string | null;
  time_label: string | null;
  sort_order: number;
  title: string;
  category: ItemCategory;
  transit_mode?: TransitMode | null;
  status: ItemStatus;
  scope: ItemScope;
  traveler_ids: number[];
  location_name: string | null;
  lat: number | null;
  lng: number | null;
  locations?: ItineraryLocation[] | null;
  notes: string | null;
  url: string | null;
  rsvp_ids?: number[];
  created_by: number | null;
  updated_at: string;
}

export interface FlightSeat {
  name: string;
  seat: string;
}

export interface FlightLeg {
  flight_no: string | null;
  airline: string | null;
  from_code: string;
  to_code: string;
  depart_label: string;
  arrive_label: string;
  depart_terminal?: string | null;
  arrive_terminal?: string | null;
}

export interface Flight {
  id: number;
  route: string;
  flight_date: string;
  airline: string;
  flight_no: string | null;
  depart_label: string;
  arrive_label: string;
  legs?: FlightLeg[] | null;
  seats: FlightSeat[];
  baggage_note: string | null;
  notes: string | null;
  sort_order: number;
}

export type TransportKind = 'bus' | 'boat' | 'car_rental' | 'train';

export interface TransportBooking {
  id: number;
  kind: TransportKind;
  city_id: number | null;
  title: string;
  provider: string | null;
  reference_no: string | null;
  start_date: string;
  end_date: string | null;
  start_time_label: string | null;
  end_time_label: string | null;
  origin_label: string | null;
  destination_label: string | null;
  origin_lat: number | null;
  origin_lng: number | null;
  seat_or_vehicle: string | null;
  traveler_ids: number[];
  url: string | null;
  notes: string | null;
  sort_order: number;
}

export interface DocItem {
  id: number;
  kind: DocKind;
  city_id: number | null;
  title: string;
  due_date: string | null;
  remind_date?: string | null;
  remind_time?: string | null;
  url: string | null;
  notes: string | null;
  track_per_person?: boolean;
  traveler_ids?: number[];
  responsible_ids?: number[];
  checked_by: number[];
  sort_order: number;
  created_by: number | null;
}

export type CheckInStatus = 'here' | 'left';
export type CheckInPhase = 'on_the_way' | 'here' | 'last_seen' | 'expired';

export interface CheckIn {
  traveler_id: number;
  city_id: number | null;
  place_name: string;
  lat: number;
  lng: number;
  status: CheckInStatus;
  note: string | null;
  arriving_at?: string | null;
  expires_at?: string | null;
  updated_at: string;
}

export interface TravelDay {
  id: number;
  day_date: string;
  time_label?: string | null;
  sort_order?: number;
  title: string;
  notes: string | null;
  icon: TransitMode | null;
  scope: ItemScope;
  traveler_ids: number[];
  created_by: number | null;
  updated_at: string;
}
