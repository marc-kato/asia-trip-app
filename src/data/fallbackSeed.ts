import type { City, DocItem, Flight, ItineraryItem, Stay, Traveler } from './types';

export interface TripData {
  travelers: Traveler[];
  cities: City[];
  stays: Stay[];
  itineraryItems: ItineraryItem[];
  flights: Flight[];
  docs: DocItem[];
  lastSyncedAt: string | null;
}

export const FALLBACK_TRAVELERS: Traveler[] = [
  { id: 1, auth_user_id: null, email: 'Marc.Kato@comcast.net', display_name: 'Marc', initials: 'MK', color: '#0f766e', role: 'admin' },
  { id: 2, auth_user_id: null, email: null, display_name: 'Manila', initials: 'MN', color: '#0d9488', role: 'editor' },
  { id: 3, auth_user_id: null, email: null, display_name: 'Latda', initials: 'LA', color: '#2563eb', role: 'editor' },
  { id: 4, auth_user_id: null, email: null, display_name: 'Whit', initials: 'WH', color: '#1d4ed8', role: 'editor' },
  { id: 5, auth_user_id: null, email: null, display_name: 'David', initials: 'DV', color: '#d97706', role: 'editor' },
  { id: 6, auth_user_id: null, email: null, display_name: 'Victoria', initials: 'VC', color: '#9333ea', role: 'editor' },
  { id: 7, auth_user_id: null, email: null, display_name: 'Alex', initials: 'AX', color: '#7c3aed', role: 'editor' },
  { id: 8, auth_user_id: null, email: null, display_name: 'Dree', initials: 'DR', color: '#db2777', role: 'editor' },
  { id: 9, auth_user_id: null, email: null, display_name: 'Sharon', initials: 'SH', color: '#059669', role: 'editor' },
  { id: 10, auth_user_id: null, email: null, display_name: 'Miya', initials: 'MY', color: '#10b981', role: 'editor' },
  { id: 11, auth_user_id: null, email: null, display_name: 'Annie', initials: 'AN', color: '#16a34a', role: 'editor' },
  { id: 12, auth_user_id: null, email: null, display_name: 'Victor', initials: 'VT', color: '#ea580c', role: 'editor' },
  { id: 13, auth_user_id: null, email: null, display_name: 'Boun', initials: 'BN', color: '#4f46e5', role: 'editor' },
  { id: 14, auth_user_id: null, email: null, display_name: 'Sim', initials: 'SM', color: '#6366f1', role: 'editor' }
];

export const FALLBACK_CITIES: City[] = [
  { id: 1, slug: 'macau', name: 'Macau', country: 'Macau SAR', sort_order: 1, start_date: '2027-01-06', end_date: '2027-01-08', center_lat: 22.1987, center_lng: 113.5439, transit_tips: 'Taxi; ferries between HK & Macau run every 15–30 min until 11:59 PM', exchange_tips: 'Exchange money at Tsim Sha Tsui or near Lisboa' },
  { id: 2, slug: 'hong-kong', name: 'Hong Kong', country: 'Hong Kong', sort_order: 2, start_date: '2027-01-08', end_date: '2027-01-11', center_lat: 22.2855, center_lng: 114.1577, transit_tips: 'MTR or Taxi; Star Ferry across Victoria Harbour', exchange_tips: 'Exchange money at Casa De Cambio or near Lisboa' },
  { id: 3, slug: 'vientiane', name: 'Vientiane', country: 'Laos', sort_order: 3, start_date: '2027-01-11', end_date: '2027-01-14', center_lat: 17.9757, center_lng: 102.6331, transit_tips: 'Kokkok Move ride app; Laos–China Railway to Luang Prabang', exchange_tips: 'Exchange money at banks or in Vientiane' },
  { id: 4, slug: 'luang-prabang', name: 'Luang Prabang', country: 'Laos', sort_order: 4, start_date: '2027-01-14', end_date: '2027-01-18', center_lat: 19.8856, center_lng: 102.1347, transit_tips: 'Tuk-tuk, walking, and chartered Mekong river boat', exchange_tips: 'Keep cash on hand for morning & night markets' },
  { id: 5, slug: 'bangkok', name: 'Bangkok', country: 'Thailand', sort_order: 5, start_date: '2027-01-18', end_date: '2027-01-21', center_lat: 13.7308, center_lng: 100.5418, transit_tips: 'Bolt, Muvmi (electric tuk-tuk), BTS Skytrain & MRT', exchange_tips: 'Exchange money at SuperRich' }
];

