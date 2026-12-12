# Asia 2027 Group Travel App — Project Plan

> **Trip Dates:** January 4 – January 21, 2027 *(Main Group)* · Extended leg through Feb 20 *(David)*  
> **Route:** SFO → Macau → Hong Kong → Vientiane → Luang Prabang → Bangkok → SFO  
> **Backend & Auth:** **Supabase** (Postgres + Auth + Row-Level Security) with a one-time import from your `Asia 2027` Google Sheet  
> **Primary Goals:** Mobile-first phone app (iOS & Android PWA), interactive 5-city map, group (`All`) + individual plan creation & editing, offline / limited-internet support, Git-managed codebase.

---

## 1. Initial Trip Data (One-Time Import from `Asia 2027` Google Sheet)

We will import your existing `Asia 2027` spreadsheet data directly into Supabase so nothing needs to be re-typed:

- **Hotels by City:**
  - **Macau (Jan 6–8):** The St. Regis Macao @ The Londoner *(Marc/Manila, Latda/Whit, Victoria, David)*
  - **Hong Kong (Jan 8–11):** Motto by Hilton Hong Kong Soho *(Marc/Manila, Latda/Whit)* · Eco Tree Hotel Sheung Wan *(David)*
  - **Vientiane (Jan 11–14):** Amari Vientiane *(Marc/Manila, Latda/Whit, David)* · Airbnb *(Sharon/Miya)*
  - **Luang Prabang (Jan 14–18):** V Maison *(Marc/Manila, Latda/Whit)* · Elegant Boutique Hotel *(Sharon, Miya/Annie)* · Airbnb near Elegant *(David/Victor)*
  - **Bangkok (Jan 18–21):** Crowne Plaza Bangkok Lumpini Park *(Marc/Manila, Latda/Whit, David)*
- **Flights & Seats:** SFO→HKG, HKG→BKK→VTE, LPQ→BKK, BKK→TPE→SFO + `7 kg / 56×45×25 cm` carry-on limit reminder.
- **Visas & Documents:** Laos eVisa (\$50 + print approval), Jan 8 Laos Digital Arrival Card, Jan 15 Laos Digital Departure Card, Jan 15 Thailand TDAC Card.
- **Per-City Local Tips & Shopping List:** Ride apps (`Kokkok Move`, `Bolt`, `Muvmi`, `MTR`), exchange spots (`SuperRich`, `Casa De Cambio`), dress code notes, and `Sheet3` (*"What to buy"*).

### Flight Discrepancies to Confirm Before Seed Import
1. **SFO → HKG (Jan 4):** `Group Itinerary` says CX873 at **10:55 PM**; `Flights/Hotels` says **11:55 PM** *(David: CX879 at 11:25 AM)*.
2. **HKG → VTE (Jan 11):** `Group Itinerary` lists **HK Express 704** + TG 570; `Flights/Hotels` lists **Thai Airways TG 603 / TG 570** with seats.
3. **LPQ → BKK (Jan 18):** `Group Itinerary` lists **Bangkok Airways 942 (1:45 PM)**; `Flights/Hotels` lists **Lao Airlines (7:40 AM)** with seats.

---

## 2. Authentication, Access Control & Database (Supabase)

### Authentication (Smooth, Persistent Mobile Login)
- **Supabase Auth** supports **Magic Email Links** (zero password to remember, works with any email) and/or **Sign in with Google**.
- Travelers **stay signed in** across the entire 3-week trip—no hourly re-login prompts.
- **Private Group Allowlist (RLS):** Only emails listed in the `travelers` table can read or write trip data, enforced directly in Postgres via **Row-Level Security (RLS)**. Nobody outside your group can access hotels, flights, or plans.
- **Zero Secrets in Git:** Trip data stays private in Supabase—only the app code lives in Git.

