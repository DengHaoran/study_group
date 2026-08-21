"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { BORROW_UNIT, CHAT_EMOJIS, CHAT_MAX_GRAPHEMES, analyzeOuts, chatGraphemeCount, getConstrainedSeatPositions, getEvenTableAngles, orderPlayersForViewer, truncateChatText } from "../packages/game-engine";
import type { Card as CardValue, PlayerView, RoomResult } from "../packages/game-engine";

interface Credentials {
  code: string;
  playerId: string;
  token: string;
}

type ConnectionState = "connecting" | "online" | "offline";

interface ChatMessage {
  id: string;
  playerId: string;
  playerName: string;
  text: string;
  sentAt: number;
  receivedAt: number;
}

const suitMap = {
  c: { symbol: "♣", className: "black" },
  d: { symbol: "♦", className: "red" },
  h: { symbol: "♥", className: "red" },
  s: { symbol: "♠", className: "black" },
} as const;

function sessionKey(code: string) {
  return `study-group:${code}`;
}

function legacySessionKey(code: string) {
  return `${atob("ZnJpZW5kcy1wb2tlcg==")}:${code}`;
}

function makeCommandId() {
  return crypto.randomUUID();
}

function PlayingCard({ value, small = false, hidden = false }: { value?: CardValue; small?: boolean; hidden?: boolean }) {
  if (hidden || !value) return <span className={`playing-card card-back ${small ? "small" : ""}`} aria-label="未公开的牌" />;
  const suit = suitMap[value[1] as keyof typeof suitMap];
  const displayRank = value[0] === "T" ? "10" : value[0];
  return (
    <span className={`playing-card ${suit.className} ${small ? "small" : ""}`} aria-label={`${displayRank}${suit.symbol}`}>
      <span className="card-rank">{displayRank}</span>
      <span className="card-suit">{suit.symbol}</span>
    </span>
  );
}

function compactCard(card: CardValue) {
  const suit = suitMap[card[1] as keyof typeof suitMap];
  return { text: `${card[0] === "T" ? "10" : card[0]}${suit.symbol}`, color: suit.className };
}

function percent(value: number | null) {
  return value === null ? "—" : `${(value * 100).toFixed(2)}%`;
}

interface ServiceStatus {
  active: { startedAt: string } | null;
  history: RoomResult[];
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(value));
}

function RoomHistory({ history }: { history: RoomResult[] }) {
  return (
    <section className="room-history">
      <div className="history-heading"><div><span>RECENT SESSIONS</span><h2>最近五次研讨结果</h2></div><p>仅保留在本次服务批次内</p></div>
      {history.length === 0 ? <div className="history-empty">本次服务还没有已结束的研讨记录</div> : (
        <div className="history-list">
          {history.map((room) => (
            <details className="history-card" key={`${room.code}-${room.endedAt}`}>
              <summary>
                <strong>{room.code}</strong>
                <span>{formatTime(room.startedAt)} — {formatTime(room.endedAt)}</span>
                <em>{room.players.length} 位组员</em>
                <b>查看盈亏</b>
              </summary>
              <div className="history-players">
                {room.players.map((player) => (
                  <div key={player.playerId}>
                    <span>{player.name}<small>借入 {player.borrowed} · 剩余 {player.finalStack}</small></span>
                    <strong className={player.net > 0 ? "positive" : player.net < 0 ? "negative" : "zero"}>{player.net > 0 ? "+" : ""}{player.net}</strong>
                  </div>
                ))}
              </div>
              <p>{room.endReason === "owner_left" ? "房主主动退出，研讨结束" : "房主离线超过两分钟，研讨结束"}</p>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function Landing({ initialCode, resumeCredentials, serviceStatus, onConnected }: { initialCode: string; resumeCredentials: Credentials | null; serviceStatus: ServiceStatus; onConnected: (credentials: Credentials) => void }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState(initialCode);
  const [mode, setMode] = useState<"create" | "join">(initialCode ? "join" : "create");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [maxBorrowHands, setMaxBorrowHands] = useState("");
  const [actionTimeoutSeconds, setActionTimeoutSeconds] = useState(20);
  const [outsEnabled, setOutsEnabled] = useState(true);
  const arrivedByInvite = initialCode.length === 6;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!name.trim()) return setError("先给自己起个昵称吧");
    if (mode === "join" && code.trim().length !== 6) return setError("小组码是 6 位字符");
    setBusy(true);
    try {
      const endpoint = mode === "create" ? "/api/rooms" : `/api/rooms/${code.trim().toUpperCase()}`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          ...(mode === "create" ? {
            settings: {
              maxBorrowHands: maxBorrowHands === "" ? null : Number(maxBorrowHands),
              actionTimeoutSeconds,
              outsEnabled,
            },
          } : {}),
        }),
      });
      const payload = await response.json() as Credentials & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "暂时无法进入房间");
      localStorage.setItem(sessionKey(payload.code), JSON.stringify(payload));
      window.history.replaceState({}, "", `/?room=${payload.code}`);
      onConnected(payload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "网络出了点问题，请再试一次");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="landing-shell">
      <div className="landing-glow glow-one" />
      <div className="landing-glow glow-two" />
      <header className="landing-nav">
        <div className="wordmark"><span className="wordmark-chip">Σ</span> 博弈论学术研讨会</div>
        <span className="free-pill"><span /> 研究积分 · 小组内部使用</span>
      </header>

      <section className="landing-grid">
        <div className="hero-copy">
          <p className="eyebrow">GAME THEORY STUDY GROUP</p>
          <h1>把策略推演搬到线上，<br /><em>和组员一起研讨。</em></h1>
          <p className="hero-lead">不用下载，不用注册。建立学习小组，把六位小组码发给成员，最多十二人随时参与。</p>
          <div className="feature-row">
            <div><strong>200</strong><span>首次获得研究积分</span></div>
            <div><strong>12</strong><span>最多同时参与</span></div>
            <div><strong>0</strong><span>无现金属性</span></div>
          </div>
        </div>

        <form className="entry-card" onSubmit={submit}>
          <div className="entry-tabs" role="tablist" aria-label="进入方式">
            <button type="button" className={mode === "create" ? "active" : ""} onClick={() => setMode("create")}>创建小组</button>
            <button type="button" className={mode === "join" ? "active" : ""} onClick={() => setMode("join")}>加入小组</button>
          </div>
          {mode === "join" && resumeCredentials && (
            <div className="resume-room-card">
              <div><strong>找到你在 {resumeCredentials.code} 的原身份</strong><span>返回后会继承原来的筹码和借码账目</span></div>
              <button type="button" onClick={() => {
                window.history.replaceState({}, "", `/?room=${resumeCredentials.code}`);
                onConnected(resumeCredentials);
              }}>返回小组</button>
            </div>
          )}
          {mode === "create" && serviceStatus.active && <div className="active-room-notice"><strong>当前已有学习小组进行中</strong><span>暂时不能创建新的小组；拿到小组码的成员仍可正常加入。</span></div>}
          <div className="entry-heading">
            <span className="mini-cards"><i>Σ</i><i>Δ</i></span>
            <div><h2>{mode === "create" ? "谁来主持本次研讨？" : "学习小组给你留了位置"}</h2><p>{mode === "create" ? "填个昵称，十秒建立小组" : arrivedByInvite ? "小组码已自动填写，只需输入昵称" : "输入组员发来的小组码"}</p></div>
          </div>
          <label>
            <span>你的昵称</span>
            <input value={name} onChange={(event) => setName(event.target.value.slice(0, 16))} placeholder="例如：老王" autoComplete="nickname" />
          </label>
          {mode === "join" && (
            <label>
              <span>六位小组码</span>
              <input className="code-input" value={code} readOnly={arrivedByInvite} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z2-9]/g, "").slice(0, 6))} placeholder="ABC123" autoCapitalize="characters" />
            </label>
          )}
          {mode === "create" && (
            <details className="create-settings">
              <summary><span>牌局参数</span><small>200筹码 · 盲注1/2固定 · {maxBorrowHands === "" ? "不限借入" : `最多${maxBorrowHands}手`} · {actionTimeoutSeconds}秒 · 成牌提示{outsEnabled ? "开" : "关"}</small></summary>
              <div className="create-settings-grid">
                <label><span>最多借几手</span><input type="number" min={1} max={50} disabled={maxBorrowHands === ""} value={maxBorrowHands || 10} onChange={(event) => setMaxBorrowHands(event.target.value.replace(/\D/g, "").slice(0, 2))} /></label>
                <label className="settings-check"><input type="checkbox" checked={maxBorrowHands === ""} onChange={(event) => setMaxBorrowHands(event.target.checked ? "" : "10")} /><span>不设上限</span></label>
                <label><span>思考时间（秒）</span><input type="number" min={10} max={120} value={actionTimeoutSeconds} onChange={(event) => setActionTimeoutSeconds(Math.min(120, Math.max(10, Number(event.target.value) || 10)))} /></label>
                <label className="settings-check"><input type="checkbox" checked={outsEnabled} onChange={(event) => setOutsEnabled(event.target.checked)} /><span>开启Outs与成牌概率</span></label>
              </div>
            </details>
          )}
          {error && <p className="form-error">{error}</p>}
          <button className="primary-entry" disabled={busy || (mode === "create" && Boolean(serviceStatus.active))}>{busy ? "正在连接…" : mode === "create" ? "创建学习小组" : "加入学习小组"}<span>→</span></button>
          <p className="privacy-note">🔒 小组默认不公开，只有拿到小组码的人能加入</p>
        </form>
      </section>
      <RoomHistory history={serviceStatus.history} />
      <footer className="landing-footer">仅供博弈论策略研究与积分记录 · 积分无现金价值</footer>
    </main>
  );
}

