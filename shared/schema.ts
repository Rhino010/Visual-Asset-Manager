import { sql } from "drizzle-orm";
import { jsonb, pgTable, primaryKey, text, timestamp, varchar } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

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

export const inventorySessions = pgTable(
  "inventory_sessions",
  {
    userId: varchar("user_id", { length: 255 }).notNull(),
    sessionId: varchar("session_id", { length: 120 }).notNull(),
    sessionName: text("session_name").notNull(),
    data: jsonb("data").$type<InventoryState>().notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId] })],
);

export const inventoryDrafts = pgTable("inventory_drafts", {
  userId: varchar("user_id", { length: 255 }).primaryKey(),
  state: jsonb("state").$type<InventoryState>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
