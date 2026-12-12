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

### 3. Push to GitHub (`marckato-dev`)
Create a **private** repository named `asia-trip-app` under https://github.com/marckato-dev, then run:
```bash
git init
git branch -M main
git add .
git commit -m "chore: Phase 0 PWA scaffold and Supabase schema/seed"
git remote add origin https://github.com/marckato-dev/asia-trip-app.git
git push -u origin main
```
