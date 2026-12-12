-- ============================================================================
-- Asia 2027 Group Travel App — Initial Seed Data (from Asia 2027 Google Sheet)
-- Note: Booking reference numbers have been omitted for privacy.
-- Add each traveler's real email in public.travelers before inviting them!
-- ============================================================================

-- 1. Travelers (Marc is pre-configured as admin; add emails for others when ready)
insert into public.travelers (display_name, initials, color, role, email)
values
  ('Marc',     'MK', '#0f766e', 'admin',  'Marc.Kato@comcast.net'),
  ('Manila',   'MN', '#0d9488', 'editor', null),
  ('Latda',    'LA', '#2563eb', 'editor', null),
  ('Whit',     'WH', '#1d4ed8', 'editor', null),
  ('David',    'DV', '#d97706', 'editor', null),
  ('Victoria', 'VC', '#9333ea', 'editor', null),
  ('Alex',     'AX', '#7c3aed', 'editor', null),
  ('Dree',     'DR', '#db2777', 'editor', null),
  ('Sharon',   'SH', '#059669', 'editor', null),
  ('Miya',     'MY', '#10b981', 'editor', null),
  ('Annie',    'AN', '#16a34a', 'editor', null),
  ('Victor',   'VT', '#ea580c', 'editor', null),
  ('Boun',     'BN', '#4f46e5', 'editor', null),
  ('Sim',      'SM', '#6366f1', 'editor', null)
on conflict (display_name) do nothing;

-- 2. Cities
insert into public.cities (slug, name, country, sort_order, start_date, end_date, center_lat, center_lng, transit_tips, exchange_tips)
values
  ('macau',         'Macau',         'Macau SAR', 1, '2027-01-06', '2027-01-08', 22.1987, 113.5439, 'Taxi; ferries between HK & Macau run every 15–30 min until 11:59 PM', 'Exchange money at Tsim Sha Tsui or near Lisboa'),
  ('hong-kong',     'Hong Kong',     'Hong Kong', 2, '2027-01-08', '2027-01-11', 22.2855, 114.1577, 'MTR or Taxi; Star Ferry across Victoria Harbour', 'Exchange money at Casa De Cambio or near Lisboa'),
  ('vientiane',     'Vientiane',     'Laos',      3, '2027-01-11', '2027-01-14', 17.9757, 102.6331, 'Kokkok Move ride app; Laos–China Railway to Luang Prabang', 'Exchange money at banks or in Vientiane'),
  ('luang-prabang', 'Luang Prabang', 'Laos',      4, '2027-01-14', '2027-01-18', 19.8856, 102.1347, 'Tuk-tuk, walking, and chartered Mekong river boat', 'Keep cash on hand for morning & night markets'),
  ('bangkok',       'Bangkok',       'Thailand',  5, '2027-01-18', '2027-01-21', 13.7308, 100.5418, 'Bolt, Muvmi (electric tuk-tuk), BTS Skytrain & MRT', 'Exchange money at SuperRich')
on conflict (slug) do nothing;

-- 3. Stays (Hotels & Airbnbs)
insert into public.stays (city_id, name, address, lat, lng, check_in, check_out, traveler_ids, notes)
select
  c.id,
  s.name,
  s.address,
  s.lat,
  s.lng,
  s.check_in,
  s.check_out,
  (select coalesce(array_agg(t.id), '{}') from public.travelers t where t.display_name = any(s.guest_names)),
  s.notes
