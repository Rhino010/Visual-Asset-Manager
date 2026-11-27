import { jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { z } from "zod";

const palletRowSchema = z.object({
  id: z.string().min(1).max(120),
  edi: z.string().max(500),
  palletWeight: z.string().max(100),
  itemQty: z.string().max(100),
  totalPallets: z.number().int().min(0).max(1_000_000),
});

const miniRowSchema = z.object({
  id: z.string().min(1).max(120),
  edi: z.string().max(500),
  itemQty: z.string().max(100),
});

const noteRowSchema = z.object({
  id: z.string().min(1).max(120),
  text: z.string().max(10_000),
});

export const inventoryStateSchema = z.object({
  sessionName: z.string().max(200),
  mtPalletRows: z.array(palletRowSchema).max(500),
  kckPalletRows: z.array(palletRowSchema).max(500),
  mtRows: z.array(miniRowSchema).max(500),
  kckRows: z.array(miniRowSchema).max(500),
  miscRows: z.array(miniRowSchema).max(500),
  noteRows: z.array(noteRowSchema).max(500),
});

export const savedInventorySessionSchema = inventoryStateSchema.extend({
  sessionId: z.string().min(1).max(120),
  savedAt: z.string().datetime(),
});

export type InventoryState = z.infer<typeof inventoryStateSchema>;
export type SavedInventorySession = z.infer<typeof savedInventorySessionSchema>;

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  data: jsonb("data").$type<SavedInventorySession>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type SessionRecord = typeof sessions.$inferSelect;
