import type {
  CheckIn,
  City,
  DocItem,
  Flight,
  ItineraryItem,
  Stay,
  TransportBooking,
  TravelDay,
  Traveler
} from './types';

export interface TripData {
  travelers: Traveler[];
  cities: City[];
  stays: Stay[];
  itineraryItems: ItineraryItem[];
  flights: Flight[];
  transportBookings?: TransportBooking[];
  docs: DocItem[];
  checkIns: CheckIn[];
  travelDays: TravelDay[];
  lastSyncedAt: string | null;
}

// Synthetic demo data used strictly for Local Preview Mode (no real emails or private trip PII in client bundle).
export const FALLBACK_TRAVELERS: Traveler[] = [
  { id: 1, auth_user_id: null, email: null, display_name: 'Alex', initials: 'AL', color: '#0f766e', role: 'admin' },
  { id: 2, auth_user_id: null, email: null, display_name: 'Maya', initials: 'MY', color: '#0d9488', role: 'editor' },
  { id: 3, auth_user_id: null, email: null, display_name: 'Jordan', initials: 'JD', color: '#2563eb', role: 'editor' },
  { id: 4, auth_user_id: null, email: null, display_name: 'Sam', initials: 'SM', color: '#d97706', role: 'editor' },
  { id: 5, auth_user_id: null, email: null, display_name: 'Taylor', initials: 'TY', color: '#9333ea', role: 'viewer' }
];

export const FALLBACK_CITIES: City[] = [
  { id: 1, slug: 'macau', name: 'Macau', country: 'Macau SAR', sort_order: 1, start_date: '2027-01-06', end_date: '2027-01-08', center_lat: 22.1987, center_lng: 113.5439, transit_tips: 'Taxi; ferries between HK & Macau run every 15–30 min until 11:59 PM', exchange_tips: 'Exchange currency near Senado Square or major banks' },
  { id: 2, slug: 'hong-kong', name: 'Hong Kong', country: 'Hong Kong', sort_order: 2, start_date: '2027-01-08', end_date: '2027-01-11', center_lat: 22.2855, center_lng: 114.1577, transit_tips: 'MTR or Taxi; Star Ferry across Victoria Harbour', exchange_tips: 'Octopus card works on transit & convenience stores' },
  { id: 3, slug: 'vientiane', name: 'Vientiane', country: 'Laos', sort_order: 3, start_date: '2027-01-11', end_date: '2027-01-14', center_lat: 17.9757, center_lng: 102.6331, transit_tips: 'Ride apps; Laos–China Railway to Luang Prabang', exchange_tips: 'Exchange money at local banks or official counters' },
  { id: 4, slug: 'luang-prabang', name: 'Luang Prabang', country: 'Laos', sort_order: 4, start_date: '2027-01-14', end_date: '2027-01-18', center_lat: 19.8856, center_lng: 102.1347, transit_tips: 'Tuk-tuk, walking, and Mekong river boats', exchange_tips: 'Keep small cash bills on hand for morning & night markets' },
  { id: 5, slug: 'bangkok', name: 'Bangkok', country: 'Thailand', sort_order: 5, start_date: '2027-01-18', end_date: '2027-01-21', center_lat: 13.7308, center_lng: 100.5418, transit_tips: 'Bolt, Muvmi, BTS Skytrain & MRT', exchange_tips: 'Exchange money at SuperRich or major city booths' }
];

export const FALLBACK_STAYS: Stay[] = [
  { id: 1, city_id: 1, name: 'Cotai Demo Hotel', address: 'Estrada do Istmo, Cotai, Macau', lat: 22.1456, lng: 113.5653, check_in: '2027-01-06', check_out: '2027-01-08', traveler_ids: [1, 2, 3, 4], notes: 'Sample preview stay in Cotai' },
  { id: 2, city_id: 2, name: 'Sheung Wan Demo Hotel', address: 'Sheung Wan, Hong Kong', lat: 22.2853, lng: 114.1503, check_in: '2027-01-08', check_out: '2027-01-11', traveler_ids: [1, 2, 3, 4, 5], notes: 'Near Sheung Wan MTR' },
  { id: 3, city_id: 3, name: 'Mekong Riverside Demo Hotel', address: 'Fa Ngum Rd, Vientiane, Laos', lat: 17.9632, lng: 102.6015, check_in: '2027-01-11', check_out: '2027-01-14', traveler_ids: [1, 2, 3, 4], notes: 'Near Night Market & riverside' },
  { id: 4, city_id: 4, name: 'Old Town Boutique Demo Stay', address: 'Old Town, Luang Prabang, Laos', lat: 19.8936, lng: 102.1387, check_in: '2027-01-14', check_out: '2027-01-18', traveler_ids: [1, 2, 3, 4, 5], notes: 'Walking distance to Night Market & Mount Phousi' },
  { id: 5, city_id: 5, name: 'Lumpini Park Demo Hotel', address: 'Rama IV Rd, Bang Rak, Bangkok', lat: 13.7294, lng: 100.5332, check_in: '2027-01-18', check_out: '2027-01-21', traveler_ids: [1, 2, 3, 4, 5], notes: 'Steps from Silom & Sala Daeng BTS' }
];

