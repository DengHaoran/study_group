/** Cloudflare Worker entry point for the vinext application. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
export { CoordinatorObject } from "./coordinator-object";
export { RoomObject } from "./room-object";

interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace;
  COORDINATOR: DurableObjectNamespace;
  SERVICE_SESSION_ID?: string;
  WORKER_VERSION?: { id: string };
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

function serviceSessionId(env: Env): string {
  return env.SERVICE_SESSION_ID ?? env.WORKER_VERSION?.id ?? "local-fallback";
}

function coordinator(env: Env): DurableObjectStub {
  return env.COORDINATOR.get(env.COORDINATOR.idFromName("global"));
}

function coordinatorHeaders(env: Env): HeadersInit {
  return { "Content-Type": "application/json", "X-Service-Session": serviceSessionId(env) };
}

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return Response.json({ ok: true });
    }

    if (url.pathname === "/api/status" && request.method === "GET") {
      const response = await coordinator(env).fetch("https://coordinator/internal/status", {
        headers: coordinatorHeaders(env),
      });
      const status = await response.json() as { active: { startedAt: string } | null; history: unknown[] };
      return Response.json({
        active: status.active ? { startedAt: status.active.startedAt } : null,
        history: status.history,
      }, { headers: { "Cache-Control": "no-store" } });
    }

    if (url.pathname === "/api/rooms" && request.method === "POST") {
      const body = await request.json() as {
        name?: string;
        settings?: { maxBorrowHands: number | null; actionTimeoutSeconds: number; outsEnabled: boolean };
      };
      const name = body.name?.trim().slice(0, 16);
      if (!name) return Response.json({ error: "请输入昵称" }, { status: 400 });

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        const random = crypto.getRandomValues(new Uint8Array(6));
        const code = [...random].map((value) => alphabet[value % alphabet.length]).join("");
        const startedAt = new Date().toISOString();
        const reservation = await coordinator(env).fetch("https://coordinator/internal/reserve", {
          method: "POST",
          headers: coordinatorHeaders(env),
          body: JSON.stringify({ code, startedAt }),
        });
        if (!reservation.ok) return reservation;

        const playerId = crypto.randomUUID();
        const token = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
        const tokenHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        const room = env.ROOMS.get(env.ROOMS.idFromName(code));
        const response = await room.fetch("https://room/internal/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, ownerId: playerId, ownerName: name, tokenHash, settings: body.settings }),
        });
        if (response.ok) return Response.json({ code, playerId, token });

        await coordinator(env).fetch("https://coordinator/internal/release", {
          method: "POST",
          headers: coordinatorHeaders(env),
          body: JSON.stringify({ code }),
        });
        if (response.status !== 409) return response;
      }
      return Response.json({ error: "暂时无法创建学习小组，请重试" }, { status: 503 });
    }

    const roomMatch = url.pathname.match(/^\/api\/rooms\/([A-Z2-9]{6})(\/ws)?$/);
    if (roomMatch) {
      const code = roomMatch[1];
      const statusResponse = await coordinator(env).fetch("https://coordinator/internal/status", {
        headers: coordinatorHeaders(env),
      });
      const serviceStatus = await statusResponse.json() as { active: { code: string } | null };
      if (serviceStatus.active?.code !== code) {
        return Response.json({ error: "学习小组不存在或已经结束" }, { status: 410 });
      }

      const room = env.ROOMS.get(env.ROOMS.idFromName(code));
      if (roomMatch[2] === "/ws") {
        const target = new URL("https://room/internal/ws");
        target.search = url.search;
        return room.fetch(new Request(target, request));
      }
      if (request.method === "POST") {
        const body = await request.json() as { name?: string };
        const name = body.name?.trim().slice(0, 16);
        if (!name) return Response.json({ error: "请输入昵称" }, { status: 400 });

        for (let attempt = 0; attempt < 5; attempt += 1) {
          const playerId = crypto.randomUUID();
          const token = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");
          const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
          const tokenHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
          const response = await room.fetch("https://room/internal/join", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ playerId, name, tokenHash }),
          });
          if (response.ok) {
            const joined = await response.json() as { playerId?: string };
            return Response.json({ code, playerId: joined.playerId ?? playerId, token });
          }
          const error = await response.clone().json().catch(() => null) as { code?: string } | null;
          if (response.status === 409 && error?.code === "PLAYER_ID_CONFLICT") continue;
          return response;
        }
        return Response.json({ error: "暂时无法生成唯一玩家 ID，请重新加入" }, { status: 503 });
      }
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    return handler.fetch(request, env, ctx);
  },
};

export default worker;
