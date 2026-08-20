import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import {
  GameError,
  CHAT_MAX_GRAPHEMES,
  act,
  actOnTimeout,
  addPlayer,
  borrowChips,
  chatGraphemeCount,
  hasOnlyAllowedChatEmoji,
  createRoomState,
  disconnectPlayer,
  endRoom,
  leaveTable,
  normalizePlayerName,
  normalizeRoomState,
  reclaimPlayerByName,
  returnToTable,
  setPlayerSittingOut,
  revealLastHandCards,
  startHand,
  startNewTable,
  toPlayerView,
  updateRoomSettings,
  type BorrowRecord,
  type EngineResult,
  type RoomResult,
  type RoomState,
  type RoomSettings,
} from "../packages/game-engine";

interface Env {
  ROOMS: DurableObjectNamespace<RoomObject>;
  COORDINATOR: DurableObjectNamespace;
  SERVICE_SESSION_ID?: string;
  WORKER_VERSION?: { id: string };
}

function serviceSessionId(env: Env): string {
  return env.SERVICE_SESSION_ID ?? env.WORKER_VERSION?.id ?? "local-fallback";
}

interface SocketAttachment {
  playerId: string;
}

interface ChatMessage {
  id: string;
  playerId: string;
  playerName: string;
  text: string;
  sentAt: number;
}

const settingsSchema = z.object({
  maxBorrowHands: z.number().int().min(1).max(50).nullable(),
  actionTimeoutSeconds: z.number().int().min(10).max(120),
  outsEnabled: z.boolean(),
});

const createSchema = z.object({
  code: z.string().length(6),
  ownerId: z.string().min(1),
  ownerName: z.string().trim().min(1).max(16),
  tokenHash: z.string().length(64),
  settings: settingsSchema.optional(),
});

const joinSchema = z.object({
  playerId: z.string().min(1),
  name: z.string().trim().min(1).max(16),
  tokenHash: z.string().length(64),
});

const commandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start_hand"), commandId: z.string().min(8).max(100) }),
  z.object({ type: z.literal("new_table"), commandId: z.string().min(8).max(100) }),
  z.object({ type: z.literal("borrow"), commandId: z.string().min(8).max(100) }),
  z.object({ type: z.literal("fold"), commandId: z.string().min(8).max(100) }),
  z.object({ type: z.literal("check"), commandId: z.string().min(8).max(100) }),
  z.object({ type: z.literal("call"), commandId: z.string().min(8).max(100) }),
  z.object({ type: z.literal("leave"), commandId: z.string().min(8).max(100) }),
  z.object({ type: z.literal("raise_to"), commandId: z.string().min(8).max(100), amount: z.number().int().positive() }),
  z.object({ type: z.literal("show_cards"), commandId: z.string().min(8).max(100) }),
  z.object({ type: z.literal("set_sitting_out"), commandId: z.string().min(8).max(100), sittingOut: z.boolean() }),
  z.object({ type: z.literal("update_settings"), commandId: z.string().min(8).max(100), settings: settingsSchema }),
  z.object({ type: z.literal("chat"), commandId: z.string().min(8).max(100), text: z.string().max(160) }),
]);

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class RoomObject extends DurableObject<Env> {
  private readonly lastChatAt = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      const sql = this.ctx.storage.sql;
      sql.exec("CREATE TABLE IF NOT EXISTS room_state (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
      sql.exec("CREATE TABLE IF NOT EXISTS sessions (player_id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, created_at TEXT NOT NULL)");
      sql.exec("CREATE TABLE IF NOT EXISTS borrow_records (id TEXT PRIMARY KEY, command_id TEXT NOT NULL UNIQUE, player_id TEXT NOT NULL, amount INTEGER NOT NULL, status TEXT NOT NULL, requested_at TEXT NOT NULL, applied_at TEXT)");
      sql.exec("CREATE INDEX IF NOT EXISTS idx_borrow_records_player ON borrow_records(player_id)");
      sql.exec("CREATE TABLE IF NOT EXISTS processed_commands (command_id TEXT PRIMARY KEY, player_id TEXT NOT NULL, processed_at TEXT NOT NULL)");
      sql.exec("PRAGMA optimize");
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    });
  }

  private loadState(): RoomState | null {
    const rows = this.ctx.storage.sql.exec<{ state_json: string }>("SELECT state_json FROM room_state WHERE id = 1").toArray();
    return rows[0] ? normalizeRoomState(JSON.parse(rows[0].state_json) as RoomState) : null;
  }

  private writeResult(result: EngineResult, clearBorrowRecords = false): void {
    if (clearBorrowRecords) this.ctx.storage.sql.exec("DELETE FROM borrow_records");
    this.ctx.storage.sql.exec(
      "INSERT INTO room_state (id, state_json, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at",
      JSON.stringify(result.state),
      new Date().toISOString(),
    );
    for (const record of result.borrowRecords ?? []) this.saveBorrowRecord(record);
  }

  private saveResult(result: EngineResult, clearBorrowRecords = false): void {
    this.ctx.storage.transactionSync(() => this.writeResult(result, clearBorrowRecords));
  }

  private saveBorrowRecord(record: BorrowRecord): void {
    if (record.commandId.startsWith("queued_")) {
      const pending = this.ctx.storage.sql.exec<{ id: string }>(
        "SELECT id FROM borrow_records WHERE player_id = ? AND status = 'pending' ORDER BY requested_at LIMIT 1",
        record.playerId,
      ).toArray()[0];
      if (pending) {
        this.ctx.storage.sql.exec(
          "UPDATE borrow_records SET status = 'applied', applied_at = ? WHERE id = ?",
          record.appliedAt ?? new Date().toISOString(),
          pending.id,
        );
        return;
      }
    }
    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO borrow_records (id, command_id, player_id, amount, status, requested_at, applied_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      record.id,
      record.commandId,
      record.playerId,
      record.amount,
      record.status,
      record.requestedAt,
      record.appliedAt,
    );
  }

  private isProcessed(commandId: string): boolean {
    return this.ctx.storage.sql.exec<{ command_id: string }>(
      "SELECT command_id FROM processed_commands WHERE command_id = ?",
      commandId,
    ).toArray().length > 0;
  }

  private markProcessed(commandId: string, playerId: string): void {
    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO processed_commands (command_id, player_id, processed_at) VALUES (?, ?, ?)",
      commandId,
      playerId,
      new Date().toISOString(),
    );
  }

  private hasSession(playerId: string, tokenHash: string): boolean {
    return this.ctx.storage.sql.exec<{ player_id: string }>(
      "SELECT player_id FROM sessions WHERE player_id = ? AND token_hash = ?",
      playerId,
      tokenHash,
    ).toArray().length === 1;
  }

  private roomResult(state: RoomState, reason: RoomResult["endReason"]): RoomResult {
    return {
      code: state.code,
      startedAt: state.createdAt,
      endedAt: new Date().toISOString(),
      endReason: reason,
      players: [...state.players].sort((a, b) => a.seat - b.seat).map((player) => ({
        playerId: player.id,
        name: player.name,
        seat: player.seat,
        borrowed: player.borrowed,
        finalStack: player.stack,
        net: player.stack - player.borrowed,
      })),
    };
  }

  private async finishRoom(state: RoomState, reason: RoomResult["endReason"]): Promise<RoomState> {
    const ended = endRoom(state).state;
    const result = this.roomResult(ended, reason);
    this.ctx.storage.transactionSync(() => {
      this.writeResult({ state: ended });
      this.ctx.storage.sql.exec("UPDATE borrow_records SET status = 'cancelled' WHERE status = 'pending'");
    });
    const coordinator = this.env.COORDINATOR.get(this.env.COORDINATOR.idFromName("global"));
    await coordinator.fetch("https://coordinator/internal/end", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Service-Session": serviceSessionId(this.env) },
      body: JSON.stringify(result),
    });
    this.broadcast(ended);
    for (const client of this.ctx.getWebSockets()) {
      try { client.send(JSON.stringify({ type: "room_ended", reason })); } catch { /* socket closed */ }
    }
    return ended;
  }

  private broadcast(state: RoomState): void {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as SocketAttachment | null;
      if (!attachment) continue;
      try {
        socket.send(JSON.stringify({ type: "state", state: toPlayerView(state, attachment.playerId) }));
      } catch {
        // Hibernating sockets may close between enumeration and send.
      }
    }
  }

  private broadcastChat(message: ChatMessage): void {
    const payload = JSON.stringify({ type: "chat", chat: message });
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(payload); } catch { /* socket closed */ }
    }
  }

  private broadcastSettingsNotice(settings: RoomSettings): void {
    const maximum = settings.maxBorrowHands === null ? "不限" : `${settings.maxBorrowHands}手`;
    const payload = JSON.stringify({
      type: "settings_updated",
      message: `房主已更新设置：最多借 ${maximum} · 思考 ${settings.actionTimeoutSeconds} 秒 · 成牌提示${settings.outsEnabled ? "开启" : "关闭"}`,
    });
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(payload); } catch { /* socket closed */ }
    }
  }

  private async scheduleNextAlarm(state: RoomState): Promise<void> {
    if (state.status === "ended") {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const actionDeadline = state.hand?.actionDeadlineAt ? Date.parse(state.hand.actionDeadlineAt) : Number.POSITIVE_INFINITY;
    const owner = state.players.find((player) => player.id === state.ownerId);
    const existing = await this.ctx.storage.get<number>("ownerDisconnectDeadline");
    const ownerDeadline = owner?.connected ? Number.POSITIVE_INFINITY : (existing ?? Number.POSITIVE_INFINITY);
    const next = Math.min(actionDeadline, ownerDeadline);
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(Math.max(Date.now(), next));
    else await this.ctx.storage.deleteAlarm();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/internal/create" && request.method === "POST") {
      if (this.loadState()) return json({ error: "小组码已存在" }, 409);
      const parsed = createSchema.safeParse(await request.json());
      if (!parsed.success) return json({ error: "牌局参数不正确，请检查后重试" }, 400);
      const input = parsed.data;
      const state = createRoomState({ id: this.ctx.id.toString(), code: input.code, ownerId: input.ownerId, ownerName: input.ownerName, settings: input.settings });
      state.players[0].connected = false;
      this.ctx.storage.transactionSync(() => {
        this.writeResult({ state });
        this.ctx.storage.sql.exec(
          "INSERT INTO sessions (player_id, token_hash, created_at) VALUES (?, ?, ?)",
          input.ownerId,
          input.tokenHash,
          new Date().toISOString(),
        );
      });
      const ownerDisconnectDeadline = Date.now() + 120_000;
      await this.ctx.storage.put("ownerDisconnectDeadline", ownerDisconnectDeadline);
      await this.ctx.storage.setAlarm(ownerDisconnectDeadline);
      return json({ ok: true });
    }

    if (url.pathname === "/internal/join" && request.method === "POST") {
      const state = this.loadState();
      if (!state || state.status === "ended") return json({ error: "学习小组已经结束" }, 410);
      const input = joinSchema.parse(await request.json());
      let result: EngineResult;
      let actualPlayerId = input.playerId;
      try {
        const existing = state.players.find((player) => normalizePlayerName(player.name) === normalizePlayerName(input.name));
        if (existing) {
          result = reclaimPlayerByName(state, input.name);
          actualPlayerId = existing.id;
        } else {
          result = addPlayer(state, { id: input.playerId, name: input.name });
        }
      } catch (error) {
        if (error instanceof GameError) {
          const status = error.code === "PLAYER_ID_CONFLICT" || error.code === "PLAYER_NAME_CONFLICT" || error.code === "PLAYER_NAME_ACTIVE" ? 409 : 400;
          return json({ error: error.message, code: error.code }, status);
        }
        throw error;
      }
      this.ctx.storage.transactionSync(() => {
        this.writeResult(result);
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO sessions (player_id, token_hash, created_at) VALUES (?, ?, ?)",
          actualPlayerId,
          input.tokenHash,
          new Date().toISOString(),
        );
      });
      this.broadcast(result.state);
      return json({ ok: true, playerId: actualPlayerId });
    }

    if (url.pathname === "/internal/ws") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "需要 WebSocket 连接" }, 426);
      const playerId = url.searchParams.get("playerId") ?? "";
      const token = url.searchParams.get("token") ?? "";
      if (!playerId || !token || !this.hasSession(playerId, await sha256(token))) return json({ error: "身份验证失败" }, 401);
      const state = this.loadState();
      if (!state || state.status === "ended") return json({ error: "学习小组已经结束" }, 410);
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [`player:${playerId}`]);
      server.serializeAttachment({ playerId } satisfies SocketAttachment);
      if (state) {
        if (playerId === state.ownerId) await this.ctx.storage.delete("ownerDisconnectDeadline");
        const result = returnToTable(state, playerId);
        this.saveResult(result);
        server.send(JSON.stringify({ type: "state", state: toPlayerView(result.state, playerId) }));
        this.broadcast(result.state);
        await this.scheduleNextAlarm(result.state);
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    return json({ error: "Not found" }, 404);
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const attachment = socket.deserializeAttachment() as SocketAttachment | null;
    if (!attachment) return;
    try {
      const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
      const command = commandSchema.parse(JSON.parse(raw));
      let state = this.loadState();
      if (!state) throw new GameError("房间不存在", "ROOM_NOT_FOUND");
      const deadline = state.hand?.actionDeadlineAt ? Date.parse(state.hand.actionDeadlineAt) : Number.POSITIVE_INFINITY;
      if (state.hand && state.hand.actionSeat !== null && Date.now() >= deadline) {
        const timeoutResult = actOnTimeout(state);
        this.saveResult(timeoutResult);
        state = timeoutResult.state;
        this.broadcast(state);
        await this.scheduleNextAlarm(state);
      }
      if (command.type === "chat") {
        const player = state.players.find((candidate) => candidate.id === attachment.playerId);
        if (!player || !player.connected) throw new GameError("当前不能发送消息", "CHAT_NOT_ALLOWED");
        const text = command.text.trim();
        if (!text) throw new GameError("消息不能为空", "EMPTY_CHAT");
        if (chatGraphemeCount(text) > CHAT_MAX_GRAPHEMES) throw new GameError("消息不能超过20个字", "CHAT_TOO_LONG");
        if (!hasOnlyAllowedChatEmoji(text)) throw new GameError("只能使用聊天框提供的六种表情", "CHAT_EMOJI_NOT_ALLOWED");
        const sentAt = Date.now();
        if (sentAt - (this.lastChatAt.get(player.id) ?? 0) < 1_000) {
          throw new GameError("发得太快了，请稍等一下", "CHAT_RATE_LIMIT");
        }
        this.lastChatAt.set(player.id, sentAt);
        this.broadcastChat({ id: command.commandId, playerId: player.id, playerName: player.name, text, sentAt });
        return;
      }
      if (this.isProcessed(command.commandId)) {
        socket.send(JSON.stringify({ type: "state", state: toPlayerView(state, attachment.playerId) }));
        return;
      }

      let result: EngineResult;
      let clearBorrowRecords = false;
      switch (command.type) {
        case "start_hand": result = startHand(state, attachment.playerId); break;
        case "new_table":
          result = startNewTable(state, attachment.playerId);
          clearBorrowRecords = true;
          break;
        case "borrow": result = borrowChips(state, attachment.playerId, command.commandId); break;
        case "fold": result = act(state, attachment.playerId, { type: "fold" }); break;
        case "check": result = act(state, attachment.playerId, { type: "check" }); break;
        case "call": result = act(state, attachment.playerId, { type: "call" }); break;
        case "leave":
          if (attachment.playerId === state.ownerId) {
            await this.finishRoom(state, "owner_left");
            this.markProcessed(command.commandId, attachment.playerId);
            return;
          }
          result = leaveTable(state, attachment.playerId);
          break;
        case "raise_to": result = act(state, attachment.playerId, { type: "raiseTo", amount: command.amount }); break;
        case "show_cards": result = revealLastHandCards(state, attachment.playerId); break;
        case "set_sitting_out": result = setPlayerSittingOut(state, attachment.playerId, command.sittingOut); break;
        case "update_settings": result = updateRoomSettings(state, attachment.playerId, command.settings); break;
      }

      this.ctx.storage.transactionSync(() => {
        this.writeResult(result, clearBorrowRecords);
        this.markProcessed(command.commandId, attachment.playerId);
      });
      this.broadcast(result.state);
      if (command.type === "update_settings") this.broadcastSettingsNotice(result.state.settings);
      await this.scheduleNextAlarm(result.state);
      if (command.type === "leave") socket.send(JSON.stringify({ type: "left" }));
    } catch (error) {
      const messageText = error instanceof GameError ? error.message : error instanceof z.ZodError ? "消息格式不正确" : "操作失败，请重试";
      const code = error instanceof GameError ? error.code : "INVALID_COMMAND";
      socket.send(JSON.stringify({ type: "error", error: messageText, code }));
    }
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    const attachment = socket.deserializeAttachment() as SocketAttachment | null;
    let state = this.loadState();
    if (!attachment || !state) return;
    const stillConnected = this.ctx.getWebSockets(`player:${attachment.playerId}`).some((candidate) => candidate !== socket);
    if (!stillConnected) {
      const player = state.players.find((candidate) => candidate.id === attachment.playerId);
      if (player?.connected) {
        if (attachment.playerId === state.ownerId) {
          player.connected = false;
          state.version += 1;
          const deadline = Date.now() + 120_000;
          await this.ctx.storage.put("ownerDisconnectDeadline", deadline);
        } else {
          const result = disconnectPlayer(state, attachment.playerId);
          state = result.state;
        }
        this.saveResult({ state });
        this.broadcast(state);
        await this.scheduleNextAlarm(state);
      }
    }
  }

  async alarm(): Promise<void> {
    const state = this.loadState();
    if (!state || state.status === "ended") return;
    const owner = state.players.find((player) => player.id === state.ownerId);
    const ownerDeadline = await this.ctx.storage.get<number>("ownerDisconnectDeadline");
    if (!owner?.connected && ownerDeadline && Date.now() >= ownerDeadline) {
      await this.ctx.storage.delete("ownerDisconnectDeadline");
      await this.finishRoom(state, "owner_timeout");
      return;
    }

    let nextState = state;
    const hand = state.hand;
    const actionDeadline = hand?.actionDeadlineAt ? Date.parse(hand.actionDeadlineAt) : Number.POSITIVE_INFINITY;
    if (hand && hand.actionSeat !== null && Date.now() >= actionDeadline) {
      const result = actOnTimeout(state);
      this.saveResult(result);
      nextState = result.state;
      this.broadcast(nextState);
    }
    await this.scheduleNextAlarm(nextState);
  }
}
