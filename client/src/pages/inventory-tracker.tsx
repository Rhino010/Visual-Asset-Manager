import { useState, useCallback, useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { inventoryStateSchema, savedInventorySessionSchema } from "@shared/schema";
import {
  Plus,
  Minus,
  Trash2,
  Save,
  RotateCcw,
  FilePlus2,
  AlertTriangle,
  Package,
  ClipboardList,
  StickyNote,
  Layers,
  FolderOpen,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  Download,
  Upload,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const CURRENT_STATE_KEY = "inventory_current_state";
const SAVED_SESSIONS_KEY = "inventory_saved_sessions";
// Set once this device's legacy localStorage sessions have been uploaded, so
// sessions later deleted from the shared list are not re-uploaded on reload.
const LEGACY_MIGRATED_KEY = "inventory_migrated_v1";
const BACKUP_FORMAT = "inventory-tracker-backup";
const BACKUP_VERSION = 1;
const MAX_BACKUP_BYTES = 20 * 1024 * 1024;

let idCounter = 0;
function makeId(): string {
  return `${Date.now()}-${++idCounter}`;
}

interface PalletRow {
  id: string;
  edi: string;
  palletWeight: string;
  itemQty: string;
  totalPallets: number;
}

interface MiniRow {
  id: string;
  edi: string;
  itemQty: string;
}

interface NoteRow {
  id: string;
  text: string;
}

interface AppState {
  sessionName: string;
  mtPalletRows: PalletRow[];
  kckPalletRows: PalletRow[];
  mtRows: MiniRow[];
  kckRows: MiniRow[];
  miscRows: MiniRow[];
  noteRows: NoteRow[];
}

interface SavedSession extends AppState {
  sessionId: string;
  savedAt: string;
}

interface StoredSession {
  id: string;
  name: string;
  data: SavedSession;
  createdAt: string;
  updatedAt: string;
}

interface InventoryBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  currentState: AppState;
  sessions: SavedSession[];
}

type ImportMode = "replace" | "merge";

interface ValidationError {
  rowId: string;
  section: string;
  message: string;
}

function emptyPalletRow(): PalletRow {
  return { id: makeId(), edi: "", palletWeight: "", itemQty: "", totalPallets: 0 };
}

function emptyMiniRow(): MiniRow {
  return { id: makeId(), edi: "", itemQty: "" };
}

function emptyNoteRow(): NoteRow {
  return { id: makeId(), text: "" };
}

function defaultState(): AppState {
  return {
    sessionName: "",
    mtPalletRows: [emptyPalletRow()],
    kckPalletRows: [emptyPalletRow()],
    mtRows: [emptyMiniRow()],
    kckRows: [emptyMiniRow()],
    miscRows: [emptyMiniRow()],
    noteRows: [emptyNoteRow()],
  };
}

function migrateState(raw: any): AppState {
  const state = { ...raw };
  if (state.palletRows && !state.mtPalletRows) {
    state.mtPalletRows = state.palletRows;
    state.kckPalletRows = [emptyPalletRow()];
    delete state.palletRows;
  }
  if (!state.mtPalletRows) state.mtPalletRows = [emptyPalletRow()];
  if (!state.kckPalletRows) state.kckPalletRows = [emptyPalletRow()];
  if (!state.mtRows) state.mtRows = [emptyMiniRow()];
  if (!state.kckRows) state.kckRows = [emptyMiniRow()];
  if (!state.miscRows) state.miscRows = [emptyMiniRow()];
  if (!state.noteRows) state.noteRows = [emptyNoteRow()];
  if (!state.sessionName) state.sessionName = "";
  return state as AppState;
}

function loadCurrentState(): AppState {
  try {
    const raw = localStorage.getItem(CURRENT_STATE_KEY);
    if (raw) return migrateState(JSON.parse(raw));
  } catch {}
  return defaultState();
}

function loadSavedSessions(): SavedSession[] {
  try {
    const raw = localStorage.getItem(SAVED_SESSIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((s: any) => ({ ...migrateState(s), sessionId: s.sessionId, savedAt: s.savedAt }));
    }
  } catch {}
  return [];
}

function parseInventoryBackup(value: unknown): InventoryBackup {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("This file is not a valid inventory backup.");
  }
  const backup = value as Record<string, unknown>;
  if (backup.format !== BACKUP_FORMAT || backup.version !== BACKUP_VERSION) {
    throw new Error("This backup file is not supported. Choose an inventory tracker backup.");
  }
  if (typeof backup.exportedAt !== "string" || Number.isNaN(Date.parse(backup.exportedAt))) {
    throw new Error("The backup date is missing or invalid.");
  }
  const currentStateResult = inventoryStateSchema.safeParse(backup.currentState);
  if (!currentStateResult.success) {
    throw new Error("The backup workspace is incomplete or damaged.");
  }
  if (!Array.isArray(backup.sessions)) {
    throw new Error("The backup saved sessions are missing or invalid.");
  }
  const sessions: SavedSession[] = [];
  const sessionIds = new Set<string>();
  for (const item of backup.sessions) {
    const sessionResult = savedInventorySessionSchema.safeParse(item);
    if (!sessionResult.success) {
      throw new Error("One or more saved sessions in this backup are incomplete or damaged.");
    }
    if (sessionIds.has(sessionResult.data.sessionId)) {
      throw new Error("The backup contains duplicate session IDs and cannot be restored safely.");
    }
    sessionIds.add(sessionResult.data.sessionId);
    sessions.push(sessionResult.data);
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: backup.exportedAt,
    currentState: currentStateResult.data,
    sessions,
  };
}

