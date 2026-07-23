"use client";

import Image from "next/image";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { PHASE_INFO, ROLE_INFO, type PhaseKey, type RoleKey, type TeamKey, type WinnerKey } from "../lib/game-rules";
import { connectivityLog, createRequestId, type ConnectivityLogFields } from "../lib/connectivity-log";

type RuntimeState = { health: number; loverId: string | null; lastTargetId: string | null; charmed: boolean; mutedRound: number | null; witchHealUsed: boolean; witchPoisonUsed: boolean; wickedUsed: boolean; judgeUsed: boolean; knightUses: number; gravediggerUses: number; transformed: boolean };
type Player = { id: string; name: string; seat: number; alive: boolean; role?: RoleKey; team?: TeamKey; state?: RuntimeState };
type RoleOption = { key: RoleKey; name: string; team: TeamKey; icon: string; image: string; max: number; timing: string; description: string };
type GameState = {
  room: { code: string; status: "lobby" | "playing" | "finished"; phase: PhaseKey; round: number; announcement: string; winner: WinnerKey | null; currentStep: string | null; currentStepName: string | null; voteStage: number };
  me: { id: string; name: string; alive: boolean; isModerator: boolean; role: RoleKey | null; team: TeamKey | null; roleInfo: RoleOption | null; state: RuntimeState };
  players: Player[];
  moderator: { deck: RoleKey[]; allRoles: RoleOption[]; actions: Array<{ actorId: string; actor: string; actionType: string; target: string | null; payload: Record<string, unknown> }> } | null;
  privateInfo: { wolfPack?: Array<{ id: string; name: string }>; nightVictims?: Array<{ id: string; name: string; outcome: "death" | "transform"; reason: string }>; unsavableDeaths?: Array<{ id: string; name: string; reason: string }>; seerResult?: { id: string; name: string; isWolf: boolean }; graveResult?: { name: string; roleName: string }; lover?: { id: string; name: string }; charmedIds?: string[]; resolutionNotes?: string[] };
  turn: { eligible: boolean; submitted: boolean; submittedTargetId: string | null; actionPayload: Record<string, unknown>; progress: { submitted: number; required: number }; wolfTargetCount: number };
};

const SESSION_KEY = "ma-soi-session-v2";
const TEAM_NAME: Record<TeamKey, string> = { village: "DÂN LÀNG", werewolves: "MA SÓI", third_party: "THỨ BA", lovers: "TÌNH NHÂN" };

class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }
function readSession(): { code: string; token: string } | null { try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null"); } catch { return null; } }
async function readResponse<T>(response: Response): Promise<T> { const text = await response.text(); let data: (T & { error?: string }) | null = null; try { data = JSON.parse(text); } catch {} if (!response.ok || !data) throw new ApiError(data?.error ?? "Máy chủ trả về dữ liệu không hợp lệ.", response.status); return data; }
async function trackedFetch(input: RequestInfo | URL, init: RequestInit, fields: ConnectivityLogFields, timeoutMs = 12_000) {
  const requestId = fields.requestId ?? createRequestId();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort("timeout"), timeoutMs);
  const startedAt = performance.now();
  connectivityLog("API_REQUEST_STARTED", { ...fields, requestId, source: "client", online: navigator.onLine });
  try {
    const response = await fetch(input, { ...init, signal: controller.signal, headers: { ...init.headers, "x-request-id": requestId } });
    connectivityLog("API_RESPONSE_RECEIVED", { ...fields, requestId, source: "client", status: response.status, elapsedMs: Math.round(performance.now() - startedAt), online: navigator.onLine });
    return response;
  } catch (error) {
    const reason = controller.signal.aborted ? "timeout" : error instanceof Error ? error.message : "network_error";
    connectivityLog("API_REQUEST_FAILED", { ...fields, requestId, source: "client", elapsedMs: Math.round(performance.now() - startedAt), online: navigator.onLine, reason });
    throw new ApiError(controller.signal.aborted ? "Máy chủ phản hồi quá lâu. Hãy kiểm tra mạng rồi thử lại." : "Không thể kết nối máy chủ.", 0);
  } finally {
    clearTimeout(timeout);
  }
}

async function api<T>(body: Record<string, unknown>, token?: string, fields: ConnectivityLogFields = {}) {
  const actionType = typeof body.operation === "string" ? body.operation : null;
  const response = await trackedFetch("/api/game", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    cache: "no-store",
  }, { ...fields, actionType });
  return readResponse<T>(response);
}