export const FALLBACK_FLIGHTS: Flight[] = [
  {
    id: 1,
    route: 'SFO → HKG',
    flight_date: '2027-01-04',
    airline: 'Demo Air',
    flight_no: 'DA101',
    depart_label: 'Mon Jan 4 · 11:30 PM',
    arrive_label: 'Wed Jan 6 · 6:20 AM (+2)',
    seats: [
      { name: 'Alex', seat: '24A' },
      { name: 'Maya', seat: '24B' },
      { name: 'Jordan', seat: '24C' }
    ],
    baggage_note: 'Nonstop sample outbound flight',
    notes: 'Preview flight — sign in to view live trip details.',
    sort_order: 1
  },
  {
    id: 2,
    route: 'HKG → BKK → VTE',
    flight_date: '2027-01-11',
    airline: 'Regional Air',
    flight_no: 'RA205 / RA570',
    depart_label: 'Mon Jan 11 · 7:55 AM',
    arrive_label: 'Mon Jan 11 · 1:05 PM',
    legs: [
      {
        flight_no: 'RA205',
        airline: 'Regional Air',
        from_code: 'HKG',
        to_code: 'BKK',
        depart_label: 'Mon Jan 11 · 7:55 AM',
        arrive_label: 'Mon Jan 11 · 9:50 AM',
        depart_terminal: 'T1'
      },
      {
        flight_no: 'RA570',
        airline: 'Regional Air',
        from_code: 'BKK',
        to_code: 'VTE',
        depart_label: 'Mon Jan 11 · 11:45 AM',
        arrive_label: 'Mon Jan 11 · 1:05 PM'
      }
    ],
    seats: [],
    baggage_note: 'Carry-on limit: 56cm x 45cm x 25cm, 7kg',
    notes: '1 stop in Bangkok (BKK).',
    sort_order: 2
  },
  {
    id: 3,
    route: 'LPQ → BKK',
    flight_date: '2027-01-18',
    airline: 'Regional Air',
    flight_no: 'RA412',
    depart_label: 'Mon Jan 18 · 1:45 PM',
    arrive_label: 'Mon Jan 18 · 3:45 PM',
    seats: [],
    baggage_note: 'Nonstop to Bangkok',
    notes: null,
    sort_order: 3
  },
  {
    id: 4,
    route: 'BKK → SFO',
    flight_date: '2027-01-21',
    airline: 'Demo Air',
    flight_no: 'DA888',
    depart_label: 'Thu Jan 21 · 5:15 PM',
    arrive_label: 'Thu Jan 21 · 6:40 PM',
    seats: [],
    baggage_note: 'Sample return flight',
    notes: null,
    sort_order: 4
  }
];

const nowIso = new Date().toISOString();

