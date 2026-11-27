import type { Express } from "express";
import type { Server } from "http";
import { savedInventorySessionSchema, inventoryStateSchema } from "@shared/schema";
import { z } from "zod";
import { storage } from "./storage";

const sessionRequestSchema = z.object({
  name: z.string().trim().min(1).max(200),
  data: savedInventorySessionSchema,
});

const backupImportSchema = z.object({
  mode: z.enum(["replace", "merge"]),
  currentState: inventoryStateSchema,
  sessions: z.array(savedInventorySessionSchema).max(5000),
}).superRefine((backup, context) => {
  const ids = backup.sessions.map((session) => session.sessionId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "The backup contains duplicate saved session IDs.",
    });
  }
});

export async function registerRoutes(
  httpServer: Server,
  app: Express,
): Promise<Server> {
  app.get("/api/sessions", async (_req, res, next) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      res.json(await storage.getSessions());
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/sessions", async (req, res, next) => {
    const parsed = sessionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "The inventory session is invalid." });
    }
    try {
      const session = await storage.createSession(
        parsed.data.name,
        parsed.data.data,
      );
      res.status(201).json(session);
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/sessions/:id", async (req, res, next) => {
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = sessionRequestSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      return res.status(400).json({ message: "The inventory session is invalid." });
    }
    try {
      const session = await storage.updateSession(
        id.data,
        parsed.data.name,
        parsed.data.data,
      );
      if (!session) return res.status(404).json({ message: "Session not found." });
      res.json(session);
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/sessions/:id", async (req, res, next) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      return res.status(400).json({ message: "The session ID is invalid." });
    }
    try {
      const deleted = await storage.deleteSession(id.data);
      if (!deleted) return res.status(404).json({ message: "Session not found." });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/inventory/backup", async (req, res, next) => {
    const parsed = backupImportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "The inventory backup is invalid." });
    }
    try {
      await storage.importSessions(parsed.data.mode, parsed.data.sessions);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return httpServer;
}
