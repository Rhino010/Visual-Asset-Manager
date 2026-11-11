import type { Express } from "express";
import type { NextFunction, Request, Response } from "express";
import { createServer, type Server } from "http";
import { getAuth } from "@clerk/express";
import { inventoryStateSchema, savedInventorySessionSchema } from "@shared/schema";
import { z } from "zod";
import { storage } from "./storage";

interface AuthenticatedRequest extends Request {
  userId: string;
}

function requireUser(req: Request, res: Response, next: NextFunction) {
  const userId = getAuth(req).userId;
  if (!userId) {
    return res.status(401).json({ message: "Sign in to sync inventory data." });
  }
  (req as AuthenticatedRequest).userId = userId;
  next();
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  const inventoryBackupImportSchema = z.object({
    mode: z.enum(["replace", "merge"]),
    currentState: inventoryStateSchema,
    sessions: z.array(savedInventorySessionSchema),
    workspaceSessionId: z.string().min(1).max(120).optional(),
    workspaceSavedAt: z.string().datetime().optional(),
  }).superRefine((backup, context) => {
    if (backup.mode === "merge" && (!backup.workspaceSessionId || !backup.workspaceSavedAt)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "The restored workspace session details are required when adding a backup.",
      });
    }
    const ids = backup.sessions.map((session) => session.sessionId);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "The backup contains duplicate saved session IDs.",
      });
    }
  });

  app.get("/api/inventory", requireUser, async (req, res, next) => {
    try {
      const userId = (req as AuthenticatedRequest).userId;
      const [sessions, currentState] = await Promise.all([
        storage.getInventorySessions(userId),
        storage.getInventoryDraft(userId),
      ]);
      res.json({ sessions, currentState: currentState ?? null });
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/inventory/current-state", requireUser, async (req, res, next) => {
    const parsed = inventoryStateSchema.safeParse(req.body?.state);
    if (!parsed.success) {
      return res.status(400).json({ message: "The current inventory data is invalid." });
    }
    try {
      await storage.saveInventoryDraft((req as AuthenticatedRequest).userId, parsed.data);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/inventory/sessions", requireUser, async (req, res, next) => {
    const parsed = savedInventorySessionSchema.safeParse(req.body?.session);
    if (!parsed.success) {
      return res.status(400).json({ message: "The inventory session is invalid." });
    }
    try {
      const session = await storage.saveInventorySession(
        (req as AuthenticatedRequest).userId,
        parsed.data,
      );
      res.status(200).json({ session });
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/inventory/sessions/:sessionId", requireUser, async (req, res, next) => {
    try {
      const deleted = await storage.deleteInventorySession(
        (req as AuthenticatedRequest).userId,
        String(req.params.sessionId),
      );
      if (!deleted) return res.status(404).json({ message: "Session not found." });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/inventory/backup", requireUser, async (req, res, next) => {
    const parsed = inventoryBackupImportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "The inventory backup is invalid." });
    }
    try {
      await storage.importInventoryBackup(
        (req as AuthenticatedRequest).userId,
        parsed.data.mode,
        parsed.data.currentState,
        parsed.data.sessions,
        parsed.data.workspaceSessionId && parsed.data.workspaceSavedAt
          ? {
              sessionId: parsed.data.workspaceSessionId,
              savedAt: parsed.data.workspaceSavedAt,
            }
          : undefined,
      );
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return httpServer;
}