from (
  values
    ('macau',         'The St. Regis Macao @ The Londoner', 'The Londoner Macao, Estrada do Istmo, Cotai, Macau',          22.1456, 113.5653, '2027-01-06'::date, '2027-01-08'::date, array['Marc','Manila','Latda','Whit','Victoria','David'], '30-minute walk to Broadway Food Street'),
    ('hong-kong',     'Motto by Hilton Hong Kong Soho',     '83 Jervois St, Sheung Wan, Hong Kong',                        22.2853, 114.1503, '2027-01-08'::date, '2027-01-11'::date, array['Marc','Manila','Latda','Whit'],                    'Close to Sheung Wan MTR & Soho dining'),
    ('hong-kong',     'Eco Tree Hotel Sheung Wan',          '156-160 Des Voeux Rd West, Sai Ying Pun, Hong Kong',          22.2881, 114.1422, '2027-01-08'::date, '2027-01-11'::date, array['David'],                                           'Short walk from Motto by Hilton Soho'),
    ('vientiane',     'Amari Vientiane',                    'Fa Ngum Rd, Vientiane, Laos',                                 17.9632, 102.6015, '2027-01-11'::date, '2027-01-14'::date, array['Marc','Manila','Latda','Whit','David'],            'Near Vientiane Night Market & Mekong riverside'),
    ('vientiane',     'Vientiane Airbnb',                   'Vientiane, Laos (update exact address once confirmed)',        17.9667, 102.6131, '2027-01-11'::date, '2027-01-14'::date, array['Sharon','Miya'],                                   'Add confirmed Airbnb address in app'),
    ('luang-prabang', 'V Maison Boutique Hotel',            'Ban Wat Sene, Luang Prabang, Laos',                           19.8936, 102.1387, '2027-01-14'::date, '2027-01-18'::date, array['Marc','Manila','Latda','Whit'],                    'Walking distance to Night Market & Mount Phousi'),
    ('luang-prabang', 'Elegant Boutique Hotel',             'Luang Prabang, Laos',                                         19.8904, 102.1361, '2027-01-14'::date, '2027-01-18'::date, array['Sharon','Miya','Annie'],                           'Central Luang Prabang'),
    ('luang-prabang', 'Airbnb near Elegant Boutique',       'Near Elegant Boutique Hotel, Luang Prabang, Laos',            19.8908, 102.1366, '2027-01-14'::date, '2027-01-18'::date, array['David','Victor'],                                  'Update exact pin/address once confirmed'),
    ('bangkok',       'Crowne Plaza Bangkok Lumpini Park',  '952 Rama IV Rd, Suriya Wong, Bang Rak, Bangkok 10500',        13.7294, 100.5332, '2027-01-18'::date, '2027-01-21'::date, array['Marc','Manila','Latda','Whit','David'],            'Steps from Silom, Sala Daeng BTS & Lumpini Park')
) as s(city_slug, name, address, lat, lng, check_in, check_out, guest_names, notes)
join public.cities c on c.slug = s.city_slug;

-- 4. Flights & Seat Assignments
insert into public.flights (route, flight_date, airline, flight_no, depart_label, arrive_label, seats, baggage_note, notes, sort_order)
values
  (
    'SFO → HKG', '2027-01-04', 'Cathay Pacific', 'CX873',
    'Mon Jan 4 · 11:55 PM (verify 10:55 vs 11:55 PM)', 'Wed Jan 6 · 6:20 AM (+2)',
    '[{"name":"Manila","seat":"50K"},{"name":"Marc","seat":"50J"},{"name":"Latda","seat":"50G"},{"name":"Whit","seat":"50H"},{"name":"David","seat":"50D (or CX879 11:25 AM)"},{"name":"Victoria","seat":"34D"},{"name":"Alex","seat":"34E"}]'::jsonb,
    'Nonstop to Hong Kong', 'David picks up van at Thrifty SMF to drive group to SFO.', 1
  ),
  (
    'HKG → BKK → VTE', '2027-01-11', 'Thai Airways (verify vs HK Express 704)', 'TG603 / TG570',
    'Mon Jan 11 · 7:55 AM', 'Mon Jan 11 · 1:05 PM',
    '[{"name":"Manila","seat":"49K / 47K"},{"name":"Marc","seat":"47J / 47J"},{"name":"Latda","seat":"50C / 46C"},{"name":"Whit","seat":"50H / 46H"},{"name":"David","seat":"51H / 45C"},{"name":"Victoria","seat":"51C / 45H"},{"name":"Alex","seat":"51B / 47H"}]'::jsonb,
    'Carry-on limit: 56cm x 45cm x 25cm, 7kg (15 lbs)', '1 stop in Bangkok (BKK).', 2
  ),
  (
    'LPQ → BKK', '2027-01-18', 'Lao Airlines (verify vs Bangkok Airways 942)', 'QV / PG942',
    'Mon Jan 18 · 7:40 AM (or 1:45 PM PG942)', 'Mon Jan 18 · 9:40 AM (or 4:00 PM)',
    '[{"name":"Manila","seat":"2C"},{"name":"Marc","seat":"2D"},{"name":"Latda","seat":"3C"},{"name":"Whit","seat":"3D"},{"name":"Victoria","seat":"4C"},{"name":"Dree","seat":"TBD"},{"name":"Alex","seat":"TBD"}]'::jsonb,
    'Nonstop to Bangkok', 'Verify final airline/time between Flights/Hotels and Group Itinerary tabs.', 3
  ),
  (
    'BKK → TPE → SFO', '2027-01-21', 'EVA Air', 'BR028',
    'Thu Jan 21 · 5:15 PM', 'Thu Jan 21 · 6:40 PM',
    '[{"name":"Manila","seat":"51H / 48B"},{"name":"Marc","seat":"51J / 48C"},{"name":"Latda","seat":"51G / 48D"},{"name":"Whit","seat":"52H / 49D"}]'::jsonb,
    '1 stop in Taipei (TPE)', 'Boun & Sim return home Jan 22 at 5:50 PM on China Airlines. David continues to Philippines.', 4
  );