export default function Home() {
  const [session, setSession] = useState<{ code: string; token: string } | null>(null);
  const [state, setState] = useState<GameState | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState(""); const [toast, setToast] = useState(""); const sequence = useRef(0); const stateRef = useRef<GameState | null>(null);
  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => {
    connectivityLog("PAGE_LOAD_STARTED", { source: "client", online: navigator.onLine });
    const id = window.setTimeout(() => setSession(readSession()), 0);
    return () => clearTimeout(id);
  }, []);
  const refresh = useCallback(async (quiet = false) => {
    const active = readSession();
    if (!active) return;
    const seq = ++sequence.current;
    const currentState = stateRef.current;
    const phaseId = currentState ? `${currentState.room.round}:${currentState.room.phase}:${currentState.room.currentStep ?? ""}` : null;
    try {
      const response = await trackedFetch(`/api/game?code=${active.code}`, {
        headers: { authorization: `Bearer ${active.token}` },
        cache: "no-store",
      }, { roomId: active.code, phaseId, actorPlayerId: currentState?.me.id, actionType: "refresh" });
      const data = await readResponse<GameState>(response);
      if (seq === sequence.current) {
        setState(data);
        setError("");
        connectivityLog("UI_RENDERED", { roomId: active.code, phaseId: `${data.room.round}:${data.room.phase}:${data.room.currentStep ?? ""}`, actorPlayerId: data.me.id, actionType: "refresh", source: "client" });
      }
    } catch (e) {
      if (seq !== sequence.current) return;
      const message = e instanceof Error ? e.message : "Mất kết nối.";
      if (e instanceof ApiError && e.status === 401) {
        connectivityLog("AUTH_ERROR", { roomId: active.code, phaseId, actorPlayerId: currentState?.me.id, actionType: "refresh", source: "client", reason: message });
        sessionStorage.removeItem(SESSION_KEY);
        setSession(null);
        setState(null);
      }
      if (!quiet) setError(message);
    }
  }, []);
  useEffect(() => {
    if (!session) return;
    const first = window.setTimeout(() => void refresh(), 0);
    const id = window.setInterval(() => void refresh(true), 1500);
    const handleOnline = () => {
      connectivityLog("REALTIME_RECONNECTING", { roomId: session.code, actorPlayerId: stateRef.current?.me.id, actionType: "refresh", source: "client", online: true });
      void refresh();
    };
    const handleOffline = () => connectivityLog("REALTIME_DISCONNECTED", { roomId: session.code, actorPlayerId: stateRef.current?.me.id, actionType: "refresh", source: "client", online: false, reason: "browser_offline" });
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [session, refresh]);
  async function enter(operation: "create" | "join", name: string, code?: string) { setLoading(true); setError(""); try { const result = await api<{ code: string; token: string }>({ operation, name, code }, undefined, { roomId: code ?? null }); sessionStorage.setItem(SESSION_KEY, JSON.stringify(result)); setSession(result); } catch (e) { if (e instanceof ApiError && e.status === 401) connectivityLog("AUTH_ERROR", { roomId: code ?? null, actionType: operation, source: "client", reason: e.message }); setError(e instanceof Error ? e.message : "Không thể vào phòng."); } finally { setLoading(false); } }
  async function command(body: Record<string, unknown>, message = "Đã ghi nhận") { if (!session || loading) return; setLoading(true); setError(""); const phaseId = state ? `${state.room.round}:${state.room.phase}:${state.room.currentStep ?? ""}` : null; try { await api(body, session.token, { roomId: session.code, phaseId, actorPlayerId: state?.me.id }); setToast(message); window.setTimeout(() => setToast(""), 1800); await refresh(); } catch (e) { if (e instanceof ApiError && e.status === 401) connectivityLog("AUTH_ERROR", { roomId: session.code, phaseId, actorPlayerId: state?.me.id, actionType: typeof body.operation === "string" ? body.operation : null, source: "client", reason: e.message }); setError(e instanceof Error ? e.message : "Không thể thực hiện."); } finally { setLoading(false); } }
  function leave() { sequence.current += 1; sessionStorage.removeItem(SESSION_KEY); setSession(null); setState(null); }
  if (!session) return <Landing loading={loading} error={error} onEnter={enter} />;
  if (!state) return <main className="shell center-screen"><div className="moon-loader" /><p>Đang bước vào ngôi làng...</p>{error && <ErrorBanner message={error} />}</main>;
  const phase = PHASE_INFO[state.room.phase];
  return <main className="game-shell">
    <div className="mist mist-one" /><div className="mist mist-two" />
    <header className="game-header"><div className="brand-lockup small"><span className="brand-mark">◐</span><div><strong>MA SÓI</strong><span>ONLINE</span></div></div><div className="room-chip"><span>MÃ PHÒNG</span><strong>{state.room.code}</strong></div><button className="text-button" onClick={leave}>Rời phòng</button></header>
    <section className="phase-banner"><div><p>{state.room.round ? `VÒNG ${state.room.round}` : "CHUẨN BỊ"}</p><h1>{phase.name}</h1></div><p className="phase-hint">{state.room.currentStepName ? `Đang gọi: ${state.room.currentStepName}` : phase.hint}</p></section>
    <div className="game-grid"><section className="main-column"><Announcement text={state.room.announcement} night={state.room.phase === "night_roles"} />
      {state.room.status === "lobby" ? <Lobby key={`${state.players.length}-${state.moderator?.deck.join(",") ?? "player"}`} state={state} loading={loading} command={command} /> : state.room.status === "finished" ? <Finished state={state} loading={loading} command={command} /> : state.me.isModerator ? <ModeratorConsole state={state} loading={loading} command={command} /> : <PlayerAction state={state} loading={loading} command={command} />}
    </section><aside className="side-column">{state.me.isModerator ? <ModeratorCard /> : <RoleCard state={state} />}<PlayerList state={state} /></aside></div>
    {error && <div className="floating-error"><ErrorBanner message={error} /></div>}{toast && <div className="toast">✓ {toast}</div>}
  </main>;
}