### Postgres Schema Design
| Table | Purpose | Key Columns |
| :--- | :--- | :--- |
| `travelers` | Authorized group members & roles | `id`, `email` (unique), `display_name`, `initials`, `color`, `role` (`admin` / `editor` / `viewer`) |
| `cities` | The 5 trip destinations | `id`, `slug`, `name`, `country`, `start_date`, `end_date`, `center_lat`, `center_lng`, `transit_tips`, `exchange_tips` |
| `stays` | Hotels & Airbnbs | `id`, `city_id`, `name`, `address`, `lat`, `lng`, `check_in`, `check_out`, `traveler_ids` (`uuid[]`), `notes` |
| `itinerary_items` | Shared (`All`) & Individual plans | `id`, `city_id`, `date`, `start_time`, `end_time`, `title`, `category`, `status` (`confirmed` / `tentative` / `idea`), `scope` (`all` / `individual`), `traveler_ids` (`uuid[]`), `location_name`, `lat`, `lng`, `notes`, `url`, `created_by`, `updated_at` |
| `flights` | Group & individual flights + seats | `id`, `route`, `flight_date`, `airline`, `flight_no`, `depart_time`, `arrive_time`, `seats` (`jsonb`), `baggage_note` |
| `docs_and_lists` | Visas, checklists & shopping items | `id`, `kind` (`visa` / `shopping`), `title`, `due_date`, `url`, `notes`, `checked_by` (`uuid[]`) |

> **Free-Tier Note:** Supabase's free tier pauses after 7 days of zero database activity (1-click unpause in the dashboard; during the trip it will stay active daily, and before the trip a simple weekly ping keeps it awake if needed).

---

## 3. Group (`All`) vs. Individual Itinerary Editing

### Adding & Editing Plans Directly in the App (`+ Add Plan`)
Any authorized Editor can add, edit, or delete plans right from their phone:
1. **All Travelers (Group Plan):** Sets `scope = 'all'`. Shows up for everyone automatically on their Itinerary and Map.
2. **Just Me (Individual Plan):** Sets `scope = 'individual'` and sets `traveler_ids = [currentUser]`. Appears with a `Personal` badge on their schedule without cluttering everyone else's default view.
3. **Selected Buddies (Sub-Group):** Multi-select travelers (e.g., *Marc & Manila*, *David & Victor*, *Sharon / Miya / Annie*) for shared side plans.

### Viewing Modes
- **My Schedule (Default):** Merges **`All` (Group)** plans + **`My Individual`** / sub-group plans cleanly in chronological order.
- **Everyone's Plans:** Shows all group + individual plans across the group (with person badges) so anyone can see what others are doing.
- **Filter by Person:** Inspect one traveler's schedule and hotel.

---

## 4. Recommended Tech Stack

| Layer | Choice | Why |
| :--- | :--- | :--- |
| **App Type** | Progressive Web App (PWA) | Installable on iPhone & Android via **"Add to Home Screen"**—no App Store fees or TestFlight expiry. |
| **Frontend** | TypeScript + React + Vite + Tailwind CSS | Fast, responsive mobile UI with clean type safety. |
| **Backend & Auth** | **Supabase** (`@supabase/supabase-js`) | Persistent login, Postgres + RLS security, reliable concurrent edits/deletes, optional real-time sync. |
| **Maps** | **MapLibre GL JS** (or **Leaflet**) | Open-source interactive maps with color-coded pins, offline GPS dot, and cached city map tiles. |
| **Offline Layer** | `vite-plugin-pwa` (Service Worker) + `IndexedDB` | Full offline reading + offline write queue (`Pending sync` → auto-pushes to Supabase on Wi-Fi). |
| **Hosting** | Cloudflare Pages, Vercel, or GitHub Pages | Free HTTPS static hosting connected to your Git repo. |

---

## 5. Core Mobile Screens (4 Bottom Tabs)

```mermaid
flowchart LR
    Login["Supabase Auth (Email Magic Link / Google)"] --> Nav["Bottom Nav (Mobile)"]
    Nav --> Itinerary["Itinerary (My Schedule / Everyone + Add Plan)"]
    Nav --> Map["City Map (Hotels, Food, Sights + Offline GPS)"]
    Nav --> Stays["Hotels & Flights (Who's Where + Seats)"]
    Nav --> Docs["Docs & More (Visas, Transit, Shopping)"]
    Itinerary --> Add["+ Add / Edit Plan: All Users vs. Individual"]
    Add --> Sync["Save to Supabase (or Queue Offline)"]
```

