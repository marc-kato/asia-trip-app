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
2. Add the secret in Supabase (**Dashboard → Edge Functions → Secrets** or via CLI):
   ```bash
   supabase secrets set GEMINI_API_KEY="your-gemini-api-key"
   # Optional: override model (defaults to gemini-3.5-flash-lite)
   # supabase secrets set GEMINI_MODEL="gemini-3.5-flash-lite"
   ```
3. Deploy the Edge Function:
   ```bash
   supabase functions deploy trip-assistant --no-verify-jwt
   ```
   *(JWT and traveler role verification are performed inside the function, matching `place-search`.)*