export const FALLBACK_STAYS: Stay[] = [
  { id: 1, city_id: 1, name: 'The St. Regis Macao @ The Londoner', address: 'The Londoner Macao, Estrada do Istmo, Cotai, Macau', lat: 22.1456, lng: 113.5653, check_in: '2027-01-06', check_out: '2027-01-08', traveler_ids: [1, 2, 3, 4, 6, 5], notes: '30-minute walk to Broadway Food Street' },
  { id: 2, city_id: 2, name: 'Motto by Hilton Hong Kong Soho', address: '83 Jervois St, Sheung Wan, Hong Kong', lat: 22.2853, lng: 114.1503, check_in: '2027-01-08', check_out: '2027-01-11', traveler_ids: [1, 2, 3, 4], notes: 'Close to Sheung Wan MTR & Soho dining' },
  { id: 3, city_id: 2, name: 'Eco Tree Hotel Sheung Wan', address: '156-160 Des Voeux Rd West, Sai Ying Pun, Hong Kong', lat: 22.2881, lng: 114.1422, check_in: '2027-01-08', check_out: '2027-01-11', traveler_ids: [5], notes: 'Short walk from Motto by Hilton Soho' },
  { id: 4, city_id: 3, name: 'Amari Vientiane', address: 'Fa Ngum Rd, Vientiane, Laos', lat: 17.9632, lng: 102.6015, check_in: '2027-01-11', check_out: '2027-01-14', traveler_ids: [1, 2, 3, 4, 5], notes: 'Near Vientiane Night Market & Mekong riverside' },
  { id: 5, city_id: 3, name: 'Vientiane Airbnb', address: 'Vientiane, Laos (update exact address once confirmed)', lat: 17.9667, lng: 102.6131, check_in: '2027-01-11', check_out: '2027-01-14', traveler_ids: [9, 10], notes: 'Add confirmed Airbnb address in app' },
  { id: 6, city_id: 4, name: 'V Maison Boutique Hotel', address: 'Ban Wat Sene, Luang Prabang, Laos', lat: 19.8936, lng: 102.1387, check_in: '2027-01-14', check_out: '2027-01-18', traveler_ids: [1, 2, 3, 4], notes: 'Walking distance to Night Market & Mount Phousi' },
  { id: 7, city_id: 4, name: 'Elegant Boutique Hotel', address: 'Luang Prabang, Laos', lat: 19.8904, lng: 102.1361, check_in: '2027-01-14', check_out: '2027-01-18', traveler_ids: [9, 10, 11], notes: 'Central Luang Prabang' },
  { id: 8, city_id: 4, name: 'Airbnb near Elegant Boutique', address: 'Near Elegant Boutique Hotel, Luang Prabang, Laos', lat: 19.8908, lng: 102.1366, check_in: '2027-01-14', check_out: '2027-01-18', traveler_ids: [5, 12], notes: 'Update exact pin/address once confirmed' },
  { id: 9, city_id: 5, name: 'Crowne Plaza Bangkok Lumpini Park', address: '952 Rama IV Rd, Suriya Wong, Bang Rak, Bangkok 10500', lat: 13.7294, lng: 100.5332, check_in: '2027-01-18', check_out: '2027-01-21', traveler_ids: [1, 2, 3, 4, 5], notes: 'Steps from Silom, Sala Daeng BTS & Lumpini Park' }
];