1. **Itinerary:** City pills (`Macau`, `Hong Kong`, `Vientiane`, `Luang Prabang`, `Bangkok`), `My Schedule` vs `Everyone` toggle, `Confirmed` / `Tentative` / `Idea` & `Group` / `Personal` badges, and floating **`+ Add Plan`** button.
2. **Map:** 5-city interactive map with color-coded pins (**Hotels** showing guests, **Food/Bars**, **Sights**, **Transit**), live offline GPS dot, and one-tap **Open in Google Maps / Apple Maps** links.
3. **Stays & Flights:** Per-city hotel directory showing who is at each hotel (with copyable address & native map link), plus flights, seat assignments, and `7 kg` carry-on reminder.
4. **Docs & Essentials:** Per-user interactive Visa/TDAC checklist (Laos eVisa, arrival/departure cards, Thai TDAC), per-city ride app & currency exchange cheat sheet, and shared `What to buy` shopping list.

---

## 6. Offline & Limited-Internet Strategy

1. **Offline-First Cache (`IndexedDB`):** Every successful sync saves the full trip snapshot locally on the phone with a `"Last synced"` badge and manual **"Sync"** button.
2. **Offline Write Queue:** Adding or editing a plan with no internet updates the UI instantly (`Pending sync`) and automatically flushes to Supabase when Wi-Fi or data returns.
3. **Offline 5-City Maps:** Pins and coordinates work 100% offline, live phone GPS works via satellite without cellular data, and city map tiles for Macau, Hong Kong, Vientiane, Luang Prabang, and Bangkok are cached for offline viewing.

---

## 7. Git Repository & Project Structure

```text
asia-trip-app/
├── PLAN.md                  # This project plan
├── .gitignore               # Ignore node_modules, .env.local, dist/
├── .env.example             # VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY
├── supabase/
│   ├── schema.sql           # Postgres tables + Row-Level Security policies
│   └── seed.sql             # One-time generated seed from Asia 2027 Google Sheet
├── public/
│   ├── manifest.webmanifest # PWA install metadata ("Asia 2027")
│   └── maps/                # Optional pre-clipped offline city tiles (Phase 3)
└── src/
    ├── lib/
    │   ├── supabase.ts      # Supabase client setup
    │   └── offlineStore.ts  # IndexedDB cache + offline mutation queue
    ├── data/
    │   └── types.ts         # TypeScript models matching Postgres schema
    └── components/          # ItineraryView, PlanEditorModal, CityMap, StaysFlightsView, DocsView
```

---

## 8. Phased Roadmap

- [ ] **Phase 0 — Git Setup & Supabase Project**
  - Initialize Git repo in `asia-trip-app/`.
  - Create Supabase project, apply `supabase/schema.sql` (tables + RLS allowlist), and run the one-time seed import from `Asia 2027` Google Sheet.
- [ ] **Phase 1 — Auth, Live CRUD & Core Mobile UI (MVP)**
  - Scaffold Vite + React + TypeScript + Tailwind PWA.
  - Connect Supabase Auth (Magic Link / Google) + live read/write for **All** vs **Individual** itinerary items, stays, flights, and docs/shopping checklists.
- [ ] **Phase 2 — Interactive 5-City Map**
  - Geocode all hotels, food spots, bars, markets, and sights from your sheet.
  - Build interactive MapLibre GL JS map with city presets, pin filters, live GPS dot, and Google/Apple Maps links.
- [ ] **Phase 3 — Offline PWA & Sync Queue**
  - Configure `vite-plugin-pwa` Service Worker + `IndexedDB` cache + offline write queue.
  - Add offline city map tile caching for Macau, Hong Kong, Vientiane, Luang Prabang, and Bangkok.
- [ ] **Phase 4 — Test & Rollout**
  - Test login, group vs. individual edits, and Airplane Mode on iPhone Safari & Android Chrome.
  - Deploy to Cloudflare Pages / Vercel and share install instructions with your group.