async function inventoryRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...options,
    headers: options?.body
      ? { "Content-Type": "application/json", ...options.headers }
      : options?.headers,
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function parseIntSafe(val: string): number {
  if (val.trim() === "") return 0;
  const n = parseInt(val, 10);
  return isNaN(n) ? 0 : n;
}

function rowHasData(row: PalletRow): boolean {
  return (
    row.edi.trim() !== "" ||
    row.palletWeight.trim() !== "" ||
    row.itemQty.trim() !== "" ||
    row.totalPallets > 0
  );
}

function sectionPalletTotal(rows: PalletRow[]): number {
  return rows.reduce((s, r) => s + r.totalPallets, 0);
}

function sectionWeightTotal(rows: PalletRow[]): number {
  return rows.reduce((s, r) => s + parseIntSafe(r.palletWeight) * r.totalPallets, 0);
}

function PalletSection({
  sectionKey,
  label,
  rows,
  errors,
  onUpdateRow,
  onAddRow,
  onDeleteRow,
}: {
  sectionKey: string;
  label: string;
  rows: PalletRow[];
  errors: ValidationError[];
  onUpdateRow: (id: string, field: keyof PalletRow, value: string | number) => void;
  onAddRow: () => void;
  onDeleteRow: (id: string) => void;
}) {
  const rowHasError = (id: string) => errors.some((e) => e.rowId === id);
  const sectionPallets = sectionPalletTotal(rows);
  const sectionWeight = sectionWeightTotal(rows);

  const addRowButton = (position: string) => (
    <Button
      data-testid={`button-add-${sectionKey}-row-${position}`}
      size="sm"
      variant="outline"
      onClick={onAddRow}
    >
      <Plus className="w-4 h-4" />
      Add Row
    </Button>
  );

  return (
    <div className="border-b last:border-b-0">
      <div className="flex items-center justify-between gap-2 px-4 py-3 bg-muted/20 border-b">
        <span className="font-medium text-sm">{label}</span>
        {addRowButton("top")}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="text-left px-3 py-2 font-medium text-muted-foreground">EDI</th>
              <th className="text-left px-3 py-2 font-medium text-muted-foreground">Pallet Weight</th>
              <th className="text-left px-3 py-2 font-medium text-muted-foreground">Item Qty</th>
              <th className="text-center px-3 py-2 font-medium text-muted-foreground">Total Pallets</th>
              <th className="text-right px-3 py-2 font-medium text-muted-foreground">Total Weight</th>
              <th className="px-3 py-2 w-10"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const weight = parseIntSafe(row.palletWeight) * row.totalPallets;
              const hasErr = rowHasError(row.id);
              return (
                <tr
                  key={row.id}
                  data-testid={`${sectionKey}-row-${row.id}`}
                  className={`border-b last:border-b-0 ${hasErr ? "bg-destructive/5" : ""}`}
                >
                  <td className="px-3 py-1.5">
                    <Input
                      data-testid={`input-edi-${row.id}`}
                      value={row.edi}
                      onChange={(e) => onUpdateRow(row.id, "edi", e.target.value)}
                      placeholder="EDI..."
                      className={`min-w-[100px] ${hasErr ? "border-destructive" : ""}`}
                    />
                  </td>
                  <td className="px-3 py-1.5">
                    <Input
                      data-testid={`input-pallet-weight-${row.id}`}
                      type="number"
                      value={row.palletWeight}
                      onChange={(e) => onUpdateRow(row.id, "palletWeight", e.target.value)}
                      placeholder="0"
                      min="0"
                      step="1"
                      className="min-w-[90px]"
                    />
                  </td>
                  <td className="px-3 py-1.5">
                    <Input
                      data-testid={`input-item-qty-${row.id}`}
                      type="number"
                      value={row.itemQty}
                      onChange={(e) => onUpdateRow(row.id, "itemQty", e.target.value)}
                      placeholder="0"
                      min="0"
                      step="1"
                      className="min-w-[90px]"
                    />
                  </td>
                  <td className="px-3 py-1.5">
                    <div className="flex items-center justify-center gap-1">
                      <Button
                        data-testid={`button-dec-pallets-${row.id}`}
                        size="icon"
                        variant="outline"
                        onClick={() =>
                          onUpdateRow(row.id, "totalPallets", Math.max(0, row.totalPallets - 1))
                        }
                        disabled={row.totalPallets <= 0}
                      >
                        <Minus className="w-4 h-4" />
                      </Button>
                      <span
                        data-testid={`text-total-pallets-${row.id}`}
                        className="w-8 text-center font-medium tabular-nums"
                      >
                        {row.totalPallets}
                      </span>
                      <Button
                        data-testid={`button-inc-pallets-${row.id}`}
                        size="icon"
                        variant="outline"
                        onClick={() =>
                          onUpdateRow(row.id, "totalPallets", row.totalPallets + 1)
                        }
                      >
                        <Plus className="w-4 h-4" />
                      </Button>
                    </div>
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <span
                      data-testid={`text-total-weight-${row.id}`}
                      className="font-semibold tabular-nums"
                    >
                      {weight.toLocaleString()}
                    </span>
                  </td>
                  <td className="px-3 py-1.5">
                    <Button
                      data-testid={`button-delete-${sectionKey}-${row.id}`}
                      size="icon"
                      variant="ghost"
                      onClick={() => onDeleteRow(row.id)}
                      className="text-muted-foreground"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  No rows yet. Click "Add Row" to start tracking.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 border-t bg-muted/20">
        {addRowButton("bottom")}
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{label} Pallets:</span>
            <Badge data-testid={`text-${sectionKey}-total-pallets`} variant="secondary" className="tabular-nums">
              {sectionPallets}
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{label} Weight:</span>
            <Badge data-testid={`text-${sectionKey}-total-weight`} variant="secondary" className="tabular-nums">
              {sectionWeight.toLocaleString()}
            </Badge>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function InventoryTracker() {
  const [state, setState] = useState<AppState>(loadCurrentState);
  const [errors, setErrors] = useState<ValidationError[]>([]);
  const [showSessions, setShowSessions] = useState(false);
  const [pendingBackup, setPendingBackup] = useState<InventoryBackup | null>(null);
  const [backupFileName, setBackupFileName] = useState("");
  const [importMode, setImportMode] = useState<ImportMode>("replace");
  const [isImporting, setIsImporting] = useState(false);
  const importFileRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const sessionsQuery = useQuery({
    queryKey: ["sessions"],
    queryFn: () => inventoryRequest<StoredSession[]>("/api/sessions"),
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
  });
  const sessions = sessionsQuery.data ?? [];
  const createSessionMutation = useMutation({
    mutationFn: (session: SavedSession) => inventoryRequest<StoredSession>("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ name: session.sessionName, data: session }),
    }),
  });
  const deleteSessionMutation = useMutation({
    mutationFn: (id: string) => inventoryRequest<void>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  });
  const importSessionsMutation = useMutation({
    mutationFn: (payload: { mode: ImportMode; currentState: AppState; sessions: SavedSession[] }) =>
      inventoryRequest<void>("/api/inventory/backup", {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
  });
  const legacyMigrationAttempted = useRef(false);
  const syncStatus = sessionsQuery.isLoading
    ? "loading"
    : sessionsQuery.isError || createSessionMutation.isError || deleteSessionMutation.isError || importSessionsMutation.isError
      ? "error"
      : "synced";

  useEffect(() => {
    localStorage.setItem(CURRENT_STATE_KEY, JSON.stringify(state));
  }, [state]);

  useEffect(() => {
    if (!sessionsQuery.isSuccess || legacyMigrationAttempted.current) return;
    legacyMigrationAttempted.current = true;
    if (localStorage.getItem(LEGACY_MIGRATED_KEY)) return;

    const localSessions = loadSavedSessions();
    if (localSessions.length === 0) {
      localStorage.setItem(LEGACY_MIGRATED_KEY, new Date().toISOString());
      return;
    }

    const existingIds = new Set(sessions.map((session) => session.data.sessionId));
    void (async () => {
      try {
        for (const session of localSessions) {
          if (existingIds.has(session.sessionId)) continue;
          await createSessionMutation.mutateAsync(session);
          existingIds.add(session.sessionId);
        }
        localStorage.setItem(LEGACY_MIGRATED_KEY, new Date().toISOString());
        await queryClient.invalidateQueries({ queryKey: ["sessions"] });
        toast({
          title: "Saved sessions shared",
          description: "Your previous browser sessions are now available to everyone using this tracker.",
        });
      } catch {
        legacyMigrationAttempted.current = false;
        toast({
          title: "Could not move previous sessions",
          description: "The browser copy is still safe. Reload when connected to retry.",
          variant: "destructive",
        });
      }
    })();
  }, [sessionsQuery.isSuccess, sessionsQuery.dataUpdatedAt]);

  const update = useCallback((fn: (prev: AppState) => AppState) => {
    setState((prev) => fn(prev));
    setErrors([]);
  }, []);

  const updatePalletRow = useCallback(
    (section: "mtPalletRows" | "kckPalletRows", id: string, field: keyof PalletRow, value: string | number) => {
      update((s) => ({
        ...s,
        [section]: s[section].map((r) =>
          r.id === id ? { ...r, [field]: value } : r
        ),
      }));
    },
    [update]
  );

  const updateMiniRow = useCallback(
    (section: "mtRows" | "kckRows" | "miscRows", id: string, field: keyof MiniRow, value: string) => {
      update((s) => ({
        ...s,
        [section]: (s[section] as MiniRow[]).map((r) =>
          r.id === id ? { ...r, [field]: value } : r
        ),
      }));
    },
    [update]
  );

  const validatePalletRows = (rows: PalletRow[], sectionLabel: string): ValidationError[] => {
    const errs: ValidationError[] = [];
    for (const row of rows) {
      if (rowHasData(row) && !row.edi.trim()) {
        errs.push({ rowId: row.id, section: sectionLabel, message: `${sectionLabel}: EDI is required when row has data` });
      }
      const pw = parseIntSafe(row.palletWeight);
      const iq = parseIntSafe(row.itemQty);
      if (pw < 0) {
        errs.push({ rowId: row.id, section: sectionLabel, message: `${sectionLabel}: Pallet Weight cannot be negative` });
      }
      if (iq < 0) {
        errs.push({ rowId: row.id, section: sectionLabel, message: `${sectionLabel}: Item Quantity cannot be negative` });
      }
      if (row.palletWeight.trim() !== "" && row.palletWeight.trim() !== String(pw)) {
        errs.push({ rowId: row.id, section: sectionLabel, message: `${sectionLabel}: Pallet Weight must be a valid integer` });
      }
      if (row.itemQty.trim() !== "" && row.itemQty.trim() !== String(iq)) {
        errs.push({ rowId: row.id, section: sectionLabel, message: `${sectionLabel}: Item Quantity must be a valid integer` });
      }
      if (row.edi.trim() && rowHasData(row)) {
        if (row.palletWeight.trim() && row.edi.trim() === row.palletWeight.trim()) {
          errs.push({ rowId: row.id, section: sectionLabel, message: `${sectionLabel}: EDI looks like the Pallet Weight value - double check` });
        }
        if (row.itemQty.trim() && row.edi.trim() === row.itemQty.trim()) {
          errs.push({ rowId: row.id, section: sectionLabel, message: `${sectionLabel}: EDI looks like the Item Quantity value - double check` });
        }
        const ediNum = parseInt(row.edi.trim(), 10);
        if (!isNaN(ediNum)) {
          if (pw !== 0 && ediNum === pw) {
            errs.push({ rowId: row.id, section: sectionLabel, message: `${sectionLabel}: EDI is a number matching Pallet Weight - double check` });
          }
          if (iq !== 0 && ediNum === iq) {
            errs.push({ rowId: row.id, section: sectionLabel, message: `${sectionLabel}: EDI is a number matching Item Quantity - double check` });
          }
        }
      }
    }
    return errs;
  };

  const validate = (): ValidationError[] => {
    const errs: ValidationError[] = [];
    if (!state.sessionName.trim()) {
      errs.push({ rowId: "session", section: "toolbar", message: "Session name is required" });
    }
    errs.push(...validatePalletRows(state.mtPalletRows, "Loaded for MT"));
    errs.push(...validatePalletRows(state.kckPalletRows, "Loaded for KCK"));
    return errs;
  };

  const handleStore = async () => {
    const validationErrors = validate();
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      toast({
        title: "Validation Failed",
        description: `${validationErrors.length} issue(s) found. Please fix highlighted rows.`,
        variant: "destructive",
      });
      return;
    }
    const session: SavedSession = {
      ...state,
      sessionId: makeId(),
      savedAt: new Date().toISOString(),
    };
    try {
      await createSessionMutation.mutateAsync(session);
      await queryClient.invalidateQueries({ queryKey: ["sessions"] });
      toast({ title: "Session Saved", description: `"${session.sessionName}" is now shared across devices.` });
    } catch {
      toast({
        title: "Could not save session",
        description: "Your current work remains in this browser. Try saving again when connected.",
        variant: "destructive",
      });
    }
  };

  const handleLoadSession = (session: StoredSession) => {
    const { sessionId: _id, savedAt: _at, ...rest } = session.data;
    setState(migrateState(rest) as AppState);
    setErrors([]);
    setShowSessions(false);
    toast({ title: "Session Loaded", description: `"${session.name}" loaded.` });
  };

  const handleDeleteSession = async (id: string) => {
    try {
      await deleteSessionMutation.mutateAsync(id);
      await queryClient.invalidateQueries({ queryKey: ["sessions"] });
      toast({ title: "Session Deleted", description: "The session was removed for everyone using this tracker." });
    } catch {
      toast({
        title: "Could not delete session",
        description: "The session is still saved. Try again when connected.",
        variant: "destructive",
      });
    }
  };

  const handleWipe = () => {
    setState(defaultState());
    setErrors([]);
    toast({ title: "Cleared", description: "Current data wiped. Saved sessions are still available." });
  };

  const handleShareLocalBackup = async () => {
    try {
      const savedSessions = localStorage.getItem(SAVED_SESSIONS_KEY);
      const currentState = localStorage.getItem(CURRENT_STATE_KEY);
      const text = JSON.stringify({
        inventory_saved_sessions: savedSessions === null ? null : JSON.parse(savedSessions),
        inventory_current_state: currentState === null ? null : JSON.parse(currentState),
      }, null, 2);

      if (typeof navigator.share === "function") {
        await navigator.share({ text });
      } else {
        await navigator.clipboard.writeText(text);
        toast({
          title: "Backup copied",
          description: "The backup JSON was copied to your clipboard. Paste it into Notes or Mail.",
        });
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      toast({
        title: "Backup could not be exported",
        description: "Sharing or copying the backup failed. No stored data was changed.",
        variant: "destructive",
      });
    }
  };

  const handleExportBackup = () => {
    const backup: InventoryBackup = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      currentState: state,
      sessions: sessions.map((session) => session.data),
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    if (blob.size > MAX_BACKUP_BYTES) {
      toast({
        title: "Backup is too large",
        description: "This backup exceeds the 20 MB limit and was not downloaded.",
        variant: "destructive",
      });
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `inventory-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast({
      title: "Backup downloaded",
      description: `Included the current workspace and ${sessions.length} saved session${sessions.length === 1 ? "" : "s"}.`,
    });
  };

  const handleSelectBackup = async (file?: File) => {
    if (!file) return;
    setPendingBackup(null);
    setBackupFileName(file.name);
    try {
      if (file.size > MAX_BACKUP_BYTES) {
        throw new Error("This file is too large. Inventory backups must be 20 MB or smaller.");
      }
      let contents: unknown;
      try {
        contents = JSON.parse(await file.text());
      } catch {
        throw new Error("This file is not valid JSON. Choose an inventory tracker backup.");
      }
      const parsed = parseInventoryBackup(contents);
      setPendingBackup(parsed);
      setImportMode("replace");
    } catch (error) {
      toast({
        title: "Backup could not be opened",
        description: `${error instanceof Error ? error.message : "Choose a valid inventory backup file."} No data was changed.`,
        variant: "destructive",
      });
    } finally {
      if (importFileRef.current) importFileRef.current.value = "";
    }
  };

  const handleImportBackup = async () => {
    if (!pendingBackup || isImporting) return;
    const restoredWorkspaceSession = importMode === "merge"
      ? {
          ...pendingBackup.currentState,
          sessionId: `import-${makeId()}`,
          savedAt: new Date().toISOString(),
          sessionName: pendingBackup.currentState.sessionName.trim() || "Restored workspace",
        }
      : null;
    const importedSessions = importMode === "replace"
      ? pendingBackup.sessions
      : [
          ...pendingBackup.sessions.map((session) => ({
            ...session,
            sessionId: `import-${makeId()}`,
          })),
          restoredWorkspaceSession!,
        ];

    setIsImporting(true);
    try {
      await importSessionsMutation.mutateAsync({
        mode: importMode,
        currentState: pendingBackup.currentState,
        sessions: importedSessions,
      });
      if (importMode === "replace") setState(pendingBackup.currentState);
      await queryClient.invalidateQueries({ queryKey: ["sessions"] });

      setErrors([]);
      setPendingBackup(null);
      toast({
        title: importMode === "replace" ? "Backup restored" : "Backup added",
        description: importMode === "replace"
          ? `Restored the workspace and ${importedSessions.length} saved session${importedSessions.length === 1 ? "" : "s"}.`
          : `Added the backup workspace and ${pendingBackup.sessions.length} saved session${pendingBackup.sessions.length === 1 ? "" : "s"} to your saved sessions.`,
      });
    } catch {
      toast({
        title: "Backup was not imported",
        description: "The backup could not be saved. Shared sessions and your browser workspace were kept unchanged.",
        variant: "destructive",
      });
    } finally {
      setIsImporting(false);
    }
  };

  const rowHasError = (id: string) => errors.some((e) => e.rowId === id);

  const overallPallets = sectionPalletTotal(state.mtPalletRows) + sectionPalletTotal(state.kckPalletRows);
  const overallWeight = sectionWeightTotal(state.mtPalletRows) + sectionWeightTotal(state.kckPalletRows);

  return (
    <div className="min-h-screen bg-background">
      <div className="sticky top-0 z-50 bg-background border-b">
        <div className="max-w-7xl mx-auto px-3 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 mr-auto">
              <Package className="w-5 h-5 text-primary" />
              <span className="font-semibold text-base">Inventory Tracker</span>
              <span className={`inline-flex items-center gap-1 text-xs ${syncStatus === "error" ? "text-destructive" : "text-muted-foreground"}`}>
                {syncStatus === "error" ? <CloudOff className="h-3.5 w-3.5" /> : <Cloud className="h-3.5 w-3.5" />}
                {syncStatus === "loading" ? "Connecting..." : syncStatus === "error" ? "Shared storage unavailable" : "Shared across devices"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <Input
                data-testid="input-session-name"
                placeholder="Session name..."
                value={state.sessionName}
                onChange={(e) => update((s) => ({ ...s, sessionName: e.target.value }))}
                className={`w-full sm:w-48 ${rowHasError("session") ? "border-destructive ring-1 ring-destructive" : ""}`}
              />
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  data-testid="button-share-local-backup"
                  onClick={handleShareLocalBackup}
                  variant="outline"
                  size="sm"
                >
                  <Download className="w-4 h-4" />
                  Export backup
                </Button>
                <input
                  ref={importFileRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  data-testid="input-import-backup"
                  onChange={(event) => void handleSelectBackup(event.target.files?.[0])}
                />
                <Button
                  data-testid="button-export-backup"
                  aria-label="Export inventory backup"
                  onClick={handleExportBackup}
                  variant="outline"
                  size="sm"
                  disabled={syncStatus !== "synced"}
                >
                  <Download className="w-4 h-4" />
                  <span className="hidden sm:inline">Export</span>
                </Button>
                <Button
                  data-testid="button-import-backup"
                  aria-label="Import inventory backup"
                  onClick={() => importFileRef.current?.click()}
                  variant="outline"
                  size="sm"
                  disabled={isImporting || syncStatus !== "synced"}
                >
                  <Upload className="w-4 h-4" />
                  <span className="hidden sm:inline">Import</span>
                </Button>
                <Button data-testid="button-store-session" onClick={handleStore} size="sm">
                  <Save className="w-4 h-4" />
                  <span className="hidden xs:inline">Store</span>
                </Button>
                <Button
                  data-testid="button-toggle-sessions"
                  onClick={() => setShowSessions(!showSessions)}
                  variant="outline"
                  size="sm"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span className="hidden xs:inline">Sessions</span>
                  {sessions.length > 0 && (
                    <Badge variant="secondary" className="ml-1">
                      {sessions.length}
                    </Badge>
                  )}
                  {showSessions ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </Button>
                <Button data-testid="button-wipe" onClick={handleWipe} variant="ghost" size="sm">
                  <FilePlus2 className="w-4 h-4" />
                  <span className="hidden xs:inline">New / Wipe</span>
                </Button>
              </div>
            </div>
          </div>
          {errors.length > 0 && (
            <div className="mt-2 flex items-start gap-2 text-sm text-destructive bg-destructive/10 rounded-md p-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <div>
                {errors.map((e, i) => (
                  <div key={i}>{e.message}</div>
                ))}
              </div>
            </div>
          )}
        </div>
        {showSessions && (
          <div className="border-t bg-muted/30">
            <div className="max-w-7xl mx-auto px-3 py-3">
              <div className="text-sm font-medium text-muted-foreground mb-2">Saved Sessions</div>
              {sessionsQuery.isLoading ? (
                <p className="text-sm text-muted-foreground py-2">Loading shared sessions...</p>
              ) : sessionsQuery.isError ? (
                <p className="text-sm text-destructive py-2">Shared sessions could not be loaded. Check the connection and retry.</p>
              ) : sessions.length === 0 ? (
                <p data-testid="text-no-sessions" className="text-sm text-muted-foreground py-2">
                  No saved sessions yet. Fill in data and click "Store" to save one.
                </p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {sessions.map((s) => {
                    const palletCount = sectionPalletTotal(s.data.mtPalletRows || []) + sectionPalletTotal(s.data.kckPalletRows || []);
                    const rowCount = (s.data.mtPalletRows || []).length + (s.data.kckPalletRows || []).length;
                    return (
                      <div
                        key={s.id}
                        data-testid={`session-item-${s.id}`}
                        className="flex items-center justify-between gap-3 rounded-md border bg-background p-2"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm truncate">{s.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {new Date(s.updatedAt).toLocaleString()} &middot; {rowCount} row{rowCount !== 1 ? "s" : ""} &middot; {palletCount} pallet{palletCount !== 1 ? "s" : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            data-testid={`button-load-session-${s.id}`}
                            size="sm"
                            variant="outline"
                            onClick={() => handleLoadSession(s)}
                          >
                            <RotateCcw className="w-4 h-4" />
                            Load
                          </Button>
                          <Button
                            data-testid={`button-delete-session-${s.id}`}
                            size="icon"
                            variant="ghost"
                            onClick={() => handleDeleteSession(s.id)}
                            className="text-muted-foreground"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <Dialog open={Boolean(pendingBackup)} onOpenChange={(open) => !open && !isImporting && setPendingBackup(null)}>
        <DialogContent data-testid="dialog-review-backup">
          <DialogHeader>
            <DialogTitle>Review inventory backup</DialogTitle>
            <DialogDescription>
              {backupFileName} contains the current workspace and {pendingBackup?.sessions.length ?? 0} saved session{pendingBackup?.sessions.length === 1 ? "" : "s"}.
              Choose how to apply it. Nothing changes until you confirm. Saved sessions are shared with everyone using this tracker.
            </DialogDescription>
          </DialogHeader>
          {pendingBackup && (
            <div className="space-y-2 rounded-md bg-muted/40 p-3 text-sm">
              <div>
                <span className="font-medium">Workspace:</span>{" "}
                {pendingBackup.currentState.sessionName.trim() || "Unnamed workspace"}
              </div>
              <div className="font-medium">Saved sessions</div>
              {pendingBackup.sessions.length === 0 ? (
                <p className="text-xs text-muted-foreground">No saved sessions in this backup.</p>
              ) : (
                <ul className="list-inside list-disc space-y-1 text-xs text-muted-foreground">
                  {pendingBackup.sessions.slice(0, 5).map((session) => (
                    <li key={session.sessionId}>{session.sessionName || "Unnamed session"}</li>
                  ))}
                  {pendingBackup.sessions.length > 5 && (
                    <li>and {pendingBackup.sessions.length - 5} more</li>
                  )}
                </ul>
              )}
            </div>
          )}
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Import option</legend>
            <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
              <input
                type="radio"
                name="backup-import-mode"
                value="replace"
                checked={importMode === "replace"}
                onChange={() => setImportMode("replace")}
                className="mt-1"
              />
              <span>
                <span className="block text-sm font-medium">Replace current data</span>
                <span className="block text-xs text-muted-foreground">Replace this browser's workspace and all shared saved sessions for everyone.</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
              <input
                type="radio"
                name="backup-import-mode"
                value="merge"
                checked={importMode === "merge"}
                onChange={() => setImportMode("merge")}
                className="mt-1"
              />
              <span>
                <span className="block text-sm font-medium">Add to saved sessions</span>
                <span className="block text-xs text-muted-foreground">Keep this browser's workspace and add the backup workspace and sessions to the shared list.</span>
              </span>
            </label>
          </fieldset>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingBackup(null)} disabled={isImporting}>
              Cancel
            </Button>
            <Button
              data-testid="button-confirm-import"
              variant={importMode === "replace" ? "destructive" : "default"}
              onClick={() => void handleImportBackup()}
              disabled={isImporting}
            >
              {isImporting ? "Importing..." : importMode === "replace" ? "Replace data" : "Add sessions"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="max-w-7xl mx-auto px-3 py-4 space-y-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div className="flex items-center gap-2">
              <Layers className="w-5 h-5 text-primary" />
              <CardTitle className="text-lg">Pallet Tracking</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <PalletSection
              sectionKey="mt-pallet"
              label="Loaded for MT"
              rows={state.mtPalletRows}
              errors={errors}
              onUpdateRow={(id, field, value) => updatePalletRow("mtPalletRows", id, field, value)}
              onAddRow={() => update((s) => ({ ...s, mtPalletRows: [...s.mtPalletRows, emptyPalletRow()] }))}
              onDeleteRow={(id) => update((s) => ({ ...s, mtPalletRows: s.mtPalletRows.filter((r) => r.id !== id) }))}
            />
            <PalletSection
              sectionKey="kck-pallet"
              label="Loaded for KCK"
              rows={state.kckPalletRows}
              errors={errors}
              onUpdateRow={(id, field, value) => updatePalletRow("kckPalletRows", id, field, value)}
              onAddRow={() => update((s) => ({ ...s, kckPalletRows: [...s.kckPalletRows, emptyPalletRow()] }))}
              onDeleteRow={(id) => update((s) => ({ ...s, kckPalletRows: s.kckPalletRows.filter((r) => r.id !== id) }))}
            />
            <div className="flex flex-wrap items-center justify-end gap-4 px-4 py-3 bg-muted/40">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-muted-foreground">Overall Pallets:</span>
                <Badge data-testid="text-overall-total-pallets" className="tabular-nums">
                  {overallPallets}
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-muted-foreground">Overall Weight:</span>
                <Badge data-testid="text-overall-total-weight" className="tabular-nums">
                  {overallWeight.toLocaleString()}
                </Badge>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(["mtRows", "kckRows", "miscRows"] as const).map((section) => {
            const label = section === "mtRows" ? "Send to MT" : section === "kckRows" ? "Send to KCK" : "Misc";
            const rows = state[section];
            return (
              <Card key={section}>
                <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                  <div className="flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-primary" />
                    <CardTitle className="text-base">{label}</CardTitle>
                  </div>
                  <Button
                    data-testid={`button-add-${section}`}
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      update((s) => ({
                        ...s,
                        [section]: [...(s[section] as MiniRow[]), emptyMiniRow()],
                      }))
                    }
                  >
                    <Plus className="w-4 h-4" />
                    Add
                  </Button>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/50">
                          <th className="text-left px-3 py-2 font-medium text-muted-foreground">EDI</th>
                          <th className="text-left px-3 py-2 font-medium text-muted-foreground">Item Qty</th>
                          <th className="px-3 py-2 w-10"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row) => (
                          <tr key={row.id} data-testid={`${section}-row-${row.id}`} className="border-b last:border-b-0">
                            <td className="px-3 py-1.5">
                              <Input
                                data-testid={`input-${section}-edi-${row.id}`}
                                value={row.edi}
                                onChange={(e) => updateMiniRow(section, row.id, "edi", e.target.value)}
                                placeholder="EDI..."
                                className="min-w-[80px]"
                              />
                            </td>
                            <td className="px-3 py-1.5">
                              <Input
                                data-testid={`input-${section}-qty-${row.id}`}
                                type="number"
                                value={row.itemQty}
                                onChange={(e) => updateMiniRow(section, row.id, "itemQty", e.target.value)}
                                placeholder="0"
                                min="0"
                                step="1"
                                className="min-w-[70px]"
                              />
                            </td>
                            <td className="px-3 py-1.5">
                              <Button
                                data-testid={`button-delete-${section}-${row.id}`}
                                size="icon"
                                variant="ghost"
                                onClick={() =>
                                  update((s) => ({
                                    ...s,
                                    [section]: (s[section] as MiniRow[]).filter((r) => r.id !== row.id),
                                  }))
                                }
                                className="text-muted-foreground"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                        {rows.length === 0 && (
                          <tr>
                            <td colSpan={3} className="px-3 py-4 text-center text-muted-foreground text-xs">
                              No rows. Click "Add" above.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div className="flex items-center gap-2">
              <StickyNote className="w-4 h-4 text-primary" />
              <CardTitle className="text-base">Notes</CardTitle>
            </div>
            <Button
              data-testid="button-add-note"
              size="sm"
              variant="outline"
              onClick={() =>
                update((s) => ({ ...s, noteRows: [...s.noteRows, emptyNoteRow()] }))
              }
            >
              <Plus className="w-4 h-4" />
              Add Note
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {state.noteRows.map((row) => (
              <div key={row.id} data-testid={`note-row-${row.id}`} className="flex items-center gap-2">
                <Input
                  data-testid={`input-note-${row.id}`}
                  value={row.text}
                  onChange={(e) =>
                    update((s) => ({
                      ...s,
                      noteRows: s.noteRows.map((r) =>
                        r.id === row.id ? { ...r, text: e.target.value } : r
                      ),
                    }))
                  }
                  placeholder="Add a note..."
                  className="flex-1"
                />
                <Button
                  data-testid={`button-delete-note-${row.id}`}
                  size="icon"
                  variant="ghost"
                  onClick={() =>
                    update((s) => ({
                      ...s,
                      noteRows: s.noteRows.filter((r) => r.id !== row.id),
                    }))
                  }
                  className="text-muted-foreground shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            ))}
            {state.noteRows.length === 0 && (
              <p className="text-center text-muted-foreground text-sm py-4">
                No notes yet. Click "Add Note" above.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
