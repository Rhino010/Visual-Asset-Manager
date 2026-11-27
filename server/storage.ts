import { desc, eq, sql } from "drizzle-orm";
import {
  savedInventorySessionSchema,
  sessions,
  type SavedInventorySession,
  type SessionRecord,
} from "@shared/schema";
import { db } from "./db";

export interface IStorage {
  getSessions(): Promise<SessionRecord[]>;
  createSession(name: string, data: SavedInventorySession): Promise<SessionRecord>;
  updateSession(id: string, name: string, data: SavedInventorySession): Promise<SessionRecord | undefined>;
  deleteSession(id: string): Promise<boolean>;
  importSessions(mode: "replace" | "merge", data: SavedInventorySession[]): Promise<void>;
}

export class DatabaseStorage implements IStorage {
  async getSessions(): Promise<SessionRecord[]> {
    return db.select().from(sessions).orderBy(desc(sessions.updatedAt));
  }

  async createSession(name: string, data: SavedInventorySession): Promise<SessionRecord> {
    const [existing] = await db
      .select()
      .from(sessions)
      .where(sql`${sessions.data}->>'sessionId' = ${data.sessionId}`)
      .limit(1);
    if (existing) return existing;

    const normalizedData = { ...data, sessionName: name };
    const [session] = await db
      .insert(sessions)
      .values({ name, data: normalizedData })
      .returning();
    return session;
  }

  async updateSession(
    id: string,
    name: string,
    data: SavedInventorySession,
  ): Promise<SessionRecord | undefined> {
    const [session] = await db
      .update(sessions)
      .set({
        name,
        data: { ...data, sessionName: name },
        updatedAt: new Date(),
      })
      .where(eq(sessions.id, id))
      .returning();
    return session;
  }

  async deleteSession(id: string): Promise<boolean> {
    const deleted = await db.delete(sessions).where(eq(sessions.id, id)).returning({ id: sessions.id });
    return deleted.length > 0;
  }

  async importSessions(
    mode: "replace" | "merge",
    items: SavedInventorySession[],
  ): Promise<void> {
    const validItems = items.map((item) => savedInventorySessionSchema.parse(item));

    await db.transaction(async (tx) => {
      if (mode === "replace") {
        await tx.delete(sessions);
      }

      const existingRows = mode === "merge"
        ? await tx.select({ data: sessions.data }).from(sessions)
        : [];
      const existingIds = new Set(existingRows.map((row) => row.data.sessionId));

      for (const item of validItems) {
        if (existingIds.has(item.sessionId)) continue;
        const timestamp = new Date(item.savedAt);
        const data = { ...item, sessionName: item.sessionName.trim() || "Unnamed session" };
        await tx.insert(sessions).values({
          name: data.sessionName,
          data,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        existingIds.add(item.sessionId);
      }
    });
  }
}

export const storage = new DatabaseStorage();