export const FALLBACK_ITINERARY: ItineraryItem[] = [
  { id: 1, city_id: 1, item_date: '2027-01-06', time_label: 'Morning', sort_order: 1, title: 'Ferry from Hong Kong to Macau', category: 'transit', transit_mode: 'boat', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Macau Ferry Terminal', lat: 22.1973, lng: 113.5594, notes: 'Sample transit plan in Local Preview Mode.', url: null, created_by: 1, updated_at: nowIso },
  {
    id: 9,
    city_id: 1,
    item_date: '2027-01-06',
    time_label: 'Night',
    sort_order: 2,
    title: 'Speakeasies & Live Music',
    category: 'bars',
    status: 'idea',
    scope: 'all',
    traveler_ids: [],
    location_name: 'Long Bar, Cotai',
    lat: 22.1456,
    lng: 113.5653,
    locations: [
      { name: 'Long Bar (Cotai)', lat: 22.1456, lng: 113.5653, note: 'Cocktails' },
      { name: 'Vida Rica Bar', lat: 22.1869, lng: 113.5515, note: 'Waterfront views' },
      { name: 'Vasco Bar', lat: 22.1912, lng: 113.5504, note: 'Live music' },
      { name: 'The Roadhouse Macau', lat: 22.1422, lng: 113.5579, note: 'Live band' }
    ],
    notes: 'Pick 1–3 spots for cocktails & live music.',
    url: null,
    created_by: 1,
    updated_at: nowIso
  },
  { id: 2, city_id: 1, item_date: '2027-01-07', time_label: 'Daytime', sort_order: 1, title: "Ruins of St. Paul's & Senado Square", category: 'sight', status: 'tentative', scope: 'all', traveler_ids: [], location_name: "Ruins of St. Paul's", lat: 22.1976, lng: 113.5409, notes: 'Historic walking route + custard tarts.', url: null, created_by: 1, updated_at: nowIso },
  { id: 3, city_id: 2, item_date: '2027-01-08', time_label: 'Morning', sort_order: 1, title: 'Ferry to Hong Kong & Soho Walk', category: 'transit', transit_mode: 'boat', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Hong Kong Macau Ferry Terminal', lat: 22.2886, lng: 114.1518, notes: 'Check in and grab egg tarts in Central.', url: null, created_by: 1, updated_at: nowIso },
  { id: 4, city_id: 2, item_date: '2027-01-09', time_label: '4:30 PM', sort_order: 1, title: 'Peak Tram (Before Sunset) & Star Ferry', category: 'sight', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Peak Tram Lower Terminus', lat: 22.2777, lng: 114.1592, notes: 'Catch both sunset and night skyline views.', url: null, created_by: 1, updated_at: nowIso },
  { id: 5, city_id: 3, item_date: '2027-01-11', time_label: 'Evening', sort_order: 1, title: 'Vientiane Riverside Night Market', category: 'food', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Vientiane Night Market', lat: 17.9613, lng: 102.6067, notes: 'Street food along the Mekong.', url: null, created_by: 1, updated_at: nowIso },
  { id: 6, city_id: 4, item_date: '2027-01-14', time_label: '12:00 PM', sort_order: 1, title: 'Laos–China Railway to Luang Prabang', category: 'transit', transit_mode: 'train', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Luang Prabang Railway Station', lat: 19.8669, lng: 102.1897, notes: 'High-speed train transfer.', url: null, created_by: 1, updated_at: nowIso },
  { id: 7, city_id: 4, item_date: '2027-01-15', time_label: 'Daytime', sort_order: 1, title: 'Kuang Si Waterfalls Day Trip', category: 'sight', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Kuang Si Waterfalls', lat: 19.7494, lng: 101.9923, notes: 'Bring swimwear and comfortable sandals.', url: null, created_by: 1, updated_at: nowIso },
  { id: 8, city_id: 5, item_date: '2027-01-19', time_label: 'Morning', sort_order: 1, title: 'Wat Pho, Grand Palace & Wat Arun', category: 'sight', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Wat Pho & Grand Palace', lat: 13.7465, lng: 100.493, notes: 'Dress code: cover shoulders and knees.', url: null, created_by: 1, updated_at: nowIso }
];

export const FALLBACK_DOCS: DocItem[] = [
  { id: 1, kind: 'visa', city_id: null, title: 'Laos Tourist eVisa — Print Approval', due_date: '2027-01-01', remind_date: '2026-12-20', remind_time: null, url: 'https://laoevisa.gov.la', notes: 'Apply early and carry a printed copy.', checked_by: [], sort_order: 1, created_by: null },
  { id: 2, kind: 'visa', city_id: 5, title: 'Thailand Digital Arrival Card (TDAC)', due_date: '2027-01-18', remind_date: '2027-01-15', remind_time: '09:00', url: 'https://tdac.immigration.go.th', notes: 'Submit 1–3 days before arriving in Bangkok.', checked_by: [], sort_order: 2, created_by: null },
  { id: 5, kind: 'ticket', city_id: 3, title: 'Laos–China Railway (Vientiane → Luang Prabang)', due_date: '2027-01-14', remind_date: '2027-01-11', remind_time: '06:30', url: null, notes: 'Tickets open 3 days before departure at 6:30 AM Laos time.', track_per_person: false, traveler_ids: [1, 2, 3, 4], responsible_ids: [1], checked_by: [], sort_order: 1, created_by: 1 },
  { id: 3, kind: 'shopping', city_id: null, title: 'Travel adapter & power bank', due_date: null, url: null, notes: null, checked_by: [], sort_order: 10, created_by: 1 },
  { id: 4, kind: 'shopping', city_id: null, title: 'Local snacks & souvenirs', due_date: null, url: null, notes: null, checked_by: [], sort_order: 11, created_by: 1 }
];

export const FALLBACK_TRANSPORT_BOOKINGS: TransportBooking[] = [
  {
    id: 1,
    kind: 'boat',
    city_id: 1,
    title: 'Hong Kong → Macau Ferry',
    provider: 'Cotai Water Jet',
    reference_no: 'CWJ-1042',
    start_date: '2027-01-06',
    end_date: null,
    start_time_label: '8:30 AM',
    end_time_label: '9:30 AM',
    origin_label: 'Hong Kong Macau Ferry Terminal (Sheung Wan)',
    destination_label: 'Taipa Ferry Terminal, Macau',
    origin_lat: 22.2886,
    origin_lng: 114.1518,
    seat_or_vehicle: 'Cotai Class · Upper Deck',
    traveler_ids: [1, 2, 3, 4],
    url: null,
    notes: 'Direct ferry after landing at HKG. Keep passports handy for Macau immigration.',
    sort_order: 1
  },
  {
    id: 2,
    kind: 'bus',
    city_id: 2,
    title: 'HZMB Shuttle Bus (Macau → Hong Kong)',
    provider: 'HZMB Golden Bus',
    reference_no: 'HZMB-DAY',
    start_date: '2027-01-08',
    end_date: null,
    start_time_label: '10:00 AM',
    end_time_label: '10:45 AM',
    origin_label: 'HZMB Macau Port',
    destination_label: 'HZMB Hong Kong Port',
    origin_lat: 22.2043,
    origin_lng: 113.5718,
    seat_or_vehicle: 'Frequent departures every 10–15 min',
    traveler_ids: [1, 2, 3, 4, 5],
    url: null,
    notes: 'Cross-bridge shuttle option if ferries are delayed or sold out.',
    sort_order: 2
  },
  {
    id: 3,
    kind: 'train',
    city_id: 4,
    title: 'Vientiane → Luang Prabang',
    provider: 'Laos–China Railway (LCR)',
    reference_no: 'C82',
    start_date: '2027-01-14',
    end_date: null,
    start_time_label: '12:00 PM',
    end_time_label: '2:00 PM',
    origin_label: 'Vientiane Railway Station',
    destination_label: 'Luang Prabang Railway Station',
    origin_lat: 18.0468,
    origin_lng: 102.7073,
    seat_or_vehicle: 'First Class · Car 4',
    traveler_ids: [1, 2, 3, 4],
    url: null,
    notes: 'Arrive 45 min early for passport & baggage security screening.',
    sort_order: 3
  },
  {
    id: 4,
    kind: 'car_rental',
    city_id: 5,
    title: 'Group Van Rental (Day Excursions)',
    provider: 'Bangkok Demo Rentals',
    reference_no: 'BKK-VAN-77',
    start_date: '2027-01-19',
    end_date: '2027-01-20',
    start_time_label: '9:00 AM',
    end_time_label: '6:00 PM',
    origin_label: 'Lumpini Park Demo Hotel Lobby',
    destination_label: 'Same as pickup',
    origin_lat: 13.7294,
    origin_lng: 100.5332,
    seat_or_vehicle: 'Toyota Commuter 9-Seater Van',
    traveler_ids: [1, 2, 3, 4, 5],
    url: null,
    notes: 'Sample car rental preview card — edit or replace with your booking confirmation.',
    sort_order: 4
  }
];

export function createFallbackTripData(): TripData {
  return {
    travelers: FALLBACK_TRAVELERS,
    cities: FALLBACK_CITIES,
    stays: FALLBACK_STAYS,
    itineraryItems: FALLBACK_ITINERARY,
    flights: FALLBACK_FLIGHTS,
    transportBookings: FALLBACK_TRANSPORT_BOOKINGS,
    docs: FALLBACK_DOCS,
    checkIns: [],
    travelDays: [],
    lastSyncedAt: null
  };
}
