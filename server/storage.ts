import { type User, type InsertUser } from "@shared/schema";
import { randomUUID } from "crypto";
import { Pool } from "pg";
import type { InventoryState, SavedInventorySession } from "@shared/schema";

export interface IStorage {
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  getInventorySessions(userId: string): Promise<SavedInventorySession[]>;
  saveInventorySession(userId: string, session: SavedInventorySession): Promise<SavedInventorySession>;
  deleteInventorySession(userId: string, sessionId: string): Promise<boolean>;
  getInventoryDraft(userId: string): Promise<InventoryState | undefined>;
  saveInventoryDraft(userId: string, state: InventoryState): Promise<void>;
  importInventoryBackup(
    userId: string,
    mode: "replace" | "merge",
    state: InventoryState,
    sessions: SavedInventorySession[],
    workspaceSession?: { sessionId: string; savedAt: string },
  ): Promise<void>;
}

export class DatabaseStorage implements IStorage {
  private users: Map<string, User>;
  private pool: Pool;

  constructor() {
    this.users = new Map();
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL is required for shared inventory storage");
    }
    this.pool = new Pool({ connectionString: process.env.DATABASE_URL });
  }

  async getUser(id: string): Promise<User | undefined> {
    return this.users.get(id);
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    return Array.from(this.users.values()).find(
      (user) => user.username === username,
    );
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const id = randomUUID();
    const user: User = { ...insertUser, id };
    this.users.set(id, user);
    return user;
  }

  async getInventorySessions(userId: string): Promise<SavedInventorySession[]> {
    const result = await this.pool.query(
      `SELECT session_id, session_name, data, saved_at
       FROM inventory_sessions
       WHERE user_id = $1
       ORDER BY saved_at DESC`,
      [userId],
    );
    return result.rows.map((row) => ({
      ...row.data,
      sessionId: row.session_id,
      sessionName: row.session_name,
      savedAt: new Date(row.saved_at).toISOString(),
    }));
  }

  async saveInventorySession(userId: string, session: SavedInventorySession): Promise<SavedInventorySession> {
    const { sessionId, savedAt, sessionName, ...data } = session;
    await this.pool.query(
      `INSERT INTO inventory_sessions (user_id, session_id, session_name, data, saved_at)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (user_id, session_id) DO UPDATE
       SET session_name = EXCLUDED.session_name, data = EXCLUDED.data, saved_at = EXCLUDED.saved_at`,
      [userId, sessionId, sessionName, JSON.stringify(data), savedAt],
    );
    return session;
  }

  async deleteInventorySession(userId: string, sessionId: string): Promise<boolean> {
    const result = await this.pool.query(
      "DELETE FROM inventory_sessions WHERE user_id = $1 AND session_id = $2",
      [userId, sessionId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async getInventoryDraft(userId: string): Promise<InventoryState | undefined> {
    const result = await this.pool.query(
      "SELECT state FROM inventory_drafts WHERE user_id = $1",
      [userId],
    );
    return result.rows[0]?.state as InventoryState | undefined;
  }

  async saveInventoryDraft(userId: string, state: InventoryState): Promise<void> {
    await this.pool.query(
      `INSERT INTO inventory_drafts (user_id, state, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (user_id) DO UPDATE
       SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at`,
      [userId, JSON.stringify(state)],
    );
  }

  async importInventoryBackup(
    userId: string,
    mode: "replace" | "merge",
    state: InventoryState,
    sessions: SavedInventorySession[],
    workspaceSession?: { sessionId: string; savedAt: string },
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (mode === "replace") {
        await client.query("DELETE FROM inventory_sessions WHERE user_id = $1", [userId]);
        await client.query(
          `INSERT INTO inventory_drafts (user_id, state, updated_at)
           VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT (user_id) DO UPDATE
           SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at`,
          [userId, JSON.stringify(state)],
        );
      }
      const sessionsToSave = mode === "merge" && workspaceSession
        ? [
            ...sessions,
            {
              ...state,
              sessionId: workspaceSession.sessionId,
              savedAt: workspaceSession.savedAt,
              sessionName: state.sessionName.trim() || "Restored workspace",
            },
          ]
        : sessions;
      for (const session of sessionsToSave) {
        const { sessionId, savedAt, sessionName, ...data } = session;
        await client.query(
          `INSERT INTO inventory_sessions (user_id, session_id, session_name, data, saved_at)
           VALUES ($1, $2, $3, $4::jsonb, $5)
           ON CONFLICT (user_id, session_id) DO UPDATE
           SET session_name = EXCLUDED.session_name, data = EXCLUDED.data, saved_at = EXCLUDED.saved_at`,
          [userId, sessionId, sessionName, JSON.stringify(data), savedAt],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

export const storage = new DatabaseStorage();