export const FALLBACK_FLIGHTS: Flight[] = [
  {
    id: 1,
    route: 'SFO → HKG',
    flight_date: '2027-01-04',
    airline: 'Cathay Pacific',
    flight_no: 'CX873',
    depart_label: 'Mon Jan 4 · 11:55 PM (verify 10:55 vs 11:55 PM)',
    arrive_label: 'Wed Jan 6 · 6:20 AM (+2)',
    seats: [
      { name: 'Manila', seat: '50K' },
      { name: 'Marc', seat: '50J' },
      { name: 'Latda', seat: '50G' },
      { name: 'Whit', seat: '50H' },
      { name: 'David', seat: '50D (or CX879 11:25 AM)' },
      { name: 'Victoria', seat: '34D' },
      { name: 'Alex', seat: '34E' }
    ],
    baggage_note: 'Nonstop to Hong Kong',
    notes: 'David picks up van at Thrifty SMF to drive group to SFO.',
    sort_order: 1
  },
  {
    id: 2,
    route: 'HKG → BKK → VTE',
    flight_date: '2027-01-11',
    airline: 'Thai Airways (verify vs HK Express 704)',
    flight_no: 'TG603 / TG570',
    depart_label: 'Mon Jan 11 · 7:55 AM',
    arrive_label: 'Mon Jan 11 · 1:05 PM',
    seats: [
      { name: 'Manila', seat: '49K / 47K' },
      { name: 'Marc', seat: '47J / 47J' },
      { name: 'Latda', seat: '50C / 46C' },
      { name: 'Whit', seat: '50H / 46H' },
      { name: 'David', seat: '51H / 45C' },
      { name: 'Victoria', seat: '51C / 45H' },
      { name: 'Alex', seat: '51B / 47H' }
    ],
    baggage_note: 'Carry-on limit: 56cm x 45cm x 25cm, 7kg (15 lbs)',
    notes: '1 stop in Bangkok (BKK).',
    sort_order: 2
  },
  {
    id: 3,
    route: 'LPQ → BKK',
    flight_date: '2027-01-18',
    airline: 'Lao Airlines (verify vs Bangkok Airways 942)',
    flight_no: 'QV / PG942',
    depart_label: 'Mon Jan 18 · 7:40 AM (or 1:45 PM PG942)',
    arrive_label: 'Mon Jan 18 · 9:40 AM (or 4:00 PM)',
    seats: [
      { name: 'Manila', seat: '2C' },
      { name: 'Marc', seat: '2D' },
      { name: 'Latda', seat: '3C' },
      { name: 'Whit', seat: '3D' },
      { name: 'Victoria', seat: '4C' },
      { name: 'Dree', seat: 'TBD' },
      { name: 'Alex', seat: 'TBD' }
    ],
    baggage_note: 'Nonstop to Bangkok',
    notes: 'Verify final airline/time between Flights/Hotels and Group Itinerary tabs.',
    sort_order: 3
  },
  {
    id: 4,
    route: 'BKK → TPE → SFO',
    flight_date: '2027-01-21',
    airline: 'EVA Air',
    flight_no: 'BR028',
    depart_label: 'Thu Jan 21 · 5:15 PM',
    arrive_label: 'Thu Jan 21 · 6:40 PM',
    seats: [
      { name: 'Manila', seat: '51H / 48B' },
      { name: 'Marc', seat: '51J / 48C' },
      { name: 'Latda', seat: '51G / 48D' },
      { name: 'Whit', seat: '52H / 49D' }
    ],
    baggage_note: '1 stop in Taipei (TPE)',
    notes: 'Boun & Sim return home Jan 22 at 5:50 PM on China Airlines. David continues to Philippines.',
    sort_order: 4
  }
];

const nowIso = new Date().toISOString();