function Landing({ loading, error, onEnter }: { loading: boolean; error: string; onEnter: (op: "create" | "join", name: string, code?: string) => void }) {
  const [mode, setMode] = useState<"create" | "join">("create"); const [name, setName] = useState(""); const [code, setCode] = useState("");
  useEffect(() => { const id = window.setTimeout(() => { const room = new URLSearchParams(location.search).get("room")?.replace(/\D/g, "").slice(0, 6); if (room?.length === 6) { setMode("join"); setCode(room); } }, 0); return () => clearTimeout(id); }, []);
  function submit(e: FormEvent) { e.preventDefault(); onEnter(mode, name, code); }
  return <main className="landing-shell"><div className="sky-glow" /><div className="moon"><span /></div><div className="mountains mountain-back" /><div className="mountains mountain-front" /><section className="landing-content"><div className="brand-lockup hero-brand"><span className="brand-mark">◐</span><div><strong>MA SÓI</strong><span>ONLINE</span></div></div><p className="eyebrow">1 QUẢN TRÒ · TỐI ĐA 27 NGƯỜI CHƠI</p><h1>Ai đang ẩn mình<br />trong bóng tối?</h1><p className="lead">Quản Trò gọi từng chức năng, người chơi hành động bí mật trên điện thoại.</p><form className="entry-card" onSubmit={submit}><div className="segmented"><button type="button" className={mode === "create" ? "active" : ""} onClick={() => setMode("create")}>Làm Quản Trò</button><button type="button" className={mode === "join" ? "active" : ""} onClick={() => setMode("join")}>Vào chơi</button></div><label><span>{mode === "create" ? "TÊN QUẢN TRÒ" : "TÊN NGƯỜI CHƠI"}</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} placeholder="Ví dụ: Minh" /></label>{mode === "join" && <label><span>MÃ PHÒNG</span><input className="code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="000000" /></label>}<button className="primary-button" disabled={loading || name.trim().length < 2 || (mode === "join" && code.length !== 6)}>{loading ? "Đang mở cổng..." : mode === "create" ? "Tạo phòng với vai trò Quản Trò" : "Bước vào làng"}</button>{error && <ErrorBanner message={error} />}</form></section></main>;
}

function Announcement({ text, night }: { text: string; night: boolean }) { return <article className={`announcement ${night ? "night" : ""}`}><span>{night ? "☾" : "☀"}</span><div><p>THÔNG BÁO CỦA QUẢN TRÒ</p><strong>{text}</strong></div></article>; }

