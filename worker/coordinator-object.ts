import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import type { RoomResult } from "../packages/game-engine";

const reserveSchema = z.object({
  code: z.string().length(6),
  startedAt: z.string().min(1),
});

const releaseSchema = z.object({ code: z.string().length(6) });

const roomResultSchema = z.object({
  code: z.string().length(6),
  startedAt: z.string().min(1),
  endedAt: z.string().min(1),
  endReason: z.enum(["owner_left", "owner_timeout"]),
  players: z.array(z.object({
    playerId: z.string().min(1),
    name: z.string().min(1).max(16),
    seat: z.number().int().min(0).max(11),
    borrowed: z.number().int().nonnegative(),
    finalStack: z.number().int().nonnegative(),
    net: z.number().int(),
  })).max(12),
});

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export class CoordinatorObject extends DurableObject<Record<string, never>> {
  constructor(ctx: DurableObjectState, env: Record<string, never>) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      const sql = this.ctx.storage.sql;
      sql.exec("CREATE TABLE IF NOT EXISTS service_meta (id INTEGER PRIMARY KEY CHECK (id = 1), session_id TEXT NOT NULL)");
      sql.exec("CREATE TABLE IF NOT EXISTS active_room (id INTEGER PRIMARY KEY CHECK (id = 1), code TEXT NOT NULL UNIQUE, started_at TEXT NOT NULL)");
      sql.exec("CREATE TABLE IF NOT EXISTS room_results (code TEXT PRIMARY KEY, result_json TEXT NOT NULL, ended_at TEXT NOT NULL)");
      sql.exec("CREATE INDEX IF NOT EXISTS idx_room_results_ended_at ON room_results(ended_at DESC)");
      sql.exec("PRAGMA optimize");
    });
  }

  private ensureSession(sessionId: string): void {
    const current = this.ctx.storage.sql.exec<{ session_id: string }>("SELECT session_id FROM service_meta WHERE id = 1").toArray()[0]?.session_id;
    if (current === sessionId) return;
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM active_room");
      this.ctx.storage.sql.exec("DELETE FROM room_results");
      this.ctx.storage.sql.exec(
        "INSERT INTO service_meta (id, session_id) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id",
        sessionId,
      );
    });
  }

  private sessionId(request: Request): string {
    return request.headers.get("X-Service-Session") ?? "local-fallback";
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    this.ensureSession(this.sessionId(request));

    if (url.pathname === "/internal/status" && request.method === "GET") {
      const active = this.ctx.storage.sql.exec<{ code: string; started_at: string }>(
        "SELECT code, started_at FROM active_room WHERE id = 1",
      ).toArray()[0] ?? null;
      const history = this.ctx.storage.sql.exec<{ result_json: string }>(
        "SELECT result_json FROM room_results ORDER BY ended_at DESC LIMIT 5",
      ).toArray().map((row) => JSON.parse(row.result_json) as RoomResult);
      return json({ active: active ? { code: active.code, startedAt: active.started_at } : null, history });
    }

    if (url.pathname === "/internal/reserve" && request.method === "POST") {
      const input = reserveSchema.parse(await request.json());
      const active = this.ctx.storage.sql.exec<{ code: string }>("SELECT code FROM active_room WHERE id = 1").toArray()[0];
      if (active) return json({ error: "当前已有学习小组进行中，暂时不能创建新的小组" }, 409);
      this.ctx.storage.sql.exec("INSERT INTO active_room (id, code, started_at) VALUES (1, ?, ?)", input.code, input.startedAt);
      return json({ ok: true });
    }

    if (url.pathname === "/internal/release" && request.method === "POST") {
      const input = releaseSchema.parse(await request.json());
      this.ctx.storage.sql.exec("DELETE FROM active_room WHERE id = 1 AND code = ?", input.code);
      return json({ ok: true });
    }

    if (url.pathname === "/internal/end" && request.method === "POST") {
      const result = roomResultSchema.parse(await request.json()) satisfies RoomResult;
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec("DELETE FROM active_room WHERE id = 1 AND code = ?", result.code);
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO room_results (code, result_json, ended_at) VALUES (?, ?, ?)",
          result.code,
          JSON.stringify(result),
          result.endedAt,
        );
        this.ctx.storage.sql.exec(
          "DELETE FROM room_results WHERE code IN (SELECT code FROM room_results ORDER BY ended_at DESC LIMIT -1 OFFSET 5)",
        );
      });
      return json({ ok: true });
    }

    return json({ error: "Not found" }, 404);
  }
}