export const FALLBACK_ITINERARY: ItineraryItem[] = [
  { id: 1, city_id: 1, item_date: '2027-01-06', time_label: 'Morning', sort_order: 1, title: 'Land in HK & take ferry to Macau', category: 'transit', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Macau Ferry Terminal', lat: 22.1973, lng: 113.5594, notes: 'CX873 arrives 6:20 AM. Take direct boat to Macau and check into St. Regis @ The Londoner.', url: null, created_by: 1, updated_at: nowIso },
  { id: 2, city_id: 1, item_date: '2027-01-06', time_label: 'Afternoon', sort_order: 2, title: 'New Yaohan Shopping & Broadway Food Street', category: 'food', status: 'tentative', scope: 'all', traveler_ids: [], location_name: 'Broadway Food Street Macau', lat: 22.1436, lng: 113.5567, notes: '30-minute walk from hotel.', url: null, created_by: 1, updated_at: nowIso },
  { id: 3, city_id: 1, item_date: '2027-01-06', time_label: 'Night', sort_order: 3, title: 'Speakeasies & Live Music', category: 'bars', status: 'idea', scope: 'all', traveler_ids: [], location_name: 'Cotai / Macau Peninsula', lat: 22.1476, lng: 113.5597, notes: 'Long Bar, APD, Vida Rica; Live Music: Vasco Bar, Ritz-Carlton 51st Floor, The Roadhouse.', url: null, created_by: 1, updated_at: nowIso },
  { id: 4, city_id: 1, item_date: '2027-01-07', time_label: 'Daytime', sort_order: 1, title: "Lord Stow's Custard Tart, St. Paul's Ruins & Senado Square", category: 'sight', status: 'tentative', scope: 'all', traveler_ids: [], location_name: "Ruins of St. Paul's", lat: 22.1976, lng: 113.5409, notes: 'Close to Grand Buffet at Lisboa. Optional: Jade Dragon (3* ~$60) & Fortaleza do Monte night view.', url: null, created_by: 1, updated_at: nowIso },
  { id: 5, city_id: 1, item_date: '2027-01-07', time_label: '6:30 PM', sort_order: 2, title: 'Grand Buffet at Grand Lisboa', category: 'food', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Grand Lisboa Macau', lat: 22.1906, lng: 113.5435, notes: 'Group dinner buffet at 6:30 PM.', url: null, created_by: 1, updated_at: nowIso },

  { id: 6, city_id: 2, item_date: '2027-01-08', time_label: 'Morning', sort_order: 1, title: 'Take ferry from Macau to Hong Kong', category: 'transit', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Hong Kong Macau Ferry Terminal', lat: 22.2886, lng: 114.1518, notes: 'Ferries depart every 15–30 min until 11:59 PM. Walk/taxi to Sheung Wan hotels.', url: null, created_by: 1, updated_at: nowIso },
  { id: 7, city_id: 2, item_date: '2027-01-08', time_label: 'Afternoon', sort_order: 2, title: 'Bakehouse Sourdough Egg Tart & Tung Po Kitchen', category: 'food', status: 'tentative', scope: 'all', traveler_ids: [], location_name: 'Bakehouse Central / Soho', lat: 22.282, lng: 114.1544, notes: 'Must-try sourdough egg tarts + local dai pai dong dinner.', url: null, created_by: 1, updated_at: nowIso },
  { id: 8, city_id: 2, item_date: '2027-01-09', time_label: '4:30 PM', sort_order: 1, title: 'Peak Tram (Before Sunset) & Star Ferry', category: 'sight', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Peak Tram Lower Terminus', lat: 22.2777, lng: 114.1592, notes: 'Go before sunset to see Victoria Harbour in both day and night. Pair with Star Ferry & Harbour City Mall.', url: null, created_by: 1, updated_at: nowIso },
  { id: 9, city_id: 2, item_date: '2027-01-09', time_label: 'Daytime', sort_order: 2, title: 'Michelin Dim Sum & Noodles Hop', category: 'food', status: 'tentative', scope: 'all', traveler_ids: [], location_name: 'Din Tai Fung (Silvercord) / Kau Kee', lat: 22.2974, lng: 114.1695, notes: 'Din Tai Fung (Silvercord), Tim Ho Wan (char siu), One Dim Sum, Kau Kee brisket noodles.', url: null, created_by: 1, updated_at: nowIso },
  { id: 10, city_id: 2, item_date: '2027-01-09', time_label: 'Flexible', sort_order: 3, title: 'Optional Sights & Nightlife', category: 'activity', status: 'idea', scope: 'all', traveler_ids: [], location_name: 'Lan Kwai Fong / Wan Chai', lat: 22.2809, lng: 114.1556, notes: 'Uniqlo, Tian Tan Giant Buddha (260 steps), Wong Tai Sin Temple, Temple St Night Market; Bars: Wan Chai & Lan Kwai Fong.', url: null, created_by: 1, updated_at: nowIso },
  { id: 11, city_id: 2, item_date: '2027-01-10', time_label: 'Daytime', sort_order: 1, title: 'Hing Kee Clay Pot Rice, Cheung Hing Kee & Grocery Run', category: 'food', status: 'tentative', scope: 'all', traveler_ids: [], location_name: 'Hing Kee Clay Pot Rice', lat: 22.3095, lng: 114.1704, notes: 'Also ParknShop & Wellcome fresh grocery stores + Bakehouse sourdough egg tart.', url: 'https://youtube.com/shorts/NqWWewxKAzU?is=4kQZtOl04auMV6e5', created_by: 1, updated_at: nowIso },

  { id: 12, city_id: 3, item_date: '2027-01-11', time_label: '7:55 AM', sort_order: 1, title: 'Fly HKG → BKK → Wattay VTE (Arrive 1:05 PM)', category: 'transit', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Wattay International Airport (VTE)', lat: 17.9883, lng: 102.5633, notes: 'Check into Amari Vientiane / Airbnb.', url: null, created_by: 1, updated_at: nowIso },
  { id: 13, city_id: 3, item_date: '2027-01-11', time_label: 'Evening', sort_order: 2, title: 'Meet Boun & Sim for Dinner + Vientiane Night Market', category: 'food', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Vientiane Night Market', lat: 17.9613, lng: 102.6067, notes: 'Followed by optional Bars / Karaoke.', url: null, created_by: 1, updated_at: nowIso },
  { id: 14, city_id: 3, item_date: '2027-01-12', time_label: 'All Day', sort_order: 1, title: "Manila's Birthday! Markets & Wind West 70s/80s Bar", category: 'special', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Talat Sao Morning Market', lat: 17.9659, lng: 102.6143, notes: 'Talat Sao, Thong Khan Kham, Dao Heuang markets, Vientiane Center Mall, Wind West 70s/80s Bar.', url: null, created_by: 1, updated_at: nowIso },
  { id: 15, city_id: 3, item_date: '2027-01-13', time_label: 'Morning', sort_order: 1, title: 'Community Service @ Local Elementary School', category: 'special', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Vientiane', lat: 17.9757, lng: 102.6331, notes: "Followed by party at Mom & Dad's farmhouse.", url: null, created_by: 1, updated_at: nowIso },

  { id: 16, city_id: 4, item_date: '2027-01-14', time_label: '12:00 PM', sort_order: 1, title: 'Laos–China Train to Luang Prabang', category: 'transit', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Luang Prabang Railway Station', lat: 19.8669, lng: 102.1897, notes: '12:00 PM train from Vientiane. Check into V Maison / Elegant Boutique / Airbnb.', url: null, created_by: 1, updated_at: nowIso },
  { id: 17, city_id: 4, item_date: '2027-01-14', time_label: 'Sunset', sort_order: 2, title: 'Mount Phousi & Luang Prabang Night Market', category: 'sight', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Mount Phousi', lat: 19.8899, lng: 102.1367, notes: 'Morning Market 5 AM–12 PM, Night Market 5–10 PM, Street Night Market 6–11 PM.', url: null, created_by: 1, updated_at: nowIso },
  { id: 18, city_id: 4, item_date: '2027-01-15', time_label: 'Daytime', sort_order: 1, title: 'Kuang Si Waterfalls, Bear Sanctuary & Hmong Village', category: 'sight', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Kuang Si Waterfalls', lat: 19.7494, lng: 101.9923, notes: 'Reminder: submit Laos digital departure card & Thai TDAC arrival card today!', url: null, created_by: 1, updated_at: nowIso },
  { id: 19, city_id: 4, item_date: '2027-01-16', time_label: 'Daytime', sort_order: 1, title: "Charter Boat along the Mekong (Tour Uncle Mo's Village)", category: 'special', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Mekong River Pier', lat: 19.8925, lng: 102.1338, notes: 'Full group river excursion.', url: null, created_by: 1, updated_at: nowIso },
  { id: 20, city_id: 4, item_date: '2027-01-17', time_label: 'Morning', sort_order: 1, title: 'Lazy Day / Brunch', category: 'food', status: 'tentative', scope: 'all', traveler_ids: [], location_name: 'Luang Prabang Old Town', lat: 19.8913, lng: 102.1359, notes: 'Easy recovery day before flying to Bangkok.', url: null, created_by: 1, updated_at: nowIso },
  { id: 21, city_id: 4, item_date: '2027-01-17', time_label: 'PM', sort_order: 2, title: 'Boun & Sim return to Vientiane', category: 'transit', status: 'confirmed', scope: 'individual', traveler_ids: [13, 14], location_name: 'Luang Prabang', lat: 19.8856, lng: 102.1347, notes: 'B&S return to VTE in the afternoon; rejoin group in Bangkok on Jan 19.', url: null, created_by: 1, updated_at: nowIso },

  { id: 22, city_id: 5, item_date: '2027-01-18', time_label: 'Daytime', sort_order: 1, title: 'Fly LPQ → BKK + Patpong / Silom Rooftops', category: 'transit', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Crowne Plaza Lumpini / Silom', lat: 13.7289, lng: 100.5327, notes: 'Patpong Night Market, Soi Thaniya (Little Tokyo), Silom Soi 4, Convent Rd. Rooftops: Spire, 1970 Bar, Marcus Bar.', url: null, created_by: 1, updated_at: nowIso },
  { id: 23, city_id: 5, item_date: '2027-01-19', time_label: 'Morning', sort_order: 1, title: 'Lalai Sap Market · Wat Pho · Grand Palace · Wat Arun', category: 'sight', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Wat Pho & Grand Palace', lat: 13.7465, lng: 100.493, notes: 'IMPORTANT DRESS CODE: Must cover shoulders and knees!', url: null, created_by: 1, updated_at: nowIso },
  { id: 24, city_id: 5, item_date: '2027-01-19', time_label: 'Evening', sort_order: 2, title: 'Muay Thai (Rajadamnern) or Chinatown / Soi Nana Bars', category: 'bars', status: 'tentative', scope: 'all', traveler_ids: [], location_name: 'Soi Nana Chinatown / Banthat Thong', lat: 13.7407, lng: 100.5112, notes: 'Check Rajadamnern Stadium schedule. Boun & Sim arrive in Bangkok in the PM.', url: null, created_by: 1, updated_at: nowIso },
  { id: 25, city_id: 5, item_date: '2027-01-20', time_label: 'All Day', sort_order: 1, title: 'Or Tor Kor Market, Sea Life Aquarium & Herping Night Hike', category: 'sight', status: 'tentative', scope: 'all', traveler_ids: [], location_name: 'Or Tor Kor Market', lat: 13.7966, lng: 100.548, notes: 'Or Tor Kor Market (6 AM–6 PM), Klong Toei Fresh Market, Sea Life Aquarium, Bangkok Herping Tour.', url: null, created_by: 1, updated_at: nowIso },
  { id: 26, city_id: 5, item_date: '2027-01-21', time_label: '5:15 PM', sort_order: 1, title: 'Srinagarindra Night Market / EVA Air BR028 Return to SFO', category: 'transit', status: 'confirmed', scope: 'all', traveler_ids: [], location_name: 'Srinagarindra Train Night Market', lat: 13.6934, lng: 100.6512, notes: 'Main group departs BKK 5:15 PM → SFO 6:40 PM. Srinagarindra (2,000 stalls) for anyone staying later.', url: null, created_by: 1, updated_at: nowIso }
];

export const FALLBACK_DOCS: DocItem[] = [
  { id: 1, kind: 'visa', city_id: null, title: 'Laos Tourist eVisa ($50) — PRINT Approval', due_date: '2027-01-01', url: 'https://laoevisa.gov.la', notes: 'Apply early and bring a printed copy of the approval.', checked_by: [], sort_order: 1, created_by: null },
  { id: 2, kind: 'visa', city_id: 3, title: 'Laos Digital Arrival Card (Free)', due_date: '2027-01-08', url: 'https://www.immigration.gov.la', notes: 'Complete 3 days before arriving in Vientiane.', checked_by: [], sort_order: 2, created_by: null },
  { id: 3, kind: 'visa', city_id: 4, title: 'Laos Digital Departure Card (Free)', due_date: '2027-01-15', url: 'https://www.immigration.gov.la', notes: 'Complete before departing Luang Prabang.', checked_by: [], sort_order: 3, created_by: null },
  { id: 4, kind: 'visa', city_id: 5, title: 'Thailand Digital Arrival Card — TDAC (Free)', due_date: '2027-01-15', url: 'https://tdac.immigration.go.th', notes: 'No visa required for U.S. passport holders. Submit 1–3 days before arriving in Bangkok.', checked_by: [], sort_order: 4, created_by: null },
  { id: 5, kind: 'shopping', city_id: null, title: 'Elephant pants', due_date: null, url: null, notes: "David's list (from Sheet3)", checked_by: [], sort_order: 10, created_by: 5 },
  { id: 6, kind: 'shopping', city_id: null, title: '2 Krok Mai wood mortar and pestle', due_date: null, url: null, notes: "David's list (from Sheet3)", checked_by: [], sort_order: 11, created_by: 5 },
  { id: 7, kind: 'shopping', city_id: null, title: 'Local snacks', due_date: null, url: null, notes: "David's list (from Sheet3)", checked_by: [], sort_order: 12, created_by: 5 },
  { id: 8, kind: 'shopping', city_id: null, title: 'Ornaments', due_date: null, url: null, notes: "David's list (from Sheet3)", checked_by: [], sort_order: 13, created_by: 5 },
  { id: 9, kind: 'shopping', city_id: null, title: 'Basketball shorts', due_date: null, url: null, notes: "David's list (from Sheet3)", checked_by: [], sort_order: 14, created_by: 5 }
];

export function createFallbackTripData(): TripData {
  return {
    travelers: FALLBACK_TRAVELERS,
    cities: FALLBACK_CITIES,
    stays: FALLBACK_STAYS,
    itineraryItems: FALLBACK_ITINERARY,
    flights: FALLBACK_FLIGHTS,
    docs: FALLBACK_DOCS,
    lastSyncedAt: null
  };
}
