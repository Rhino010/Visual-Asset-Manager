# Inventory Loading Tracker

## Overview
A responsive React and Express inventory tracker. Saved sessions are stored in the shared Replit PostgreSQL database and visible to every visitor. No sign-in, user accounts, or authentication are used.

## Architecture
- **Frontend:** React + Vite + TypeScript + Tailwind CSS + shadcn/ui
- **Backend:** Express JSON API
- **Database:** Replit PostgreSQL accessed through Drizzle ORM
- **Shared saved sessions:** PostgreSQL `sessions` table
- **Working draft:** Browser `localStorage`, kept separately on each device
- **Database setup:** `npm run db:push` applies the development schema; publishing applies the production schema through Replit's publish flow

## Data and access
- Any visitor with access to the app can view, create, update, import, and delete shared sessions.
- The current in-progress workspace remains in `inventory_current_state` in that browser only.
- Existing `inventory_saved_sessions` browser data is imported into PostgreSQL once per browser (recorded in `inventory_migrated_v1`), but the browser copy must always be preserved. Never delete this key or call `localStorage.clear()`, including after migration or backup import.
- A backup import in **Replace** mode replaces the shared session list for everyone. **Merge** (labeled **Add to saved sessions**) adds the backup's sessions and its workspace to the shared list.
- The single **Export** button writes the backup format that **Import** reads. Touch devices use the share sheet when file sharing is supported.

## API
- `GET /api/sessions` — list shared sessions
- `POST /api/sessions` — create a shared session
- `PUT /api/sessions/:id` — update a shared session
- `DELETE /api/sessions/:id` — delete a shared session
- `PUT /api/inventory/backup` — validate and atomically merge or replace shared sessions from a backup

Request bodies are validated with Zod. The client fetches the session list with React Query and refreshes it every 10 seconds.

## Data model
- `sessions.id` — generated UUID
- `sessions.name` — session name
- `sessions.data` — saved session JSON, including pallet rows, mini-table rows, and notes
- `sessions.created_at` / `sessions.updated_at` — timestamps

## Key files
- `client/src/pages/inventory-tracker.tsx` — tracker UI, local working draft, session queries, and backup flow
- `client/src/lib/queryClient.ts` — React Query client
- `server/routes.ts` — session and backup API endpoints
- `server/storage.ts` — Drizzle/PostgreSQL session storage
- `server/db.ts` — PostgreSQL connection and Drizzle setup
- `shared/schema.ts` — database table and Zod validation schemas
- `script/build.ts` — production build
- `scripts/post-merge.sh` — dependency install, development schema push, and build after task merges

## Existing tracker behavior
- **Loaded for MT / Loaded for KCK:** Full pallet tables with per-section totals and combined totals
- **Send to MT / Send to KCK / Misc:** EDI and item quantity tables
- **Notes:** Editable note rows in the current browser workspace
- **Validation:** Session name, active-row EDI, non-negative whole-number weights and quantities, and wrong-field warnings are checked before storing