function Lobby({ state, loading, command }: { state: GameState; loading: boolean; command: (b: Record<string, unknown>, m?: string) => Promise<void> }) {
  const moderator = state.moderator; const [deck, setDeck] = useState<RoleKey[]>(moderator?.deck ?? []);
  if (!state.me.isModerator) return <section className="panel waiting-panel"><div className="waiting-icon">⌛</div><h2>Quản Trò đang chọn bộ bài</h2><p>{state.players.length} người chơi đã vào phòng</p></section>;
  const add = (role: RoleKey) => { const option = moderator!.allRoles.find((r) => r.key === role)!; if (deck.filter((r) => r === role).length < option.max && deck.length < state.players.length) setDeck([...deck, role]); };
  const remove = (role: RoleKey) => { const index = deck.lastIndexOf(role); if (index >= 0) setDeck(deck.filter((_, i) => i !== index)); };
  return <section className="panel deck-builder"><div className="panel-heading"><div><p>QUẢN TRÒ CHỌN BÀI</p><h2>{deck.length}/{state.players.length} lá · {state.players.length} người chơi</h2></div><button className="secondary-button" disabled={!state.players.length || loading} onClick={() => command({ operation: "suggest_deck" }, "Đã tạo bộ bài cân bằng")}>Gợi ý bộ cân bằng</button></div>
    <div className="deck-role-grid">{moderator!.allRoles.map((role) => { const count = deck.filter((r) => r === role.key).length; return <article key={role.key} className={`deck-role ${count ? "selected" : ""}`}><Image src={`/cards/${role.image}`} alt={role.name} width={120} height={180} unoptimized /><div><strong>{role.name}</strong><small>{role.timing} · tối đa {role.max}</small><span><button onClick={() => remove(role.key)} disabled={!count}>−</button><b>{count}</b><button onClick={() => add(role.key)} disabled={count >= role.max || deck.length >= state.players.length}>+</button></span></div></article>; })}</div>
    <div className="action-buttons"><button className="secondary-button" disabled={loading || deck.length !== state.players.length} onClick={() => command({ operation: "configure_deck", deck }, "Đã lưu bộ bài")}>Lưu bộ bài</button><button className="primary-button" disabled={loading || state.players.length < 3 || deck.length !== state.players.length} onClick={async () => { await command({ operation: "configure_deck", deck }, "Đã lưu bộ bài"); await command({ operation: "start" }, "Ván chơi bắt đầu"); }}>Chia vai & bắt đầu</button></div>
  </section>;
}

function ModeratorCard() { return <section className="role-card moderator-role"><p>VAI TRÒ CỦA BẠN</p><div className="moderator-seal">♟</div><h2>Quản Trò</h2><span className="team-label">KHÔNG THAM GIA CHƠI</span><p className="role-description">Bạn biết tất cả vai, hành động và điều khiển đúng trình tự của ván đấu.</p></section>; }
function RoleCard({ state }: { state: GameState }) { const role = state.me.role; const info = state.me.roleInfo; const team = state.me.team ?? info?.team ?? "village"; return <section className={`role-card ${team}`}><p>VAI TRÒ CỦA BẠN</p>{role && info ? <><div className="role-portrait"><Image src={`/cards/${info.image}`} alt={`Lá ${info.name}`} width={600} height={900} unoptimized /></div><h2>{info.name}</h2><span className="team-label">PHE {TEAM_NAME[team]}</span><p className="role-description">{info.description}</p>{state.me.state.transformed && <strong className="status-note">ĐÃ CHUYỂN PHE</strong>}{state.privateInfo.lover && <strong className="status-note">TÌNH NHÂN: {state.privateInfo.lover.name}</strong>}{state.me.state.charmed && <strong className="status-note">BẠN ĐÃ BỊ MÊ HOẶC</strong>}{!state.me.alive && <strong className="dead-stamp">ĐÃ CHẾT</strong>}</> : <div className="hidden-role">?</div>}</section>; }

function PlayerList({ state }: { state: GameState }) { return <section className="players-panel"><div className="panel-heading compact"><h2>Người chơi</h2><span>{state.players.filter((p) => p.alive).length}/{state.players.length} còn sống</span></div><div className="player-list">{state.players.map((p) => <div className={`player-row ${!p.alive ? "dead" : ""}`} key={p.id}><span className="avatar">{p.name[0]?.toUpperCase()}</span><div><strong>{p.name}{p.id === state.me.id ? " (Bạn)" : ""}</strong><small>{!p.alive ? "Đã chết" : `Ghế ${p.seat}`}{p.role ? ` · ${ROLE_INFO[p.role].name}` : ""}{p.team ? ` · Phe ${TEAM_NAME[p.team]}` : ""}{moderatorStateSummary(p, state)}</small></div><i className={p.alive ? "alive-dot" : "death-mark"}>{p.alive ? "" : "×"}</i></div>)}</div></section>; }

