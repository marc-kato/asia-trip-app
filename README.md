# Asia 2027 Group Travel App

Offline-ready Progressive Web App (PWA) for our Jan 4–21, 2027 group trip across **Macau, Hong Kong, Vientiane, Luang Prabang, and Bangkok**.

## Stack
- **Frontend:** Vite + React + TypeScript + Tailwind CSS (`vite-plugin-pwa`)
- **Backend & Auth:** Supabase (Postgres + Auth + Row-Level Security)
- **Maps:** MapLibre GL JS (offline-capable city maps + GPS)
- **Offline Storage:** Service Worker + IndexedDB (`idb`)

## Phase 0 Setup

### 1. Apply Database Schema & Seed Data (Supabase)
1. Open your Supabase project (`travel-app`) → **SQL Editor**.
2. Paste and run [`supabase/schema.sql`](supabase/schema.sql) to create tables and Row-Level Security policies.
3. Paste and run [`supabase/seed.sql`](supabase/seed.sql) to import the initial trip data from the `Asia 2027` Google Sheet.

### 2. Local Environment
1. Copy `.env.example` to `.env.local`.
2. Add your Supabase **Publishable (anon) Key** from **Project Settings → API Keys**.
3. Run locally:
   ```bash
   npm install
   npm run dev
   ```

### 3. Push to GitHub (`marc-kato`)
Create a **private** repository named `asia-trip-app` under https://github.com/marc-kato, then run:
```bash
git init
git branch -M main
git add .
git commit -m "chore: Phase 0 PWA scaffold and Supabase schema/seed"
git remote add origin https://github.com/marc-kato/asia-trip-app.git
git push -u origin main
```

## AI Trip Assistant Setup (Gemini)

The built-in **Trip Assistant** (voice + text chat with tiered action cards) runs through the [`trip-assistant`](supabase/functions/trip-assistant/index.ts) Supabase Edge Function so your Gemini API key stays server-side.

1. Create a Gemini API key in **Google AI Studio** (`aistudio.google.com`).
2. Add the secrets in Supabase (**Dashboard → Edge Functions → Secrets** or via CLI):
   ```bash
   supabase secrets set GEMINI_API_KEY="your-gemini-api-key"
   # Optional: shared with place-search to verify live Google Maps open/closed status & ratings
   # supabase secrets set GOOGLE_PLACES_API_KEY="your-google-places-api-key"
   # Optional: override model (defaults to gemini-3.5-flash-lite)
   # supabase secrets set GEMINI_MODEL="gemini-3.5-flash-lite"
   # Optional: set to "false" to disable Google Search grounding (defaults to "true" with automatic fallback)
   # supabase secrets set GEMINI_GOOGLE_SEARCH_GROUNDING="true"
   ```
3. Deploy the Edge Function:
   ```bash
   supabase functions deploy trip-assistant --no-verify-jwt
   ```
   *(JWT and traveler role verification are performed inside the function, matching `place-search`.)*

### Live Place Verification & Fallback
- **Google Places verification (`search_places`):** When `GOOGLE_PLACES_API_KEY` is set, the assistant verifies venue recommendations against live Google Maps data and filters out `CLOSED_PERMANENTLY` / `CLOSED_TEMPORARILY` businesses.
- **Google Search grounding:** Enabled by default on Gemini 3+ Paid Tier keys to provide live travel info and source links. If you ever drop Paid Tier or hit grounding limits, `trip-assistant` automatically falls back to function-only mode (keeping live Google Places verification and all trip actions working with zero downtime).
- **Pre-confirm UI safeguard:** Action cards flag closed venues in red before you tap Confirm.

