# Asia 2027 Travel App — Remaining Setup & Launch Checklist

> Pick right back up here! Your PWA code, interactive 5-city map, offline storage, and Supabase SQL files are all built and committed on `main`.

---

## 1. Sync Latest Code to GitHub (`marc-kato/asia-trip-app`)
- [ ] Push your latest local commits to GitHub:
  ```powershell
  cd C:\Users\marck\.gemini\antigravity\scratch\asia-trip-app
  git push
  ```

---

## 2. Finish Supabase Database Setup (`travel-app`)
- [ ] Open your Supabase project (`https://supabase.com/dashboard/project/nxrlfislibumfwzwzoyg`) → **SQL Editor**.
- [ ] Run [`supabase/schema.sql`](supabase/schema.sql) to create tables and Row-Level Security (RLS) policies.
- [ ] Run [`supabase/seed.sql`](supabase/seed.sql) to load your initial `Asia 2027` cities, hotels, flights, itinerary items, visas, and shopping list.
- [ ] In **Table Editor → `travelers`**, add the real email addresses for your group members *(Marc's email is pre-filled as `admin`; only emails in this table can sign in and view/edit the trip)*.
- [ ] Deploy the [`admin-set-password`](supabase/functions/admin-set-password/index.ts) Edge Function (`supabase functions deploy admin-set-password --no-verify-jwt`) and set `ALLOWED_ORIGINS` in Edge Function secrets to your deployed HTTPS origin.
- [ ] Use **Docs → Admin: Roles & Passwords** (signed in as an admin) to create/confirm accounts and set passwords for travelers — Migration 016+ requires confirmed emails (`email_confirmed_at`), which `admin-set-password` sets automatically.

---

## 3. Connect & Test Locally on Your PC
- [ ] Copy `.env.example` to `.env.local` *(already git-ignored)*.
- [ ] Paste your **Publishable (anon) Key** from **Supabase → Project Settings → API Keys** into `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`.
- [ ] Start the app locally:
  ```powershell
  cd C:\Users\marck\.gemini\antigravity\scratch\asia-trip-app
  npm.cmd run dev
  ```
- [ ] Open `http://localhost:5173` and test:
  - [ ] Signing in with your admin email/password and verifying reloading the page keeps you signed in automatically
  - [ ] Adding a plan for **All Travelers** and a plan for **Just Me / Selected Travelers**
  - [ ] Switching across all 5 cities on the **Map** tab and tapping pins
  - [ ] Editing a hotel/Airbnb in **Stays** and toggling items in **Docs**

---

## 4. Clean Up Trip Details (Optional, Anytime Inside the App)
- [ ] Confirm the 3 flight discrepancies from your original sheet and update them in `flights`:
  - **SFO → HKG (Jan 4):** CX873 departure `10:55 PM` vs. `11:55 PM`
  - **HKG → VTE (Jan 11):** Thai Airways `TG603/TG570` vs. HK Express `704`
  - **LPQ → BKK (Jan 18):** Lao Airlines `7:40 AM` vs. Bangkok Airways `942` (`1:45 PM`)
- [ ] Add exact addresses/pins for Sharon & Miya's Vientiane Airbnb and David & Victor's Luang Prabang Airbnb once finalized.
- [ ] Decide if you want to add an optional tab/toggle for David's extended Jan 24–Feb 20 Philippines/Bangkok leg.

---

## 5. Deploy Online (Free HTTPS for Phone Install)
- [ ] Sign into **Vercel** (https://vercel.com) or **Cloudflare Pages** (https://pages.cloudflare.com) with your `marc-kato` GitHub account and import `asia-trip-app`.
- [ ] Add environment variables in your host dashboard:
  - `VITE_SUPABASE_URL` = `https://nxrlfislibumfwzwzoyg.supabase.co`
  - `VITE_SUPABASE_PUBLISHABLE_KEY` = *(your Supabase Publishable Key)*
- [ ] Once deployed, copy your live HTTPS URL into **Supabase → Authentication → URL Configuration** (`Site URL` and `Redirect URLs`).

---

## 6. Test Offline on Phone & Share with Your 10 Travelers
- [ ] Open your live URL on iPhone (Safari) or Android (Chrome) and tap **Add to Home Screen**.
- [ ] Sign in once on Wi-Fi and pan around all 5 cities on the **Map** tab so map tiles cache locally.
- [ ] Enable **Airplane Mode** and verify:
  - [ ] App opens and displays Itinerary, Hotels, Flights, Visas, and Saved Pins offline.
  - [ ] Adding a test plan while offline shows **`Pending sync`** and syncs automatically once Wi-Fi turns back on.
- [ ] Send the link + quick "Add to Home Screen" instructions to the group!