-- 5. Itinerary Items (Group 'all' & Individual/Sub-group plans)
insert into public.itinerary_items (city_id, item_date, time_label, sort_order, title, category, status, scope, traveler_ids, location_name, lat, lng, notes, url)
select
  c.id,
  i.item_date::date,
  i.time_label,
  i.sort_order,
  i.title,
  i.category,
  i.status,
  i.scope,
  (select coalesce(array_agg(t.id), '{}') from public.travelers t where t.display_name = any(i.t_names)),
  i.location_name,
  i.lat,
  i.lng,
  i.notes,
  i.url
from (
  values
    -- Macau
    ('macau', '2027-01-06', 'Morning',   1, 'Land in HK & take ferry to Macau', 'transit', 'confirmed', 'all', array[]::text[], 'Macau Ferry Terminal', 22.1973, 113.5594, 'CX873 arrives 6:20 AM. Take direct boat to Macau and check into St. Regis @ The Londoner.', null),
    ('macau', '2027-01-06', 'Afternoon', 2, 'New Yaohan Shopping & Broadway Food Street', 'food', 'tentative', 'all', array[]::text[], 'Broadway Food Street Macau', 22.1436, 113.5567, '30-minute walk from hotel.', null),
    ('macau', '2027-01-06', 'Night',     3, 'Speakeasies & Live Music', 'bars', 'idea', 'all', array[]::text[], 'Cotai / Macau Peninsula', 22.1476, 113.5597, 'Long Bar, APD, Vida Rica; Live Music: Vasco Bar, Ritz-Carlton 51st Floor, The Roadhouse.', null),
    ('macau', '2027-01-07', 'Daytime',   1, 'Lord Stow''s Custard Tart, St. Paul''s Ruins & Senado Square', 'sight', 'tentative', 'all', array[]::text[], 'Ruins of St. Paul''s', 22.1976, 113.5409, 'Close to Grand Buffet at Lisboa. Optional: Jade Dragon (3* ~$60) & Fortaleza do Monte night view.', null),
    ('macau', '2027-01-07', '6:30 PM',   2, 'Grand Buffet at Grand Lisboa', 'food', 'confirmed', 'all', array[]::text[], 'Grand Lisboa Macau', 22.1906, 113.5435, 'Group dinner buffet at 6:30 PM.', null),

    -- Hong Kong
    ('hong-kong', '2027-01-08', 'Morning',   1, 'Take ferry from Macau to Hong Kong', 'transit', 'confirmed', 'all', array[]::text[], 'Hong Kong Macau Ferry Terminal', 22.2886, 114.1518, 'Ferries depart every 15–30 min until 11:59 PM. Walk/taxi to Sheung Wan hotels.', null),
    ('hong-kong', '2027-01-08', 'Afternoon', 2, 'Bakehouse Sourdough Egg Tart & Tung Po Kitchen', 'food', 'tentative', 'all', array[]::text[], 'Bakehouse Central / Soho', 22.2820, 114.1544, 'Must-try sourdough egg tarts + local dai pai dong dinner.', null),
    ('hong-kong', '2027-01-09', '4:30 PM',   1, 'Peak Tram (Before Sunset) & Star Ferry', 'sight', 'confirmed', 'all', array[]::text[], 'Peak Tram Lower Terminus', 22.2777, 114.1592, 'Go before sunset to see Victoria Harbour in both day and night. Pair with Star Ferry & Harbour City Mall.', null),
    ('hong-kong', '2027-01-09', 'Daytime',   2, 'Michelin Dim Sum & Noodles Hop', 'food', 'tentative', 'all', array[]::text[], 'Din Tai Fung (Silvercord) / Kau Kee', 22.2974, 114.1695, 'Din Tai Fung (Silvercord), Tim Ho Wan (char siu), One Dim Sum, Kau Kee brisket noodles.', null),
    ('hong-kong', '2027-01-09', 'Flexible',  3, 'Optional Sights & Nightlife', 'activity', 'idea', 'all', array[]::text[], 'Lan Kwai Fong / Wan Chai', 22.2809, 114.1556, 'Ideas: Uniqlo, Tian Tan Giant Buddha (260 steps), Wong Tai Sin Temple, Temple St Night Market; Bars: Wan Chai & Lan Kwai Fong.', null),
    ('hong-kong', '2027-01-10', 'Daytime',   1, 'Hing Kee Clay Pot Rice, Cheung Hing Kee & Grocery Run', 'food', 'tentative', 'all', array[]::text[], 'Hing Kee Clay Pot Rice', 22.3095, 114.1704, 'Also ParknShop & Wellcome fresh grocery stores + another Bakehouse egg tart stop.', 'https://youtube.com/shorts/NqWWewxKAzU?is=4kQZtOl04auMV6e5'),

    -- Vientiane
    ('vientiane', '2027-01-11', '7:55 AM',   1, 'Fly HKG → BKK → Wattay VTE (Arrive 1:05 PM)', 'transit', 'confirmed', 'all', array[]::text[], 'Wattay International Airport (VTE)', 17.9883, 102.5633, 'Check into Amari Vientiane / Airbnb. Relax before evening.', null),
    ('vientiane', '2027-01-11', 'Evening',   2, 'Meet Boun & Sim for Dinner + Vientiane Night Market', 'food', 'confirmed', 'all', array[]::text[], 'Vientiane Night Market', 17.9613, 102.6067, 'Followed by optional Bars / Karaoke.', null),
    ('vientiane', '2027-01-12', 'All Day',   1, 'Manila''s Birthday! Markets & Wind West 70s/80s Bar', 'special', 'confirmed', 'all', array[]::text[], 'Talat Sao Morning Market', 17.9659, 102.6143, 'Talat Sao morning market, Thong Khan Kham market, Dao Heuang market, Vientiane Center Mall, Wind West 70s/80s Bar.', null),
    ('vientiane', '2027-01-13', 'Morning',   1, 'Community Service @ Local Elementary School', 'special', 'confirmed', 'all', array[]::text[], 'Vientiane', 17.9757, 102.6331, 'Followed by party at Mom & Dad''s farmhouse.', null),

    -- Luang Prabang
    ('luang-prabang', '2027-01-14', '12:00 PM', 1, 'Laos–China Train to Luang Prabang', 'transit', 'confirmed', 'all', array[]::text[], 'Luang Prabang Railway Station', 19.8669, 102.1897, '12:00 PM train from Vientiane. Check into V Maison / Elegant Boutique / Airbnb.', null),
    ('luang-prabang', '2027-01-14', 'Sunset',   2, 'Mount Phousi & Luang Prabang Night Market', 'sight', 'confirmed', 'all', array[]::text[], 'Mount Phousi', 19.8899, 102.1367, 'Morning Market 5 AM–12 PM, Night Market 5–10 PM, Street Night Market 6–11 PM.', null),
    ('luang-prabang', '2027-01-15', 'Daytime',  1, 'Kuang Si Waterfalls, Bear Sanctuary & Hmong Village', 'sight', 'confirmed', 'all', array[]::text[], 'Kuang Si Waterfalls', 19.7494, 101.9923, 'Reminder: submit Laos digital departure card & Thai TDAC arrival card today!', null),
    ('luang-prabang', '2027-01-16', 'Daytime',  1, 'Charter Boat along the Mekong (Tour Uncle Mo''s Village)', 'special', 'confirmed', 'all', array[]::text[], 'Mekong River Pier', 19.8925, 102.1338, 'Full group river excursion.', null),
    ('luang-prabang', '2027-01-17', 'Morning',  1, 'Lazy Day / Brunch', 'food', 'tentative', 'all', array[]::text[], 'Luang Prabang Old Town', 19.8913, 102.1359, 'Easy recovery day before flying to Bangkok.', null),
    ('luang-prabang', '2027-01-17', 'PM',       2, 'Boun & Sim return to Vientiane', 'transit', 'confirmed', 'individual', array['Boun','Sim'], 'Luang Prabang', 19.8856, 102.1347, 'B&S return to VTE in the afternoon; rejoin group in Bangkok on Jan 19.', null),

    -- Bangkok
    ('bangkok', '2027-01-18', 'Daytime',  1, 'Fly LPQ → BKK + Patpong / Silom Rooftops', 'transit', 'confirmed', 'all', array[]::text[], 'Crowne Plaza Lumpini / Silom', 13.7289, 100.5327, 'Patpong Night Market, Soi Thaniya (Little Tokyo), Silom Soi 4, Convent Rd. Rooftop bars: Spire, 1970 Bar, Marcus Bar.', null),
    ('bangkok', '2027-01-19', 'Morning',  1, 'Lalai Sap Market · Wat Pho · Grand Palace · Wat Arun', 'sight', 'confirmed', 'all', array[]::text[], 'Wat Pho & Grand Palace', 13.7465, 100.4930, 'IMPORTANT DRESS CODE: Must cover shoulders and knees!', null),
    ('bangkok', '2027-01-19', 'Evening',  2, 'Muay Thai (Rajadamnern) or Chinatown / Soi Nana Bars', 'bars', 'tentative', 'all', array[]::text[], 'Soi Nana Chinatown / Banthat Thong', 13.7407, 100.5112, 'Check Rajadamnern Stadium schedule. Boun & Sim arrive in Bangkok in the PM.', null),
    ('bangkok', '2027-01-20', 'All Day',  1, 'Or Tor Kor Market, Sea Life Aquarium & Herping Night Hike', 'sight', 'tentative', 'all', array[]::text[], 'Or Tor Kor Market', 13.7966, 100.5480, 'Or Tor Kor Market (6 AM–6 PM), Klong Toei Fresh Market, Sea Life Aquarium, Bangkok Herping Tour wildlife night hike.', null),
    ('bangkok', '2027-01-21', '5:15 PM',  1, 'Srinagarindra Night Market / EVA Air BR028 Return to SFO', 'transit', 'confirmed', 'all', array[]::text[], 'Srinagarindra Train Night Market', 13.6934, 100.6512, 'Main group departs BKK 5:15 PM → SFO 6:40 PM. Srinagarindra (2,000 stalls) for anyone staying later.', null)
) as i(city_slug, item_date, time_label, sort_order, title, category, status, scope, t_names, location_name, lat, lng, notes, url)
join public.cities c on c.slug = i.city_slug;