function moderatorStateSummary(player: Player, state: GameState) {
  if (!state.me.isModerator || !player.state) return "";
  const notes: string[] = [];
  if (player.state.health > 1) notes.push(`${player.state.health} mạng`);
  if (player.state.transformed) notes.push("đã chuyển phe");
  if (player.state.charmed) notes.push("đã mê hoặc");
  if (player.state.mutedRound === state.room.round) notes.push("đang bị câm");
  if (player.state.loverId) notes.push(`tình nhân ${state.players.find((p) => p.id === player.state!.loverId)?.name ?? "?"}`);
  if (player.role === "witch") notes.push(`cứu ${player.state.witchHealUsed ? "hết" : "còn"}, độc ${player.state.witchPoisonUsed ? "hết" : "còn"}`);
  if (player.role === "wicked_wolf") notes.push(player.state.wickedUsed ? "đã cường hóa" : "còn cường hóa");
  if (player.role === "judge") notes.push(player.state.judgeUsed ? "đã xử" : "còn quyền xử");
  if (player.role === "knight") notes.push(`đã đấu ${player.state.knightUses}/2`);
  if (player.role === "gravedigger") notes.push(`đã xem ${player.state.gravediggerUses}/2 mộ`);
  return notes.length ? ` · ${notes.join(" · ")}` : "";
}

function ModeratorConsole({ state, loading, command }: { state: GameState; loading: boolean; command: (b: Record<string, unknown>, m?: string) => Promise<void> }) {
  const [mutedTarget, setMutedTarget] = useState("");
  const mutedPlayers = state.players.filter((p) => p.alive && p.state?.mutedRound === state.room.round);
  const incomplete = state.turn.progress.required > state.turn.progress.submitted;
  const canForce = incomplete && ["night_roles", "day_vote"].includes(state.room.phase);
  return <section className="panel moderator-console"><div className="action-title"><span>♟</span><div><p>BẢNG ĐIỀU KHIỂN QUẢN TRÒ</p><h2>{state.room.currentStepName ?? PHASE_INFO[state.room.phase].name}</h2></div></div><p className="action-copy">Bạn nhìn thấy toàn bộ lựa chọn. Chỉ chuyển bước sau khi đã kiểm tra hành động hiện tại.</p>
    {state.privateInfo.nightVictims?.length ? <div className="secret-callout"><strong>DANH SÁCH PHÙ THỦY ĐANG NHÌN THẤY</strong>{state.privateInfo.nightVictims.map((victim) => <span key={victim.id}>{victim.name} — {victim.reason}</span>)}</div> : null}
    {state.privateInfo.unsavableDeaths?.length ? <div className="secret-callout danger-secret"><strong>CHỈ QUẢN TRÒ BIẾT</strong>{state.privateInfo.unsavableDeaths.map((victim) => <span key={victim.id}>{victim.name} — {victim.reason}</span>)}</div> : null}
    {state.privateInfo.resolutionNotes?.length ? <div className="secret-callout"><strong>NHẬT KÝ GIẢI QUYẾT RIÊNG CỦA QUẢN TRÒ</strong>{state.privateInfo.resolutionNotes.map((note) => <span key={note}>{note}</span>)}</div> : null}
    <div className="moderator-action-list">{state.moderator?.actions.length ? state.moderator.actions.map((a, i) => <div key={i}><strong>{a.actor}</strong><span>{a.target ? `→ ${a.target}` : "đã xác nhận"}</span><small>{formatPayload(a.payload, state.players)}</small><button className="reopen-button" disabled={loading} title="Cho người này chọn lại" onClick={() => command({ operation: "moderator_reopen_action", actorId: a.actorId }, `Đã mở lại lựa chọn của ${a.actor}`)}>↶</button></div>) : <p className="waiting-note">Chưa có hành động được gửi ở bước này.</p>}</div>
    {state.turn.progress.required > 0 && <div className="turn-progress"><span style={{ width: `${Math.min(100, state.turn.progress.submitted / state.turn.progress.required * 100)}%` }} /><b>{state.turn.progress.submitted}/{state.turn.progress.required} đã hành động</b></div>}
    {state.room.phase === "day_discussion" && mutedPlayers.length > 0 && <div className="mute-penalty"><label className="field-label">XỬ PHẠT NGƯỜI BỊ CÂM ĐÃ NÓI<select value={mutedTarget} onChange={(e) => setMutedTarget(e.target.value)}><option value="">Chọn người vi phạm</option>{mutedPlayers.map((p) => <option value={p.id} key={p.id}>{p.name}</option>)}</select></label><button className="danger-button" disabled={loading || !mutedTarget} onClick={() => command({ operation: "moderator_eliminate_muted", targetId: mutedTarget }, "Đã xử phạt người vi phạm")}>Xác nhận người này đã nói</button></div>}
    {canForce && <button className="secondary-button force-button" disabled={loading} onClick={() => command({ operation: "advance", force: true }, "Quản Trò đã bỏ qua người chưa hành động")}>Bỏ qua {state.turn.progress.required - state.turn.progress.submitted} người chưa hành động</button>}
    <button className="host-button" disabled={loading || incomplete} onClick={() => command({ operation: "advance" }, "Đã chuyển sang bước kế tiếp")}>Chuyển bước theo trình tự <span>→</span></button>
  </section>;
}