function StrategyTable({ state, meId, send, chatMessages }: { state: PlayerView; meId: string; send: (message: Record<string, unknown>) => void; chatMessages: ChatMessage[] }) {
  const displayedPlayers = state.hand?.players ?? state.lastResult?.players ?? [];
  const handPlayers = new Map(displayedPlayers.map((player) => [player.playerId, player]));
  const displayedBoard = state.hand?.board ?? state.lastResult?.board ?? [];
  const pot = state.hand
    ? state.hand.players.reduce((sum, player) => sum + player.totalBet, 0)
    : state.lastResult?.pots.reduce((sum, result) => sum + result.amount, 0) ?? 0;
  const dealerSeat = state.hand?.dealerSeat ?? state.lastResult?.dealerSeat;
  const smallBlindSeat = state.hand?.smallBlindSeat ?? state.lastResult?.smallBlindSeat;
  const bigBlindSeat = state.hand?.bigBlindSeat ?? state.lastResult?.bigBlindSeat;
  const me = state.players.find((player) => player.id === meId);
  const meHand = state.hand?.players.find((player) => player.playerId === meId);
  const isMyTurn = Boolean(me && state.hand?.actionSeat === me.seat);
  const toCall = meHand && state.hand ? Math.max(0, state.hand.currentBet - meHand.streetBet) : 0;
  const minimumRaise = state.hand ? state.hand.currentBet + state.hand.minRaise : 0;
  const maximumRaise = me && meHand ? me.stack + meHand.streetBet : 0;
  const actionKey = `${state.hand?.id ?? "none"}:${state.hand?.street ?? "none"}:${state.hand?.actionSeat ?? "none"}`;
  const [raiseDraft, setRaiseDraft] = useState({ key: actionKey, value: "" });
  const raiseAmount = raiseDraft.key === actionKey ? raiseDraft.value : "";
  const setRaiseAmount = (value: string) => setRaiseDraft({ key: actionKey, value });
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [chatNow, setChatNow] = useState(0);
  const raiseValue = Number(raiseAmount);
  const currentBet = state.hand?.currentBet ?? 0;
  const minimumAllowedRaise = Math.min(minimumRaise, maximumRaise);
  const raiseIsValid = raiseAmount !== ""
    && Number.isInteger(raiseValue)
    && raiseValue > currentBet
    && raiseValue <= maximumRaise
    && (raiseValue >= minimumRaise || raiseValue === maximumRaise);
  const raiseIsReopened = Boolean(meHand && !state.hand?.actedSinceFullRaise.includes(meId));
  const canRaise = isMyTurn && raiseIsReopened && maximumRaise > currentBet;
  const actionDeadline = state.hand?.actionDeadlineAt ? Date.parse(state.hand.actionDeadlineAt) : null;
  const secondsLeft = actionDeadline === null ? null : Math.max(0, Math.ceil((actionDeadline - clockNow) / 1000));
  const lastMe = state.lastResult?.players.find((player) => player.playerId === meId);
  const canShowCards = Boolean(state.lastResult && !state.hand && lastMe?.holeCards && !lastMe.winner
    && !(state.lastResult.voluntarilyRevealedIds ?? []).includes(meId));
  const tablePlayers = orderPlayersForViewer(state.players, meId);
  const tableAngles = getEvenTableAngles(Math.max(1, tablePlayers.length));
  const tableDensity = tablePlayers.length <= 6 ? "roomy" : tablePlayers.length <= 9 ? "medium" : "compact";
  const displayedMeHand = handPlayers.get(meId);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const feltRef = useRef<HTMLDivElement | null>(null);
  const [seatPositions, setSeatPositions] = useState<Record<string, { x: number; y: number }>>({});
  const playerLayoutKey = tablePlayers.map((player) => player.id).join("|");

  useEffect(() => {
    const stage = stageRef.current;
    const felt = feltRef.current;
    if (!stage || !felt) return;

    let animationFrame = 0;
    const measure = () => {
      window.cancelAnimationFrame(animationFrame);
      animationFrame = window.requestAnimationFrame(() => {
        const stageRect = stage.getBoundingClientRect();
        const feltRect = felt.getBoundingClientRect();
        const mobileCards = window.matchMedia("(max-height: 520px)").matches;
        const seatSizes = tablePlayers.map((player) => {
          const node = felt.querySelector<HTMLElement>(`.player-seat[data-player-id="${CSS.escape(player.id)}"]`);
          const rect = node?.getBoundingClientRect();
          return {
            width: rect?.width || (tableDensity === "compact" ? 96 : tableDensity === "medium" ? 106 : 116),
            height: rect?.height || (tableDensity === "compact" ? 51 : tableDensity === "medium" ? 54 : 58),
          };
        });
        const positions = getConstrainedSeatPositions({
          stage: { width: stageRect.width, height: stageRect.height },
          felt: {
            x: feltRect.left - stageRect.left,
            y: feltRect.top - stageRect.top,
            width: feltRect.width,
            height: feltRect.height,
          },
          angles: tableAngles,
          seatSizes,
          cardSize: mobileCards ? { width: 52, height: 36 } : { width: 66, height: 46 },
        });
        const next = Object.fromEntries(tablePlayers.map((player, index) => [player.id, {
          x: positions[index].x - (feltRect.left - stageRect.left),
          y: positions[index].y - (feltRect.top - stageRect.top),
        }]));
        setSeatPositions((current) => {
          const unchanged = tablePlayers.every((player) => {
            const before = current[player.id];
            const after = next[player.id];
            return before && Math.abs(before.x - after.x) < 0.25 && Math.abs(before.y - after.y) < 0.25;
          });
          return unchanged && Object.keys(current).length === tablePlayers.length ? current : next;
        });
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    observer.observe(felt);
    felt.querySelectorAll<HTMLElement>(".player-seat").forEach((node) => observer.observe(node));
    measure();
    return () => {
      window.cancelAnimationFrame(animationFrame);
      observer.disconnect();
    };
  }, [playerLayoutKey, tableDensity, tableAngles]);

  useEffect(() => {
    if (actionDeadline === null) return;
    const timer = window.setInterval(() => setClockNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [actionDeadline]);

  useEffect(() => {
    if (chatMessages.length === 0) return;
    const timer = window.setInterval(() => setChatNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [chatMessages.length]);

  const latestVisibleChat = new Map<string, ChatMessage>();
  for (const message of chatMessages) {
    const visibleNow = chatNow === 0 ? message.receivedAt : chatNow;
    if (visibleNow - message.receivedAt < 5_000) latestVisibleChat.set(message.playerId, message);
  }

  function choosePotRaise(fraction: number) {
    if (!meHand || !canRaise) return;
    const potAfterCall = pot + toCall;
    const target = meHand.streetBet + toCall + Math.ceil(potAfterCall * fraction);
    const legalTarget = Math.min(maximumRaise, Math.max(minimumAllowedRaise, target));
    setRaiseAmount(String(legalTarget));
  }

  return (
    <div className="table-column">
      <div className="table-scroll">
        <div className="study-stage" ref={stageRef}>
          <div className={`felt-table density-${tableDensity}`} ref={feltRef}>
            <div className="felt-ring" />
            <div className="table-center">
              <span className="table-mark">研讨会</span>
              <div className="pot-label"><span>底池</span><strong>{pot}</strong></div>
              <div className="community-cards">
                {Array.from({ length: 5 }, (_, index) => displayedBoard[index]
                  ? <PlayingCard key={index} value={displayedBoard[index]} />
                  : <span key={index} className="card-slot" />)}
              </div>
              {state.lastResult && !state.hand && <p className="last-result">{state.lastResult.summary}</p>}
            </div>

            {tablePlayers.map((player, playerIndex) => {
              const angle = tableAngles[playerIndex];
              const cosine = Math.cos(angle);
              const sine = Math.sin(angle);
              const handPlayer = handPlayers.get(player.id);
              const chatMessage = latestVisibleChat.get(player.id);
              const isActing = state.hand?.actionSeat === player.seat;
              const constrainedPosition = seatPositions[player.id];
              const bubbleDirection = Math.abs(cosine) > Math.abs(sine)
                ? cosine > 0 ? "bubble-left" : "bubble-right"
                : sine > 0 ? "bubble-up" : "bubble-down";
              const style = {
                "--player-x": constrainedPosition ? `${constrainedPosition.x}px` : `${50 + cosine * 57}%`,
                "--player-y": constrainedPosition ? `${constrainedPosition.y}px` : `${50 + sine * 64}%`,
                "--mobile-player-x": constrainedPosition ? `${constrainedPosition.x}px` : `${50 + cosine * 55}%`,
                "--mobile-player-y": constrainedPosition ? `${constrainedPosition.y}px` : `${50 + sine * 58}%`,
                "--cards-x": `${50 + cosine * 44}%`,
                "--cards-y": `${50 + sine * 44}%`,
                "--mobile-cards-x": `${50 + cosine * 43}%`,
                "--mobile-cards-y": `${50 + sine * 42}%`,
                "--bet-x": `${50 + cosine * 31}%`,
                "--bet-y": `${50 + sine * 31}%`,
                "--mobile-bet-x": `${50 + cosine * 30}%`,
                "--mobile-bet-y": `${50 + sine * 29}%`,
              } as CSSProperties;
              return (
                <div key={player.id} className={`player-cluster ${player.id === meId ? "is-me" : ""} ${isActing ? "is-acting" : ""} ${isActing && secondsLeft !== null && secondsLeft <= 5 ? "is-urgent" : ""} ${handPlayer?.folded ? "is-folded" : ""} ${handPlayer && "winner" in handPlayer && handPlayer.winner ? "is-winner" : ""} ${player.sittingOut && !handPlayer ? "is-sitting-out" : ""} ${chatMessage ? "has-chat" : ""}`} style={style}>
                  <div className="player-seat" data-player-id={player.id}>
                    {chatMessage && <div className={`seat-chat-bubble ${bubbleDirection}`}>{chatMessage.text}</div>}
                    <div className="player-pod">
                      {isActing && <em className="acting-label">{player.id === meId ? "轮到你" : "行动中"}</em>}
                      <span className={`presence ${player.connected ? "online" : ""}`} />
                      <div className="player-name">{player.name}{player.id === meId && <small>你</small>}</div>
                      <div className="player-stack"><span>后手</span><strong>{player.stack}</strong></div>
                      {player.pendingBorrow > 0 && <em>+{player.pendingBorrow} 待到账</em>}
                      {handPlayer && "winner" in handPlayer && handPlayer.winner && <em className="winner-label">赢家</em>}
                      {handPlayer && "allIn" in handPlayer && handPlayer.allIn && !handPlayer.folded && <em className="all-in-label">全下</em>}
                      {handPlayer?.folded && <em className="folded-label">已弃牌</em>}
                      {player.sittingOut && <em className="sitting-out-label">{handPlayer ? "下手暂离" : "暂离"}</em>}
                      {!player.sittingOut && state.hand && !handPlayer && <em className="waiting-next-label">等待下手</em>}
                      {player.seat === dealerSeat && <b className="position-badge dealer">滴勒</b>}
                      {player.seat === smallBlindSeat && <b className="position-badge blind">小瞎</b>}
                      {player.seat === bigBlindSeat && <b className="position-badge blind big">大瞎</b>}
                    </div>
                  </div>
                  {handPlayer && <div className="hole-cards" aria-label={`${player.name}的手牌`}>
                    {handPlayer.holeCards
                      ? handPlayer.holeCards.map((card, index) => <PlayingCard key={index} value={card} small />)
                      : <><PlayingCard small hidden /><PlayingCard small hidden /></>}
                  </div>}
                  {handPlayer && "streetBet" in handPlayer && handPlayer.streetBet > 0 && (
                    <div className="seat-bet" aria-label={`${player.name}本轮下注${handPlayer.streetBet}`} title={`本手累计投入 ${handPlayer.totalBet}`}>
                      <span className="chip-stack" aria-hidden="true"><i /><i /><i /></span>
                      <strong>{handPlayer.streetBet}</strong>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="action-dock">
        <section className={`my-hand-hud ${displayedMeHand?.folded ? "is-folded" : ""}`} aria-label="我的手牌">
          <div><span>我的手牌</span><small>{displayedMeHand?.folded ? "已弃牌" : state.hand ? "本手" : state.lastResult ? "上一手" : "等待发牌"}</small></div>
          <div className="my-hand-cards">
            {displayedMeHand?.holeCards
              ? displayedMeHand.holeCards.map((card, index) => <PlayingCard key={index} value={card} />)
              : <><PlayingCard hidden /><PlayingCard hidden /></>}
          </div>
        </section>
        <div className="action-main">
          <div className="turn-message">
            {state.hand ? (isMyTurn ? <><span className="pulse-dot" />轮到你了</> : `等待 ${state.players.find((player) => player.seat === state.hand?.actionSeat)?.name ?? "其他玩家"} 操作`) : "等待房主开始下一手"}
            {state.hand && secondsLeft !== null && <strong className={secondsLeft <= 5 ? "turn-clock urgent" : "turn-clock"}>{secondsLeft}s</strong>}
          </div>
          {isMyTurn ? (
            <div className="action-buttons">
            <button className="action secondary" onClick={() => send({ type: "fold" })}>弃牌</button>
            <button className="action light" onClick={() => send({ type: toCall === 0 ? "check" : "call" })}>{toCall === 0 ? "过牌" : `跟注 ${Math.min(toCall, me?.stack ?? 0)}`}</button>
            <div className="raise-control">
              <label>
                <span>加注到</span>
                <input
                  type="number"
                  inputMode="numeric"
                  step={1}
                  min={minimumAllowedRaise}
                  max={maximumRaise}
                  value={raiseAmount}
                  aria-invalid={!raiseIsValid}
                  placeholder="输入筹码"
                  onChange={(event) => {
                    const raw = event.target.value;
                    if (!/^\d*$/.test(raw)) return;
                    if (raw === "") return setRaiseAmount("");
                    setRaiseAmount(String(Math.min(Number(raw), maximumRaise)));
                  }}
                />
                <small>{maximumRaise > currentBet ? `可加到 ${minimumAllowedRaise}–${maximumRaise}` : "筹码不足，无法加注"}</small>
              </label>
              <div className="raise-presets" aria-label="快捷加注">
                <button disabled={!canRaise} onClick={() => choosePotRaise(1 / 3)}>1/3池</button>
                <button disabled={!canRaise} onClick={() => choosePotRaise(1 / 2)}>半池</button>
                <button disabled={!canRaise} onClick={() => choosePotRaise(1)}>满池</button>
                <button disabled={!canRaise} onClick={() => setRaiseAmount(String(maximumRaise))}>全下</button>
              </div>
              <button className="action gold" disabled={!raiseIsValid || !canRaise} onClick={() => send({ type: "raise_to", amount: raiseValue })}>加到 {raiseIsValid ? raiseValue : "—"}</button>
            </div>
            </div>
          ) : <div className="action-placeholder">{canShowCards
            ? <button className="show-cards-button" onClick={() => send({ type: "show_cards" })}>主动亮出上一手牌</button>
            : state.lastResult && !state.hand ? "上一手结果已保留，等待房主开始下一手" : meHand?.folded ? "本轮已退出，休息一下" : "操作会在轮到你时出现"}</div>}
        </div>
      </div>
    </div>
  );
}

function ChatPanel({ messages, value, onChange, onSend }: {
  messages: ChatMessage[];
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages]);

  return (
    <section className="side-chat" aria-label="小组聊天">
      <div className="chat-list" ref={listRef}>
        {messages.length === 0 ? <p>还没有消息，打个招呼吧</p> : messages.map((message) => (
          <div className="chat-message" key={message.id}><strong>{message.playerName}</strong><span>{message.text}</span></div>
        ))}
      </div>
      <div className="chat-emojis" aria-label="快捷表情">
        {CHAT_EMOJIS.map((emoji) => <button key={emoji.label} title={emoji.label} aria-label={emoji.label} onClick={() => onChange(truncateChatText(value + emoji.value))}>{emoji.value}</button>)}
      </div>
      <form className="chat-compose" onSubmit={(event) => { event.preventDefault(); onSend(); }}>
        <input value={value} onChange={(event) => onChange(truncateChatText(event.target.value))} placeholder="说点什么…" aria-label="聊天消息" />
        <span>{chatGraphemeCount(value)}/{CHAT_MAX_GRAPHEMES}</span>
        <button disabled={value.trim().length === 0}>发送</button>
      </form>
    </section>
  );
}

function Ledger({ state }: { state: PlayerView }) {
  const handMap = new Map(state.hand?.players.map((player) => [player.playerId, player]) ?? []);
  return (
    <section className="ledger-card">
      <div className="panel-heading"><div><span>本桌记账</span><h2>第 {state.tableNumber} 桌</h2></div><small>每手结算后更新</small></div>
      <div className="ledger-head"><span>玩家</span><span>实时账目</span><span>暂计输赢</span></div>
      <div className="ledger-list">
        {[...state.players].sort((a, b) => a.seat - b.seat).map((player) => {
          const committed = handMap.get(player.id)?.totalBet ?? 0;
          const provisionalNet = player.stack + committed - player.borrowed;
          return (
            <div className="ledger-row" key={player.id}>
              <span><i>{player.name.slice(0, 1)}</i><b>{player.name}</b>{player.sittingOut && <em>{handMap.has(player.id) ? "下手暂离" : "暂离"}</em>}</span>
              <span><b>后手 {player.stack} · 投入 {committed}</b><small>借 {player.borrowCount} 手 / {player.borrowed}{player.pendingBorrow > 0 ? ` · 待到账 ${player.pendingBorrow}` : ""}</small></span>
              <strong className={provisionalNet > 0 ? "positive" : provisionalNet < 0 ? "negative" : "zero"}>{provisionalNet > 0 ? "+" : ""}{provisionalNet}</strong>
            </div>
          );
        })}
      </div>
      <div className="ledger-total"><span>全桌累计借入</span><strong>{state.players.reduce((sum, player) => sum + player.borrowed, 0)}</strong></div>
    </section>
  );
}

function OutsPanel({ state, meId }: { state: PlayerView; meId: string }) {
  const meHand = state.hand?.players.find((player) => player.playerId === meId);
  const firstHoleCard = meHand?.holeCards?.[0] ?? null;
  const secondHoleCard = meHand?.holeCards?.[1] ?? null;
  const boardSignature = state.hand?.board.join(",") ?? "";
  const analysis = useMemo(() => {
    if (!state.settings.outsEnabled || !firstHoleCard || !secondHoleCard) return null;
    const board = boardSignature ? boardSignature.split(",") as CardValue[] : [];
    return analyzeOuts({ holeCards: [firstHoleCard, secondHoleCard], board });
  }, [boardSignature, firstHoleCard, secondHoleCard, state.settings.outsEnabled]);

  let content;
  if (!state.settings.outsEnabled) {
    content = <p className="outs-empty">房主未开启本桌成牌提示。</p>;
  } else if (!state.hand || !meHand?.holeCards) {
    content = <p className="outs-empty">下一手翻牌后开始计算。</p>;
  } else if (meHand.folded) {
    content = <p className="outs-empty">你已退出本轮，停止更新成牌提示。</p>;
  } else if (!analysis || analysis.stage === "preflop") {
    content = <p className="outs-empty">翻牌前不定义 Outs，翻牌后自动显示。</p>;
  } else if (analysis.stage === "river") {
    content = <div className="outs-river"><span>当前牌型</span><strong>{analysis.currentHandLabel}</strong><p>公共牌已经发完，没有后续 Outs。</p></div>;
  } else {
    const nextLabel = analysis.stage === "flop" ? "转牌命中" : "河牌命中";
    const laterLabel = analysis.stage === "flop" ? "河牌前提升" : "河牌成牌";
    content = (
      <>
        <div className="outs-current"><span>当前牌型</span><strong>{analysis.currentHandLabel}</strong></div>
        <div className="outs-metrics" aria-live="polite">
          <div><span>直接 Outs</span><strong>{analysis.outs.length}<small> 张</small></strong></div>
          <div><span>{nextLabel}</span><strong>{percent(analysis.nextCardProbability)}</strong><small>{analysis.outs.length}/{analysis.unknownCardCount}</small></div>
          <div><span>{laterLabel}</span><strong>{percent(analysis.byRiverProbability)}</strong><small>{analysis.exactRunoutCount.toLocaleString("zh-CN")} 种精确枚举</small></div>
        </div>
        {analysis.backdoorProbability !== null && analysis.backdoorProbability > 0 && (
          <p className="backdoor-note">后门提升约 {percent(analysis.backdoorProbability)}，需要后两张共同配合。</p>
        )}
        {analysis.categories.length > 0 ? (
          <details className="outs-details">
            <summary>查看 Outs 明细</summary>
            <div className="outs-category-list">
              {analysis.categories.map((category) => (
                <div key={category.label} className="outs-category">
                  <span>{category.label}<b>{category.cards.length}</b></span>
                  <div>{category.cards.map((card) => {
                    const display = compactCard(card);
                    return <i className={display.color} key={`${category.label}-${card}`}>{display.text}</i>;
                  })}</div>
                </div>
              ))}
            </div>
            {analysis.overlapCards.length > 0 && <p className="overlap-note">重叠牌只计一次：{analysis.overlapCards.map((card) => compactCard(card).text).join("、")}</p>}
          </details>
        ) : <p className="outs-none">目前没有能在下一张直接提升牌型的 Outs。</p>}
        <details className="outs-terms">
          <summary>术语与计算范围</summary>
          <p><b>Outs</b> 是下一张出现后能提升你牌型的未知牌；<b>后门</b> 是需要后两张共同配合的机会。这里只使用你的底牌和已公开公共牌，牌型提升不等于一定获胜。</p>
        </details>
        <p className="outs-warning">{analysis.warnings.join(" ")}</p>
      </>
    );
  }

  return (
    <section className="outs-card">
      <div className="outs-heading"><div><span>本机精确计算</span><h2>Outs 与成牌概率</h2></div><b>仅你可见</b></div>
      {content}
    </section>
  );
}

function HostSettings({ state, send }: { state: PlayerView; send: (message: Record<string, unknown>) => void }) {
  const [maximum, setMaximum] = useState(state.settings.maxBorrowHands === null ? "" : String(state.settings.maxBorrowHands));
  const [seconds, setSeconds] = useState(state.settings.actionTimeoutSeconds);
  const [outsEnabled, setOutsEnabled] = useState(state.settings.outsEnabled);

  const maximumValue = maximum === "" ? null : Math.min(50, Math.max(1, Number(maximum) || 1));
  return (
    <section className="settings-card">
      <div className="settings-heading"><span>牌局设置</span><small>筹码 200 · 小瞎/大瞎 1/2 固定</small></div>
      <div className="settings-fields">
        <div className="setting-row">
          <label><span>最多借几手</span><input type="number" min={1} max={50} disabled={Boolean(state.hand) || maximum === ""} value={maximum || 10} onChange={(event) => setMaximum(event.target.value.replace(/\D/g, "").slice(0, 2))} /></label>
          <label className="inline-check"><input type="checkbox" disabled={Boolean(state.hand)} checked={maximum === ""} onChange={(event) => setMaximum(event.target.checked ? "" : "10")} />不限</label>
          {state.hand && <small>本手结束后可以修改借入上限</small>}
        </div>
        <div className="setting-row">
          <label><span>下一次行动起</span><input type="number" min={10} max={120} value={seconds} onChange={(event) => setSeconds(Math.min(120, Math.max(10, Number(event.target.value) || 10)))} /></label>
          <div className="time-presets">{[15, 20, 30, 60].map((value) => <button type="button" key={value} onClick={() => setSeconds(value)}>{value}秒</button>)}</div>
        </div>
        <label className="setting-toggle"><span><b>Outs与成牌概率</b><small>立即对所有玩家生效</small></span><input type="checkbox" aria-label="开启Outs与成牌概率" checked={outsEnabled} onChange={(event) => setOutsEnabled(event.target.checked)} /></label>
        <button type="button" className="save-settings" onClick={() => send({
          type: "update_settings",
          settings: {
            maxBorrowHands: state.hand ? state.settings.maxBorrowHands : maximumValue,
            actionTimeoutSeconds: seconds,
            outsEnabled,
          },
        })}>保存设置</button>
      </div>
    </section>
  );
}

function GameRoom({ credentials, onLeave, onRoomEnded }: { credentials: Credentials; onLeave: () => void; onRoomEnded: () => void }) {
  const [state, setState] = useState<PlayerView | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [notice, setNotice] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatUnread, setChatUnread] = useState(0);
  const [chatText, setChatText] = useState("");
  const [hostPanelOpen, setHostPanelOpen] = useState(false);
  const [sidePanelOpen, setSidePanelOpen] = useState(true);
  const chatOpenRef = useRef(false);
  const lastChatSentAtRef = useRef(0);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const open = () => {
      if (cancelled) return;
      setConnection("connecting");
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(`${protocol}//${window.location.host}/api/rooms/${credentials.code}/ws?playerId=${encodeURIComponent(credentials.playerId)}&token=${encodeURIComponent(credentials.token)}`);
      socketRef.current = socket;
      socket.onopen = () => setConnection("online");
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data) as { type: string; state?: PlayerView; error?: string; message?: string; chat?: Omit<ChatMessage, "receivedAt"> };
        if (message.type === "state" && message.state) setState(message.state);
        if (message.type === "chat" && message.chat) {
          const received = { ...message.chat, receivedAt: Date.now() };
          setChatMessages((current) => [...current, received].slice(-50));
          if (!chatOpenRef.current) setChatUnread((current) => current + 1);
        }
        if (message.type === "left") onLeave();
        if (message.type === "room_ended") onRoomEnded();
        if (message.type === "settings_updated") {
          setNotice(message.message ?? "房主已更新牌局设置");
          window.setTimeout(() => setNotice(""), 3200);
        }
        if (message.type === "error") {
          setLeaving(false);
          setNotice(message.error ?? "操作失败");
          window.setTimeout(() => setNotice(""), 3200);
        }
      };
      socket.onclose = () => {
        if (cancelled) return;
        setConnection("offline");
        retryTimer = setTimeout(open, 1800);
      };
    };
    open();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      socketRef.current?.close();
    };
  }, [credentials, onLeave, onRoomEnded]);

  const send = useCallback((message: Record<string, unknown>) => {
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setNotice("正在重新连接，请稍等");
      return false;
    }
    socketRef.current.send(JSON.stringify({ ...message, commandId: makeCommandId() }));
    return true;
  }, []);

  const inviteUrl = typeof window === "undefined" ? "" : `${window.location.origin}/?room=${credentials.code}`;
  const me = state?.players.find((player) => player.id === credentials.playerId);
  const isOwner = state?.ownerId === credentials.playerId;
  const activePlayerCount = state?.players.filter((player) => !player.sittingOut && player.stack > 0).length ?? 0;
  const usedBorrowHands = me ? me.borrowCount + Math.floor(me.pendingBorrow / BORROW_UNIT) : 0;
  const currentBorrowLimit = state?.settings.maxBorrowHands;
  const borrowLimitReached = Boolean(me && currentBorrowLimit !== null && currentBorrowLimit !== undefined && usedBorrowHands >= currentBorrowLimit);
  const meInCurrentHand = Boolean(state?.hand?.players.some((player) => player.playerId === credentials.playerId));
  const participationHint = me?.sittingOut
    ? (meInCurrentHand ? "本手继续参与，下手起暂离" : "当前暂离，点击后从下一手回归")
    : (state?.hand && !meInCurrentHand ? "已回归，将从下一手参与" : "点击后从下一手暂离");

  useEffect(() => {
    chatOpenRef.current = sidePanelOpen;
    if (sidePanelOpen) setChatUnread(0);
  }, [sidePanelOpen]);

  useEffect(() => {
    const compactLandscape = window.matchMedia("(max-width: 799px) and (orientation: landscape)");
    const syncPanel = () => setSidePanelOpen(!compactLandscape.matches);
    const timer = window.setTimeout(syncPanel, 0);
    compactLandscape.addEventListener("change", syncPanel);
    return () => {
      window.clearTimeout(timer);
      compactLandscape.removeEventListener("change", syncPanel);
    };
  }, []);

  function sendChat() {
    const text = chatText.trim();
    if (!text) return;
    const sentAt = Date.now();
    if (sentAt - lastChatSentAtRef.current < 1_000) {
      setNotice("发得太快了，请稍等一下");
      window.setTimeout(() => setNotice(""), 1800);
      return;
    }
    if (send({ type: "chat", text })) {
      lastChatSentAtRef.current = sentAt;
      setChatText("");
    }
  }

  async function copyInvite() {
    await navigator.clipboard.writeText(inviteUrl);
    setNotice("邀请链接已复制");
    window.setTimeout(() => setNotice(""), 2200);
  }

  function requestLeave() {
    const message = isOwner
      ? "你是房主。退出后整个研讨立即结束；未完成的本手下注会退回，并保存最终盈亏。确定退出吗？"
      : "退出后会保留你的身份、筹码和借码账目。若本轮仍在进行，系统会自动退出本轮。确定退出吗？";
    if (!confirm(message)) return;
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setNotice("正在重新连接，请稍后再退出");
      return;
    }
    setLeaving(true);
    socketRef.current.send(JSON.stringify({ type: "leave", commandId: makeCommandId() }));
  }

  function toggleSittingOut() {
    if (!me) return;
    const next = !me.sittingOut;
    if (send({ type: "set_sitting_out", sittingOut: next })) {
      setNotice(next ? (meInCurrentHand ? "本手继续，下手起暂离" : "已暂离牌局") : (state?.hand && !meInCurrentHand ? "已回归，将从下一手参与" : "已回归牌局"));
      window.setTimeout(() => setNotice(""), 2600);
    }
  }

  async function copySummary() {
    if (!state) return;
    if (state.hand) {
      setNotice("请等本轮结束后再复制最终账目");
      window.setTimeout(() => setNotice(""), 2600);
      return;
    }
    const lines = [...state.players].sort((a, b) => a.seat - b.seat).map((player) => `${player.name}：借 ${player.borrowCount} 手（${player.borrowed}），剩余 ${player.stack}，净输赢 ${player.stack - player.borrowed >= 0 ? "+" : ""}${player.stack - player.borrowed}`);
    await navigator.clipboard.writeText(`学习小组 · 第 ${state.tableNumber} 次研讨结算\n${lines.join("\n")}`);
    setNotice("本桌账目已复制");
    window.setTimeout(() => setNotice(""), 2200);
  }

  if (!state) return <div className="loading-room"><span className="chip-loader">Σ</span><h1>正在准备研讨环境</h1><p>连接到学习小组 {credentials.code}…</p></div>;

  return (
    <main className="game-shell">
      <div className="rotate-hint"><b>↻</b><span>手机横屏体验更好</span></div>
      {notice && <div className="toast">{notice}</div>}
      <header className="game-topbar">
        <div className="game-brand"><span>Σ</span><div><strong>博弈论研讨会</strong><small>学习小组</small></div></div>
        <div className="room-code-block"><small>小组码</small><strong>{credentials.code}</strong></div>
      </header>

      <div className={`game-layout ${sidePanelOpen ? "side-panel-open" : ""}`}>
        <StrategyTable state={state} meId={credentials.playerId} send={send} chatMessages={chatMessages} />
        <aside className="game-side-stack" aria-label="牌局信息">
          <button className="side-stack-toggle" onClick={() => setSidePanelOpen((current) => !current)} aria-expanded={sidePanelOpen} aria-label={sidePanelOpen ? "收起牌局信息" : "展开牌局信息"}>
            <span>信息</span>{chatUnread > 0 && <b>{Math.min(chatUnread, 99)}</b>}
          </button>
          <div className="side-stack-content">
            <header><div><strong>牌局信息</strong><small>常用操作与牌局数据</small></div><button className="side-panel-close" onClick={() => setSidePanelOpen(false)} aria-label="收起右侧信息">×</button></header>
            <section className="side-controls-section" aria-label="牌局操作">
              <div className="side-controls-meta">
                <strong>常用操作</strong>
                <span className={`connection ${connection}`} title={connection === "online" ? "已连接" : connection === "connecting" ? "连接中" : "重连中"}><i />{connection === "online" ? "已连接" : connection === "connecting" ? "连接中" : "重连中"}</span>
              </div>
              <div className="side-control-grid">
                <button className="side-control-button copy" onClick={copyInvite}>复制邀请链接</button>
                {isOwner && <button className="side-control-button primary" disabled={Boolean(state.hand) || activePlayerCount < 2} title={activePlayerCount < 2 ? "至少需要两位有效玩家" : state.hand ? "本手正在进行" : "一键开始下一手"} onClick={() => send({ type: "start_hand" })}>{state.hand ? "本手进行中" : "开始下一手"}</button>}
                {isOwner && <button className={`side-control-button ${hostPanelOpen ? "active" : ""}`} onClick={() => setHostPanelOpen((current) => !current)}>主持人设置</button>}
                <button className="side-control-button" disabled={borrowLimitReached} title={`已借 ${usedBorrowHands}${state.settings.maxBorrowHands === null ? "" : `/${state.settings.maxBorrowHands}`} 手`} onClick={() => send({ type: "borrow" })}>{borrowLimitReached ? "借入已满" : "再借 +200"}</button>
                <button className={`side-control-button ${me?.sittingOut ? "returning" : ""}`} title={participationHint} onClick={toggleSittingOut}>{me?.sittingOut ? "回归牌局" : "暂离牌局"}</button>
                <button className="side-control-button danger" disabled={leaving} onClick={requestLeave}>{leaving ? "正在退出…" : "退出研讨"}</button>
              </div>
            </section>
            <section className="side-stack-section outs-section">
              <div className="side-section-heading"><strong>成牌分析</strong><small>只使用本人可见信息</small></div>
              <OutsPanel state={state} meId={credentials.playerId} />
            </section>
            <section className="side-stack-section chat-section">
              <div className="side-section-heading"><strong>小组聊天</strong><small>仅当前页面保存</small></div>
              <ChatPanel messages={chatMessages} value={chatText} onChange={setChatText} onSend={sendChat} />
            </section>
            <section className="side-stack-section ledger-section">
              <div className="side-section-heading"><strong>实时盈亏</strong><small>第 {state.tableNumber} 桌 · 实时暂计</small></div>
              <Ledger state={state} />
              <div className="side-ledger-actions"><button onClick={copySummary}>复制账目</button><small>研究积分无现金价值</small></div>
            </section>
          </div>
        </aside>
      </div>

      {hostPanelOpen && isOwner && <div className="room-overlay top-overlay">
        <button className="room-overlay-dismiss" onClick={() => setHostPanelOpen(false)} aria-label="关闭主持人控制" />
        <section className="room-sheet host-sheet" role="dialog" aria-modal="true" aria-label="主持人控制">
          <header><div><strong>主持人控制</strong><small>固定盲注 {state.smallBlind} / {state.bigBlind}</small></div><button onClick={() => setHostPanelOpen(false)} aria-label="关闭主持人控制">×</button></header>
          <section className="host-controls">
            <button className="new-table-button" disabled={Boolean(state.hand)} onClick={() => { if (confirm("开新桌会清空当前桌账目，确定已经复制结算了吗？")) send({ type: "new_table" }); }}>结算后开新桌</button>
          </section>
          <HostSettings key={`${state.settings.maxBorrowHands ?? "none"}:${state.settings.actionTimeoutSeconds}:${state.settings.outsEnabled}`} state={state} send={send} />
        </section>
      </div>}

    </main>
  );
}

export function StudyGroupApp() {
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [rememberedCredentials, setRememberedCredentials] = useState<Credentials | null>(null);
  const [initialCode, setInitialCode] = useState("");
  const [serviceStatus, setServiceStatus] = useState<ServiceStatus>({ active: null, history: [] });

  const refreshStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      if (response.ok) setServiceStatus(await response.json() as ServiceStatus);
    } catch {
      // The entry form will surface connection errors if the service is unavailable.
    }
  }, []);

  useEffect(() => {
    const statusTimer = window.setTimeout(() => void refreshStatus(), 0);
    const identityTimer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const code = params.get("room")?.toUpperCase() ?? "";
      const intentionallyLeft = params.get("left") === "1";
      setInitialCode(code);
      if (code) {
        const currentKey = sessionKey(code);
        const oldKey = legacySessionKey(code);
        const saved = localStorage.getItem(currentKey) ?? localStorage.getItem(oldKey);
        if (saved) {
          try {
            const parsed = JSON.parse(saved) as Credentials;
            localStorage.setItem(currentKey, saved);
            localStorage.removeItem(oldKey);
            setRememberedCredentials(parsed);
            if (!intentionallyLeft) setCredentials(parsed);
          } catch {
            localStorage.removeItem(currentKey);
            localStorage.removeItem(oldKey);
          }
        }
      }
    }, 0);
    return () => {
      window.clearTimeout(statusTimer);
      window.clearTimeout(identityTimer);
    };
  }, [refreshStatus]);

  const connected = useCallback((nextCredentials: Credentials) => {
    setRememberedCredentials(nextCredentials);
    setCredentials(nextCredentials);
  }, []);

  const leave = useCallback(() => {
    if (!credentials) return;
    setRememberedCredentials(credentials);
    setInitialCode(credentials.code);
    window.history.replaceState({}, "", `/?room=${credentials.code}&left=1`);
    setCredentials(null);
  }, [credentials]);

  const roomEnded = useCallback(() => {
    if (credentials) localStorage.removeItem(sessionKey(credentials.code));
    setCredentials(null);
    setRememberedCredentials(null);
    setInitialCode("");
    window.history.replaceState({}, "", "/");
    window.setTimeout(() => void refreshStatus(), 120);
  }, [credentials, refreshStatus]);

  return credentials
    ? <GameRoom credentials={credentials} onLeave={leave} onRoomEnded={roomEnded} />
    : <Landing key={initialCode || "entry"} initialCode={initialCode} resumeCredentials={rememberedCredentials?.code === initialCode ? rememberedCredentials : null} serviceStatus={serviceStatus} onConnected={connected} />;
}