-- 6. Visas, Entry Documents & Shopping List (from Visas & Documents + Sheet3)
insert into public.docs_and_lists (kind, title, due_date, url, notes, sort_order)
values
  ('visa',     'Laos Tourist eVisa ($50) — PRINT Approval', '2027-01-01', 'https://laoevisa.gov.la',           'Apply early and bring a printed copy of the approval.', 1),
  ('visa',     'Laos Digital Arrival Card (Free)',          '2027-01-08', 'https://www.immigration.gov.la',    'Complete 3 days before arriving in Vientiane.', 2),
  ('visa',     'Laos Digital Departure Card (Free)',        '2027-01-15', 'https://www.immigration.gov.la',    'Complete before departing Luang Prabang.', 3),
  ('visa',     'Thailand Digital Arrival Card — TDAC (Free)', '2027-01-15', 'https://tdac.immigration.go.th',  'No visa required for U.S. passport holders. Submit 1–3 days before arriving in Bangkok.', 4),
  ('shopping', 'Elephant pants',                            null,         null,                                'From Sheet3 shopping list', 10),
  ('shopping', '2 Krok Mai wood mortar and pestle',         null,         null,                                'From Sheet3 shopping list', 11),
  ('shopping', 'Local snacks',                              null,         null,                                'From Sheet3 shopping list', 12),
  ('shopping', 'Ornaments',                                 null,         null,                                'From Sheet3 shopping list', 13),
  ('shopping', 'Basketball shorts',                         null,         null,                                'From Sheet3 shopping list', 14);