function formatPayload(payload: Record<string, unknown>, players: Player[]) { const name = (id: unknown) => players.find((p) => p.id === id)?.name; const parts: string[] = []; const ids = Array.isArray(payload.targetIds) ? payload.targetIds : []; const labels = ids.map(name).filter(Boolean); if (labels.length) parts.push(labels.join(" · ")); if (payload.saveTargetId) parts.push(`cứu ${name(payload.saveTargetId) ?? "?"}`); if (payload.poisonTargetId) parts.push(`độc ${name(payload.poisonTargetId) ?? "?"}`); if (payload.empower) parts.push("cường hóa mục tiêu đầu"); if (payload.use === true) parts.push("dùng kỹ năng"); if (payload.use === false) parts.push("bỏ lượt"); return parts.join(" · "); }

function PlayerAction({ state, loading, command }: { state: GameState; loading: boolean; command: (b: Record<string, unknown>, m?: string) => Promise<void> }) {
  const [selected, setSelected] = useState<string[]>([]); const [empower, setEmpower] = useState(false); const [saveTarget, setSaveTarget] = useState(""); const [poisonTarget, setPoisonTarget] = useState("");
  if (!state.me.alive && !(state.room.phase === "day_after_vote" && state.room.currentStep === "butcher" && state.me.role === "butcher")) return <Waiting icon="🕯️" title="Bạn đã rời cuộc chơi" text="Bạn có thể theo dõi nhưng không còn quyền hành động." />;
  if (state.turn.submitted) return <section className="panel waiting-panel"><div className="waiting-icon">✓</div><h2>Lựa chọn đã được khóa</h2><p>Mỗi chức năng chỉ gửi một lần trong bước hiện tại. Hãy chờ Quản Trò.</p>{state.privateInfo.seerResult && <div className={`seer-result ${state.privateInfo.seerResult.isWolf ? "werewolves" : "village"}`}><strong>{state.privateInfo.seerResult.name}</strong> {state.privateInfo.seerResult.isWolf ? "LÀ SÓI" : "KHÔNG PHẢI SÓI"}</div>}{state.privateInfo.graveResult && <div className="seer-result village"><strong>{state.privateInfo.graveResult.name}</strong> là {state.privateInfo.graveResult.roleName}</div>}</section>;
  if (state.room.phase === "day_vote") return <SelectAction title={`Bỏ phiếu treo cổ lần ${state.room.voteStage}`} text="Phiếu được khóa ngay sau khi gửi." players={state.players.filter((p) => p.alive)} selected={selected} setSelected={setSelected} limit={1} loading={loading} submit={() => command({ operation: "vote", targetId: selected[0] }, "Đã khóa lá phiếu")} />;
  if (state.room.phase === "day_knight" && state.me.role === "knight") return <SelectAction title="Kỵ Sỹ thách đấu" text="Chọn đúng người thuộc phe Ma Sói thì họ chết; chọn sai bạn chết." players={targets(state, false)} selected={selected} setSelected={setSelected} limit={1} loading={loading} optional submit={() => command({ operation: "action", actionType: "knight", targetId: selected[0] }, "Đã khóa mục tiêu Kỵ Sỹ")} />;
  if (state.room.phase === "day_after_vote" && state.room.currentStep === "butcher" && state.me.role === "butcher") return <SelectAction title="Chọn người chết cùng Đồ Tể" text="Đây là lựa chọn cuối cùng của bạn." players={targets(state, false)} selected={selected} setSelected={setSelected} limit={1} loading={loading} submit={() => command({ operation: "action", actionType: "butcher", targetId: selected[0] })} />;
  if (state.room.phase === "day_after_vote" && state.room.currentStep === "gravedigger" && state.me.role === "gravedigger") return <ConfirmAction title="Xem vai người vừa bị treo cổ" text={`Bạn đã dùng ${state.me.state.gravediggerUses}/2 lần.`} loading={loading} onConfirm={() => command({ operation: "action", actionType: "gravedigger" }, "Đã mở bí mật ngôi mộ")} />;
  if (state.room.phase === "day_discussion" && state.me.state.mutedRound === state.room.round) return <Waiting icon="🤫" title="Bạn đang bị Pháp Sư Câm khóa" text="Bạn không được nói trong buổi sáng này. Nếu nói, Quản Trò sẽ xác nhận và bạn chết ngay." />;
  if (state.room.phase !== "night_roles") return <Waiting icon="☀" title="Cả làng cùng thảo luận" text="Hãy tuân thủ hiệu ứng câm nếu Quản Trò thông báo." />;
  if (!state.turn.eligible) return <Waiting icon="☾" title={`Quản Trò đang gọi ${state.room.currentStepName ?? "vai khác"}`} text="Vai của bạn chưa đến lượt. Hãy giữ bí mật và chờ." />;
  const step = state.room.currentStep;
  if (step === "traitor") return <ConfirmAction title="Nhận diện đàn Sói" text={`Đàn Sói: ${state.privateInfo.wolfPack?.map((p) => p.name).join(" · ") || "không có"}`} loading={loading} onConfirm={() => command({ operation: "action", actionType: "traitor" }, "Đã ghi nhớ đàn Sói")} />;
  if (step === "judge") return <ConfirmAction title="Thẩm Phán" text={state.me.state.judgeUsed ? "Kỹ năng đã dùng trong ván này." : "Dùng kỹ năng để sáng mai làng phải treo cổ 2 người."} loading={loading} disabled={state.me.state.judgeUsed} optional onConfirm={() => command({ operation: "action", actionType: "judge", use: true })} onSkip={() => command({ operation: "action", actionType: "judge", use: false }, "Đã bỏ lượt")} />;
  if (step === "witch") return <section className="panel action-panel"><div className="action-title"><span>🧪</span><div><p>CHỨC NĂNG CUỐI ĐÊM</p><h2>Phù Thủy xem người đang chờ chết</h2></div></div><p className="action-copy">Danh sách đã tính xong khiên, chết thay, kéo theo, Sói, Ma Cà Rồng và Bán Sói. Mục tiêu Sói Độc Ác không xuất hiện.</p><label className="field-label">Bình cứu · {state.me.state.witchHealUsed ? "ĐÃ DÙNG" : "còn 1"}<select disabled={state.me.state.witchHealUsed} value={saveTarget} onChange={(e) => setSaveTarget(e.target.value)}><option value="">Không dùng</option>{state.privateInfo.nightVictims?.map((victim) => <option key={victim.id} value={victim.id}>{victim.name} — {victim.outcome === "transform" ? "sẽ hóa Sói" : "sẽ chết"}</option>)}</select></label><label className="field-label">Bình độc · {state.me.state.witchPoisonUsed ? "ĐÃ DÙNG" : "còn 1"}<select disabled={state.me.state.witchPoisonUsed} value={poisonTarget} onChange={(e) => setPoisonTarget(e.target.value)}><option value="">Không dùng</option>{state.players.filter((p) => p.alive).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><div className="action-buttons"><button className="secondary-button" disabled={loading} onClick={() => command({ operation: "action", actionType: "witch", skip: true })}>Không dùng</button><button className="primary-button" disabled={loading || (!saveTarget && !poisonTarget)} onClick={() => command({ operation: "action", actionType: "witch", saveTargetId: saveTarget || null, poisonTargetId: poisonTarget || null }, "Thuốc đã được khóa")}>Xác nhận thuốc</button></div></section>;
  if (step === "wolves") { const packIds = new Set(state.privateInfo.wolfPack?.map((p) => p.id) ?? []); return <section className="panel action-panel"><SelectAction title={`Đàn Sói chọn ${state.turn.wolfTargetCount} mục tiêu`} text="Mỗi Sói gửi độc lập; Sói Đầu Đàn phân xử khi hòa." players={state.players.filter((p) => p.alive && !packIds.has(p.id))} selected={selected} setSelected={setSelected} limit={state.turn.wolfTargetCount} loading={loading} embedded submit={() => command({ operation: "action", actionType: "wolves", targetIds: selected, empower }, "Đã khóa lựa chọn của Sói")} />{state.me.role === "wicked_wolf" && !state.me.state.wickedUsed && <label className="power-toggle"><input type="checkbox" checked={empower} onChange={(e) => setEmpower(e.target.checked)} /> Cường hóa mục tiêu đầu tiên — chỉ 1 lần trong ván</label>}</section>; }
  const two = step === "cupid"; const charmedIds = new Set(state.privateInfo.charmedIds ?? []); const options = targets(state, !["shadow", "wild_child", "mute_wizard", "cultist", "hunter", "seer", "vampire", "piper"].includes(step ?? "")).filter((p) => step !== "piper" || !charmedIds.has(p.id));
  const labels: Record<string, string> = { cupid: "Ghép cặp Tình Nhân", shadow: "Chọn hình mẫu cho Ảnh Tử", wild_child: "Chọn hình mẫu cho Con Hoang", guard: "Giương khiên Bảo Vệ", mute_wizard: "Chọn người bị câm", cultist: "Chọn người chết thay", hunter: "Chọn mục tiêu kéo theo", seer: "Soi đúng một người", vampire: "Ma Cà Rồng chọn nạn nhân", piper: "Mê hoặc một người" };
  const cannotRepeat = ["guard", "mute_wizard", "cultist"].includes(step ?? "");
  return <SelectAction title={labels[step ?? ""] ?? "Chọn mục tiêu"} text="Sau khi gửi, lựa chọn được khóa và không thể soi/chọn thêm người trong lượt này." players={options.filter((p) => !(cannotRepeat && p.id === state.me.state.lastTargetId))} selected={selected} setSelected={setSelected} limit={two ? 2 : 1} loading={loading} submit={() => command({ operation: "action", actionType: step, ...(two ? { targetIds: selected } : { targetId: selected[0] }) }, "Chức năng đã được khóa")} />;
}

function targets(state: GameState, allowSelf: boolean) { return state.players.filter((p) => p.alive && (allowSelf || p.id !== state.me.id)); }
function SelectAction({ title, text, players, selected, setSelected, limit, loading, submit, optional, embedded }: { title: string; text: string; players: Player[]; selected: string[]; setSelected: (v: string[]) => void; limit: number; loading: boolean; submit: () => void; optional?: boolean; embedded?: boolean }) { const content = <><div className="action-title"><span>⌾</span><div><p>HÀNH ĐỘNG CỦA BẠN</p><h2>{title}</h2></div></div><p className="action-copy">{text} · Chọn {limit} người.</p><div className="target-grid">{players.map((p) => { const active = selected.includes(p.id); return <button key={p.id} className={active ? "selected" : ""} onClick={() => setSelected(active ? selected.filter((id) => id !== p.id) : selected.length < limit ? [...selected, p.id] : limit === 1 ? [p.id] : selected)}><span>{p.name[0]?.toUpperCase()}</span><strong>{p.name}</strong><small>Ghế {p.seat}</small><i>{active ? "✓" : ""}</i></button>; })}</div><div className="action-buttons">{optional && <span className="waiting-note">Có thể bỏ lượt bằng cách chờ Quản Trò chuyển bước.</span>}<button className="primary-button" disabled={loading || selected.length !== limit} onClick={submit}>Khóa lựa chọn</button></div></>; return embedded ? content : <section className="panel action-panel">{content}</section>; }
function ConfirmAction({ title, text, loading, onConfirm, onSkip, disabled, optional }: { title: string; text: string; loading: boolean; onConfirm: () => void; onSkip?: () => void; disabled?: boolean; optional?: boolean }) { return <section className="panel action-panel"><div className="action-title"><span>✦</span><div><p>CHỨC NĂNG CỦA BẠN</p><h2>{title}</h2></div></div><p className="action-copy">{text}</p><div className="action-buttons">{(onSkip || optional) && <button className="secondary-button" disabled={loading} onClick={onSkip}>Bỏ lượt</button>}<button className="primary-button" disabled={loading || disabled} onClick={onConfirm}>Xác nhận</button></div></section>; }
function Waiting({ icon, title, text }: { icon: string; title: string; text: string }) { return <section className="panel waiting-panel"><div className="waiting-icon">{icon}</div><h2>{title}</h2><p>{text}</p><div className="breathing-dots"><i /><i /><i /></div></section>; }
function Finished({ state, loading, command }: { state: GameState; loading: boolean; command: (b: Record<string, unknown>, m?: string) => Promise<void> }) { const names: Record<string, string> = { village: "Phe Dân Làng", werewolves: "Phe Ma Sói", lovers: "Phe Tình Nhân", vampire: "Ma Cà Rồng", piper: "Kẻ Thổi Sáo", fool: "Kẻ Ngốc", third_party: "Phe Thứ Ba" }; return <section className="panel finished-panel"><span className="winner-icon">♛</span><p>VÁN CHƠI KẾT THÚC</p><h2>{names[state.room.winner ?? ""] ?? "Đã phân định"} chiến thắng</h2>{state.me.isModerator && <button className="primary-button" disabled={loading} onClick={() => command({ operation: "restart" }, "Đã trở về phòng chờ")}>Chuẩn bị ván mới</button>}</section>; }
function ErrorBanner({ message }: { message: string }) { return <div className="error-banner" role="alert"><span>!</span><p>{message}</p></div>; }
