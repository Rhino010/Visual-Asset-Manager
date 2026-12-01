# Inventory Loading Tracker

A responsive inventory-loading web app for warehouse and logistics teams. Use it on a phone, tablet, or desktop browser to track pallet counts and weights for MT and KCK, record item quantities, save named work sessions, and keep notes.

## Features

### Pallet tracking

The **Pallet Tracking** card contains two separate sections:

- **Loaded for MT**
- **Loaded for KCK**

Each section has its own table with:

| Column | Description |
| --- | --- |
| EDI | Item identifier |
| Pallet Weight | Weight per pallet, entered as a whole number |
| Item Qty | Item quantity, entered as a whole number |
| Total Pallets | Pallet count, adjusted with plus and minus buttons |
| Total Weight | Calculated as pallet weight multiplied by pallet count |

Use **Add Row** at the top or bottom of either section. Rows can be deleted individually. Each section displays its own pallet and weight totals, and the card displays combined totals for MT and KCK.

### Item lists

Three additional panels track EDI and item quantity. These are to be used to track items requested manually versus the current request lists.

- **Send to MT**
- **Send to KCK**
- **Misc**

Add or delete rows in each panel. The panels sit side by side on wider screens and stack on smaller screens.

### Notes

Add and remove free-text note rows at the bottom of the page.

### Saved sessions

Enter a session name in the toolbar and select **Store** to save the current work as a session. Each save creates a separate entry; it does not overwrite earlier sessions. Open **Sessions** to see each session's name, date, row count, and pallet count, load a session into the current workspace, or delete an individual saved session.

**New / Wipe** immediately clears the current workspace, including the session name, and restores its blank rows. It does not delete saved sessions.

### Save validation

Before storing a session, the app checks:

- A session name has been entered.
- Every non-empty pallet row has an EDI.
- Pallet weight and item quantity in pallet rows are blank or non-negative whole numbers.
- The EDI in a pallet row does not match that row's weight or quantity, or start with the same number. This usually means a value was typed in the wrong field.

If any check fails, the session is not stored. The app lists the issues and highlights the affected pallet rows or session name. **Send to MT**, **Send to KCK**, **Misc**, and notes are not checked.

## Data and privacy

Named sessions are saved in the shared PostgreSQL database. No login or account is required: everyone with access to the app can view, add, import, and delete saved sessions. The app has no edit-in-place for saved sessions, although the API accepts updates. The list refreshes every 10 seconds while the app is in view, so changes from other devices appear.

The browser stores these `localStorage` keys:

| Key | Contents |
| --- | --- |
| `inventory_current_state` | This browser's in-progress work, saved automatically |
| `inventory_saved_sessions` | Sessions saved before the shared database existed. Read for upload and never changed or deleted |
| `inventory_migrated_v1` | Records that this browser's old sessions have been uploaded |

Working drafts are not synchronized. Loading a shared session copies it into this browser's workspace; editing or wiping the workspace does not change saved sessions.

Sessions in the old `inventory_saved_sessions` key are uploaded to the shared database once per browser. If the upload fails, the app tries again later.

### Backups

**Export** creates a JSON file containing this browser's workspace and every shared session. Touch devices open the share sheet when the browser can share the file; otherwise the file is downloaded. Export is unavailable until the shared sessions have loaded.

**Import** opens a file made by Export, up to 20 MB, and offers two options:

- **Replace current data** replaces this browser's workspace and **all shared sessions for everyone**. This option is selected by default.
- **Add to saved sessions** keeps this browser's workspace and adds the backup's sessions to the shared list, along with the backup's workspace as another session. Importing the same file again adds duplicates.

To remove sessions with duplicate names from a backup, keeping the most recently saved copy of each:

```sh
node script/dedupe-sessions.mjs <input.json> <output.json>
```

The output can be loaded with **Import**. The script also reads the older phone backup format. Check its report before importing, because sessions with the same name can have different contents.

## Run locally

Requirements:

- Node.js 20.19 or later in the 20.x line, or 22.12 or later
- npm
- A PostgreSQL database

Set `DATABASE_URL` in the terminal you will run the app from. The app does not read `.env` files. Use a development database, since `db:push` changes its schema.

macOS or Linux:

```sh
export DATABASE_URL="postgres://user:password@localhost:5432/inventory"
```

Windows PowerShell:

```powershell
$env:DATABASE_URL = "postgres://user:password@localhost:5432/inventory"
```

Then, in the same terminal:

```sh
npm install
npm run db:push
npm run dev
```

The development server serves the app on port `5000` by default (or the port provided through `PORT`).

## Available scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server (requires `DATABASE_URL`) |
| `npm run check` | Run the TypeScript compiler checks |
| `npm run build` | Build the production client and server |
| `npm start` | Start the production server after building (requires `DATABASE_URL`) |
| `npm run db:push` | Apply the schema in `shared/schema.ts` to the database (requires `DATABASE_URL`) |
| `node scripts/test-sessions.mjs` | Test the session API of a running app. Set `TEST_BASE_URL` to its address (optional inside Replit). Creates and deletes a temporary session |

## Tech stack

- React 18 and TypeScript
- Vite
- Tailwind CSS and shadcn/ui components
- Express server for the JSON API and for development and production hosting
- TanStack Query for loading and refreshing shared sessions
- Zod for validating API requests and backups
- Drizzle ORM and PostgreSQL for globally shared saved sessions
- Browser `localStorage` for per-device working drafts

## Project layout

- `client/src/pages/inventory-tracker.tsx` — inventory tracker interface and client-side behavior
- `client/src/components/ui/` — reusable UI components
- `server/routes.ts` — session and backup API
- `server/storage.ts`, `server/db.ts` — database access
- `server/index.ts`, `server/vite.ts`, `server/static.ts` — Express server and Vite/static hosting setup
- `shared/schema.ts` — database table, validation schemas, and shared types
- `script/build.ts` — production build script
- `script/dedupe-sessions.mjs` — removes duplicate sessions from a backup file
- `scripts/test-sessions.mjs` — session API test
- `scripts/post-merge.sh` — installs dependencies, applies the schema, and builds after Replit task merges

## Data compatibility

When older browser data contains the previous single `palletRows` list, the app migrates those rows into **Loaded for MT** and initializes **Loaded for KCK** with a blank row. Other missing sections are initialized with blank rows as needed.
