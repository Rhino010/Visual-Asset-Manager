// Removes duplicate saved sessions from an inventory backup.
//
// Usage: node script/dedupe-sessions.mjs [input] [output]
//   defaults: saved_data.json -> saved_data.deduped.json
//
// Rule: sessions with the same name (ignoring case and extra spaces) are
// duplicates; the most recently saved one (by savedAt) is kept.
// Input is a file from the app's Export button, or the older phone backup
// ({ inventory_saved_sessions, inventory_current_state }). Any text around the
// JSON (e.g. email headers / "Sent from my iPhone") is stripped. Output is in
// the app's Import format. The input file is never modified.

import fs from "node:fs";

const input = process.argv[2] ?? "saved_data.json";
const output = process.argv[3] ?? "saved_data.deduped.json";

const raw = fs.readFileSync(input, "utf8");
const start = raw.indexOf("{");
const end = raw.lastIndexOf("}");
if (start === -1 || end === -1) throw new Error(`No JSON object found in ${input}`);
const backup = JSON.parse(raw.slice(start, end + 1));

const sessions = backup.sessions ?? backup.inventory_saved_sessions;
const currentState = backup.currentState ?? backup.inventory_current_state;
if (!Array.isArray(sessions)) throw new Error("No saved sessions list found in the backup");
if (!currentState) throw new Error("No current workspace found in the backup");

const normName = (s) => String(s.sessionName ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const time = (s) => Date.parse(s.savedAt) || 0;
const rowCount = (s) =>
  ["mtPalletRows", "kckPalletRows", "mtRows", "kckRows", "miscRows", "noteRows"]
    .reduce((n, k) => n + (Array.isArray(s[k]) ? s[k].length : 0), 0);
const content = (s) => {
  const { sessionId, savedAt, ...rest } = s;
  return JSON.stringify(rest);
};

const groups = new Map();
for (const s of sessions) {
  const key = normName(s);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(s);
}

const kept = [];
for (const group of groups.values()) {
  group.sort((a, b) => time(b) - time(a));
  const [keep, ...dropped] = group;
  kept.push(keep);
  if (dropped.length === 0) continue;

  console.log(`\n"${keep.sessionName}" — kept ${keep.savedAt} (${rowCount(keep)} rows)`);
  for (const d of dropped) {
    const same = content(d) === content(keep) ? "identical" : "different";
    const warn = rowCount(d) > rowCount(keep) ? "  <-- older copy has MORE rows, check this" : "";
    console.log(`   dropped ${d.savedAt} (${rowCount(d)} rows, ${same})${warn}`);
  }
}

kept.sort((a, b) => time(b) - time(a)); // newest first, matching the app

// Written in the app's own backup format so it can be loaded with the
// Import button (see parseInventoryBackup in inventory-tracker.tsx).
const appBackup = {
  format: "inventory-tracker-backup",
  version: 1,
  exportedAt: new Date().toISOString(),
  currentState,
  sessions: kept,
};
fs.writeFileSync(output, JSON.stringify(appBackup, null, 2));

console.log(`\n${sessions.length} sessions -> ${kept.length} kept, ${sessions.length - kept.length} removed`);
console.log(`Wrote ${output} (${input} unchanged)`);
