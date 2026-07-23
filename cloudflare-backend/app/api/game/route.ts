import { and, asc, eq } from "drizzle-orm";
import { getD1, getDb } from "../../../db";
import { actions, players, rooms, votes } from "../../../db/schema";
import {
  ALL_ROLES, canWitchSaveSource, checkWinner, isSeenAsWolf, NIGHT_ORDER, recommendedDeck,
  isActualWolf, resolveMajority, resolveWolfTargets, ROLE_INFO, shuffle, validateDeck,
  type AttackSource, type PhaseKey, type RoleKey, type TeamKey, type WinnerKey,
} from "../../../lib/game-rules";
import { connectivityLog, createRequestId } from "../../../lib/connectivity-log";

type D1Like = D1Database;
type PlayerRow = typeof players.$inferSelect;
type RoomRow = typeof rooms.$inferSelect;

type PlayerState = {
  health: number;
  loverId: string | null;
  modelId: string | null;
  hunterTargetId: string | null;
  lastTargetId: string | null;
  charmed: boolean;
  mutedRound: number | null;
  transformed: boolean;
  witchHealUsed: boolean;
  witchPoisonUsed: boolean;
  wickedUsed: boolean;
  judgeUsed: boolean;
  knightUses: number;
  knightMustUseRound: number | null;
  gravediggerUses: number;
};

type NightVictim = { id: string; outcome: "death" | "transform"; reason: string };

type GameMeta = {
  deck: RoleKey[];
  nightStep: string | null;
  pendingWolfTargets: string[];
  pendingNightVictims: NightVictim[];
  pendingUnsavableDeaths: string[];
  empoweredTargetId: string | null;
  wolfBlockedRound: number | null;
  vampireBlockedRound: number | null;
  wolfDoubleRound: number | null;
  doubleLynchRound: number | null;
  voteStage: number;
  lastLynchedId: string | null;
  afterVoteStep: "butcher" | "gravedigger" | null;
  afterVoteButcherId: string | null;
  announcementLog: string[];
};

const emptyPlayerState = (): PlayerState => ({
  health: 1, loverId: null, modelId: null, hunterTargetId: null, lastTargetId: null,
  charmed: false, mutedRound: null, transformed: false, witchHealUsed: false,
  witchPoisonUsed: false, wickedUsed: false, judgeUsed: false, knightUses: 0,
  knightMustUseRound: null, gravediggerUses: 0,
});

const emptyMeta = (): GameMeta => ({
  deck: [], nightStep: null, pendingWolfTargets: [], pendingNightVictims: [], pendingUnsavableDeaths: [], empoweredTargetId: null,
  wolfBlockedRound: null, vampireBlockedRound: null, wolfDoubleRound: null,
  doubleLynchRound: null, voteStage: 1, lastLynchedId: null, afterVoteStep: null,
  afterVoteButcherId: null, announcementLog: [],
});

const schemaStatements = [
  `CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY NOT NULL, code TEXT NOT NULL UNIQUE, host_player_id TEXT,
    status TEXT NOT NULL DEFAULT 'lobby', phase TEXT NOT NULL DEFAULT 'lobby',
    round INTEGER NOT NULL DEFAULT 0, phase_version INTEGER NOT NULL DEFAULT 0,
    pending_wolf_target_id TEXT, announcement TEXT NOT NULL DEFAULT 'Phòng đã được tạo.',
    winner TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY NOT NULL, room_id TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL, seat INTEGER NOT NULL, role TEXT, team TEXT,
    alive INTEGER NOT NULL DEFAULT 1, guard_last_target_id TEXT,
    witch_heal_available INTEGER NOT NULL DEFAULT 1,
    witch_poison_available INTEGER NOT NULL DEFAULT 1,
    joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(room_id, seat)
  )`,
  `CREATE INDEX IF NOT EXISTS players_room_idx ON players(room_id)`,
  `CREATE TABLE IF NOT EXISTS actions (
    id TEXT PRIMARY KEY NOT NULL, room_id TEXT NOT NULL, round INTEGER NOT NULL,
    phase TEXT NOT NULL, actor_id TEXT NOT NULL, action_type TEXT NOT NULL,
    target_id TEXT, payload TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(room_id, round, phase, actor_id, action_type)
  )`,
  `CREATE INDEX IF NOT EXISTS actions_turn_idx ON actions(room_id, round, phase)`,
  `CREATE TABLE IF NOT EXISTS votes (
    id TEXT PRIMARY KEY NOT NULL, room_id TEXT NOT NULL, round INTEGER NOT NULL,
    voter_id TEXT NOT NULL, target_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(room_id, round, voter_id)
  )`,
  `CREATE INDEX IF NOT EXISTS votes_turn_idx ON votes(room_id, round)`,
  `CREATE TABLE IF NOT EXISTS room_game_state (
    room_id TEXT PRIMARY KEY NOT NULL, deck_json TEXT NOT NULL DEFAULT '[]',
    game_json TEXT NOT NULL DEFAULT '{}'
  )`,
  `CREATE TABLE IF NOT EXISTS player_game_state (
    player_id TEXT PRIMARY KEY NOT NULL, is_moderator INTEGER NOT NULL DEFAULT 0,
    state_json TEXT NOT NULL DEFAULT '{}'
  )`,
];

let schemaReady = false;
async function ensureSchema() {
  if (schemaReady) return;
  const d1 = getD1() as D1Like;
  await d1.batch(schemaStatements.map((sql) => d1.prepare(sql)));
  schemaReady = true;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return fallback;
  try { return { ...fallback, ...JSON.parse(raw) } as T; } catch { return fallback; }
}

function cleanName(value: unknown) { return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 24) : ""; }
function cleanCode(value: unknown) { return typeof value === "string" ? value.replace(/\D/g, "").slice(0, 6) : ""; }
function tokenFrom(request: Request) { return request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? ""; }
function apiError(message: string, status = 400) { return Response.json({ error: message }, { status, headers: { "cache-control": "no-store, private" } }); }

function requestIdFrom(request: Request) {
  const value = request.headers.get("x-request-id")?.trim();
  return value?.slice(0, 128) || createRequestId();
}

function finalizeResponse(request: Request, response: Response, requestId: string, startedAt: number, actionType: string | null, roomId: string | null) {
  const headers = new Headers(response.headers);
  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;
  if (origin === requestOrigin) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-credentials", "true");
    headers.append("vary", "origin");
  }
  headers.set("access-control-expose-headers", "x-request-id, server-timing");
  headers.set("x-request-id", requestId);
  headers.set("server-timing", `app;dur=${Math.max(0, Date.now() - startedAt)}`);
  connectivityLog("API_RESPONSE_RECEIVED", { roomId, actionType, requestId, source: "backend", status: response.status, elapsedMs: Math.max(0, Date.now() - startedAt) });
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function currentPlayer(request: Request) {
  const token = tokenFrom(request);
  if (!token) return null;
  return (await getDb().select().from(players).where(eq(players.token, token)).limit(1))[0] ?? null;
}
async function roomByCode(code: string) { return (await getDb().select().from(rooms).where(eq(rooms.code, code)).limit(1))[0] ?? null; }
async function roomPlayers(roomId: string) { return getDb().select().from(players).where(eq(players.roomId, roomId)).orderBy(asc(players.seat)); }

async function runtimeRows(roomId: string) {
  const d1 = getD1() as D1Like;
  const result = await d1.prepare(`SELECT p.id, pgs.is_moderator, pgs.state_json
    FROM players p JOIN player_game_state pgs ON pgs.player_id = p.id WHERE p.room_id = ?`).bind(roomId).all();
  const map = new Map<string, { isModerator: boolean; state: PlayerState }>();
  for (const row of result.results as Array<Record<string, unknown>>) map.set(String(row.id), {
    isModerator: Boolean(row.is_moderator), state: parseJson(row.state_json, emptyPlayerState()),
  });
  return map;
}

async function getMeta(roomId: string): Promise<GameMeta> {
  const d1 = getD1() as D1Like;
  const row = await d1.prepare(`SELECT deck_json, game_json FROM room_game_state WHERE room_id = ?`).bind(roomId).first<Record<string, unknown>>();
  const meta = parseJson(row?.game_json, emptyMeta());
  meta.deck = Array.isArray(parseJson<{ value?: RoleKey[] }>(`{"value":${row?.deck_json ?? "[]"}}`, {}).value)
    ? parseJson<{ value: RoleKey[] }>(`{"value":${row?.deck_json ?? "[]"}}`, { value: [] }).value : [];
  return meta;
}

async function saveMeta(roomId: string, meta: GameMeta) {
  await (getD1() as D1Like).prepare(`UPDATE room_game_state SET deck_json = ?, game_json = ? WHERE room_id = ?`)
    .bind(JSON.stringify(meta.deck), JSON.stringify(meta), roomId).run();
}

async function savePlayerState(playerId: string, state: PlayerState) {
  await (getD1() as D1Like).prepare(`UPDATE player_game_state SET state_json = ? WHERE player_id = ?`).bind(JSON.stringify(state), playerId).run();
}

async function createRoom(name: string) {
  const d1 = getD1() as D1Like;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const roomId = crypto.randomUUID(); const playerId = crypto.randomUUID();
    const token = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");
    const meta = emptyMeta();
    try {
      await d1.batch([
        d1.prepare(`INSERT INTO rooms (id, code, host_player_id, announcement) VALUES (?, ?, ?, ?)`)
          .bind(roomId, code, playerId, `${name} đang làm Quản Trò.`),
        d1.prepare(`INSERT INTO players (id, room_id, token, name, seat) VALUES (?, ?, ?, ?, 0)`)
          .bind(playerId, roomId, token, name),
        d1.prepare(`INSERT INTO player_game_state (player_id, is_moderator, state_json) VALUES (?, 1, ?)`)
          .bind(playerId, JSON.stringify(emptyPlayerState())),
        d1.prepare(`INSERT INTO room_game_state (room_id, deck_json, game_json) VALUES (?, '[]', ?)`)
          .bind(roomId, JSON.stringify(meta)),
      ]);
      return { code, token };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/unique|constraint/i.test(message)) continue;
      throw error;
    }
  }
  throw new Error("Không thể tạo mã phòng. Vui lòng thử lại.");
}

async function joinRoom(name: string, code: string) {
  const room = await roomByCode(code);
  if (!room) throw new Error("Không tìm thấy phòng này.");
  if (room.status !== "lobby") throw new Error("Ván chơi đã bắt đầu.");
  const list = await roomPlayers(room.id); const runtimes = await runtimeRows(room.id);
  const actual = list.filter((p) => !runtimes.get(p.id)?.isModerator);
  if (actual.length >= 27) throw new Error("Phòng đã đủ 27 người chơi.");
  if (list.some((p) => p.name.toLocaleLowerCase("vi") === name.toLocaleLowerCase("vi"))) throw new Error("Tên này đã có trong phòng.");
  const d1 = getD1() as D1Like; const id = crypto.randomUUID();
  const token = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");
  await d1.batch([
    d1.prepare(`INSERT INTO players (id, room_id, token, name, seat)
      SELECT ?, ?, ?, ?, COALESCE(MAX(seat), 0) + 1 FROM players WHERE room_id = ?
      HAVING COUNT(*) < 28 AND EXISTS (SELECT 1 FROM rooms WHERE id = ? AND status = 'lobby')`)
      .bind(id, room.id, token, name, room.id, room.id),
    d1.prepare(`INSERT INTO player_game_state (player_id, is_moderator, state_json) VALUES (?, 0, ?)`)
      .bind(id, JSON.stringify(emptyPlayerState())),
  ]);
  return { code, token };
}

async function configureDeck(request: Request, rawDeck: unknown) {
  const host = await currentPlayer(request); if (!host) throw new Error("Phiên đã hết hạn.");
  const room = (await getDb().select().from(rooms).where(eq(rooms.id, host.roomId)).limit(1))[0];
  const runtimes = await runtimeRows(host.roomId);
  if (!room || !runtimes.get(host.id)?.isModerator || room.status !== "lobby") throw new Error("Chỉ Quản Trò được chọn bài trong phòng chờ.");
  const count = (await roomPlayers(room.id)).filter((p) => !runtimes.get(p.id)?.isModerator).length;
  const deck = Array.isArray(rawDeck) ? rawDeck.filter((r): r is RoleKey => typeof r === "string" && ALL_ROLES.includes(r as RoleKey)) : [];
  const error = validateDeck(deck, count); if (error) throw new Error(error);
  const meta = await getMeta(room.id); meta.deck = deck; await saveMeta(room.id, meta);
}

function activeNightSteps(list: PlayerRow[], round: number, runtimes?: Map<string, { isModerator: boolean; state: PlayerState }>) {
  return NIGHT_ORDER.filter((step) => (!step.firstNightOnly || round === 1) && list.some((p) => {
    if (!p.alive) return false;
    if (step.key === "wolves") return p.team === "werewolves" && p.role !== "traitor";
    if (!step.roles.includes(p.role as RoleKey)) return false;
    if (step.key === "witch") { const state = runtimes?.get(p.id)?.state; return !state || !state.witchHealUsed || !state.witchPoisonUsed; }
    return true;
  }));
}

async function startGame(request: Request) {
  const host = await currentPlayer(request); if (!host) throw new Error("Phiên đã hết hạn.");
  const room = (await getDb().select().from(rooms).where(eq(rooms.id, host.roomId)).limit(1))[0];
  const runtimes = await runtimeRows(host.roomId);
  if (!room || !runtimes.get(host.id)?.isModerator || room.status !== "lobby") throw new Error("Chỉ Quản Trò được bắt đầu.");
  const actual = (await roomPlayers(room.id)).filter((p) => !runtimes.get(p.id)?.isModerator);
  let meta = await getMeta(room.id);
  if (!meta.deck.length) meta.deck = recommendedDeck(actual.length);
  const error = validateDeck(meta.deck, actual.length); if (error) throw new Error(error);
  const deck = shuffle(meta.deck);
  const d1 = getD1() as D1Like; const statements: D1PreparedStatement[] = [];
  actual.forEach((p, i) => {
    const role = deck[i]; const state = emptyPlayerState(); if (role === "elder") state.health = 2;
    statements.push(d1.prepare(`UPDATE players SET role = ?, team = ?, alive = 1 WHERE id = ?`).bind(role, ROLE_INFO[role].team, p.id));
    statements.push(d1.prepare(`UPDATE player_game_state SET state_json = ? WHERE player_id = ?`).bind(JSON.stringify(state), p.id));
  });
  const assigned = actual.map((p, i) => ({ ...p, role: deck[i], team: ROLE_INFO[deck[i]].team, alive: true }));
  const steps = activeNightSteps(assigned as PlayerRow[], 1);
  meta = { ...emptyMeta(), deck: meta.deck, nightStep: steps[0]?.key ?? null };
  statements.push(d1.prepare(`UPDATE room_game_state SET deck_json = ?, game_json = ? WHERE room_id = ?`).bind(JSON.stringify(meta.deck), JSON.stringify(meta), room.id));
  statements.push(d1.prepare(`UPDATE rooms SET status='playing', phase='night_roles', round=1, phase_version=phase_version+1,
    announcement=?, winner=NULL, updated_at=? WHERE id=?`).bind(`Đêm 1 bắt đầu. Quản Trò gọi ${steps[0]?.name ?? "cả làng"}.`, new Date().toISOString(), room.id));
  await d1.batch(statements);
}

function safePayload(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") { try { return JSON.parse(raw) as Record<string, unknown>; } catch { return {}; } }
  return raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
}

async function insertLockedAction(room: RoomRow, actorId: string, type: string, targetId: string | null, payload: Record<string, unknown>) {
  const existing = (await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.phase, room.phase), eq(actions.actorId, actorId), eq(actions.actionType, type))).limit(1))[0];
  if (existing) throw new Error("Bạn đã gửi chức năng trong lượt này. Không thể đổi hoặc dùng thêm lần nữa.");
  await getDb().insert(actions).values({ id: crypto.randomUUID(), roomId: room.id, round: room.round, phase: room.phase, actorId, actionType: type, targetId, payload: JSON.stringify(payload) });
}

function targetById(list: PlayerRow[], id: unknown, allowSelf = true, actorId?: string) {
  if (typeof id !== "string") return null;
  return list.find((p) => p.id === id && p.alive && (allowSelf || p.id !== actorId)) ?? null;
}

async function submitAction(request: Request, body: Record<string, unknown>) {
  const actor = await currentPlayer(request); if (!actor) throw new Error("Phiên đã hết hạn.");
  const room = (await getDb().select().from(rooms).where(eq(rooms.id, actor.roomId)).limit(1))[0];
  if (!room || room.status !== "playing") throw new Error("Ván chưa diễn ra.");
  const runtimes = await runtimeRows(room.id); const runtime = runtimes.get(actor.id);
  const meta = await getMeta(room.id); const list = await roomPlayers(room.id);

  if (room.phase === "day_knight" && actor.role === "knight" && actor.alive) {
    const target = targetById(list, body.targetId, false, actor.id); if (!target) throw new Error("Mục tiêu không hợp lệ.");
    if ((runtime?.state.knightUses ?? 0) >= 2) throw new Error("Kỵ Sỹ đã dùng đủ 2 lần.");
    await insertLockedAction(room, actor.id, "knight", target.id, {}); return;
  }
  if (room.phase === "day_after_vote" && meta.afterVoteStep === "butcher" && actor.id === meta.afterVoteButcherId) {
    const target = targetById(list, body.targetId, false, actor.id); if (!target) throw new Error("Mục tiêu không hợp lệ.");
    await insertLockedAction(room, actor.id, "butcher", target.id, {}); return;
  }
  if (room.phase === "day_after_vote" && meta.afterVoteStep === "gravedigger" && actor.role === "gravedigger" && actor.alive) {
    if ((runtime?.state.gravediggerUses ?? 0) >= 2) throw new Error("Kẻ Gác Mộ đã dùng đủ 2 lần.");
    await insertLockedAction(room, actor.id, "gravedigger", meta.lastLynchedId, {}); return;
  }
  if (room.phase !== "night_roles" || !meta.nightStep) throw new Error("Không phải lượt dùng chức năng của bạn.");
  if (!actor.alive) throw new Error("Người đã chết không thể hành động.");
  const step = NIGHT_ORDER.find((s) => s.key === meta.nightStep);
  const eligibleForStep = step?.key === "wolves" ? actor.team === "werewolves" && actor.role !== "traitor" : step?.roles.includes(actor.role as RoleKey);
  if (!step || !eligibleForStep) throw new Error(`Quản Trò đang gọi ${step?.name ?? "vai khác"}.`);

  const state = runtime?.state ?? emptyPlayerState();
  const oneTarget = (allowSelf = true) => {
    const target = targetById(list, body.targetId, allowSelf, actor.id); if (!target) throw new Error("Mục tiêu không hợp lệ."); return target;
  };
  const ensureDifferentLast = (targetId: string) => { if (state.lastTargetId === targetId) throw new Error("Không được chọn cùng người trong hai đêm liên tiếp."); };

  switch (meta.nightStep) {
    case "cupid": {
      const ids = Array.isArray(body.targetIds) ? body.targetIds.filter((x): x is string => typeof x === "string") : [];
      const unique = [...new Set(ids)]; if (unique.length !== 2 || unique.some((id) => !targetById(list, id))) throw new Error("Cupid phải chọn đúng 2 người khác nhau.");
      await insertLockedAction(room, actor.id, "cupid", null, { targetIds: unique }); break;
    }
    case "shadow": case "wild_child": { const t = oneTarget(false); await insertLockedAction(room, actor.id, meta.nightStep, t.id, {}); break; }
    case "traitor": { await insertLockedAction(room, actor.id, "traitor", null, { acknowledged: true }); break; }
    case "guard": { const t = oneTarget(true); ensureDifferentLast(t.id); await insertLockedAction(room, actor.id, "guard", t.id, {}); break; }
    case "mute_wizard": case "cultist": { const t = oneTarget(false); ensureDifferentLast(t.id); await insertLockedAction(room, actor.id, meta.nightStep, t.id, {}); break; }
    case "hunter": { const t = oneTarget(false); await insertLockedAction(room, actor.id, "hunter", t.id, {}); break; }
    case "judge": {
      const use = body.use === true; if (use && state.judgeUsed) throw new Error("Thẩm Phán đã dùng kỹ năng trong ván này.");
      await insertLockedAction(room, actor.id, "judge", null, { use }); break;
    }
    case "seer": { const t = oneTarget(false); await insertLockedAction(room, actor.id, "seer", t.id, {}); break; }
    case "wolves": {
      if (meta.wolfBlockedRound === room.round) throw new Error("Phe Ma Sói bị Người Bệnh khóa cắn trong đêm này.");
      const needed = meta.wolfDoubleRound === room.round ? 2 : 1;
      const ids = Array.isArray(body.targetIds) ? body.targetIds.filter((x): x is string => typeof x === "string") : typeof body.targetId === "string" ? [body.targetId] : [];
      const unique = [...new Set(ids)].filter((id) => {
        const t = targetById(list, id); return t && t.team !== "werewolves";
      });
      if (unique.length !== needed) throw new Error(`Đàn Sói phải chọn đúng ${needed} mục tiêu khác phe.`);
      const empower = actor.role === "wicked_wolf" && body.empower === true;
      if (empower && state.wickedUsed) throw new Error("Sói Độc Ác đã cường hóa một lần trong ván.");
      await insertLockedAction(room, actor.id, "wolves", unique[0], { targetIds: unique, empower }); break;
    }
    case "witch": {
      const saveTargetId = typeof body.saveTargetId === "string" ? body.saveTargetId : null;
      const poisonTargetId = typeof body.poisonTargetId === "string" ? body.poisonTargetId : null;
      if (state.witchHealUsed && saveTargetId) throw new Error("Bình cứu đã được sử dụng trong ván này.");
      if (saveTargetId && !meta.pendingNightVictims.some((victim) => victim.id === saveTargetId)) throw new Error("Người này không nằm trong danh sách có thể cứu.");
      if (poisonTargetId && (state.witchPoisonUsed || !targetById(list, poisonTargetId))) throw new Error("Bình độc không thể dùng cho mục tiêu này.");
      if (!saveTargetId && !poisonTargetId && body.skip !== true) throw new Error("Hãy chọn thuốc hoặc bỏ lượt.");
      await insertLockedAction(room, actor.id, "witch", null, { saveTargetId, poisonTargetId }); break;
    }
    case "vampire": {
      if (meta.vampireBlockedRound === room.round) throw new Error("Ma Cà Rồng bị Người Bệnh khóa giết trong đêm này.");
      const t = oneTarget(false); await insertLockedAction(room, actor.id, "vampire", t.id, {}); break;
    }
    case "piper": {
      const t = oneTarget(false); const targetState = runtimes.get(t.id)?.state;
      if (targetState?.charmed) throw new Error("Người này đã bị mê hoặc. Hãy chọn một người khác.");
      await insertLockedAction(room, actor.id, "piper", t.id, {}); break;
    }
    default: throw new Error("Chức năng không hợp lệ.");
  }
}

async function submitVote(request: Request, targetId: unknown) {
  const voter = await currentPlayer(request); if (!voter || !voter.alive) throw new Error("Bạn không thể bỏ phiếu.");
  const room = (await getDb().select().from(rooms).where(eq(rooms.id, voter.roomId)).limit(1))[0];
  const runtimes = await runtimeRows(voter.roomId);
  if (!room || room.phase !== "day_vote" || runtimes.get(voter.id)?.isModerator) throw new Error("Hiện chưa phải lượt bỏ phiếu.");
  const target = targetById(await roomPlayers(room.id), targetId); if (!target) throw new Error("Mục tiêu không hợp lệ.");
  const existing = (await getDb().select().from(votes).where(and(eq(votes.roomId, room.id), eq(votes.round, room.round), eq(votes.voterId, voter.id))).limit(1))[0];
  if (existing) throw new Error("Bạn đã bỏ phiếu trong lượt treo cổ này.");
  await getDb().insert(votes).values({ id: crypto.randomUUID(), roomId: room.id, round: room.round, voterId: voter.id, targetId: target.id });
}

type MutablePlayer = PlayerRow & { state: PlayerState };

function copyRoleProgress(target: MutablePlayer, recipient: MutablePlayer) {
  const own = recipient.state; const source = target.state;
  own.modelId = null;
  own.lastTargetId = source.lastTargetId;
  own.hunterTargetId = target.role === "hunter" ? source.hunterTargetId : null;
  own.transformed = source.transformed;
  if (target.role === "elder") own.health = source.health;
  if (target.role === "witch") { own.witchHealUsed = source.witchHealUsed; own.witchPoisonUsed = source.witchPoisonUsed; }
  if (target.role === "wicked_wolf") own.wickedUsed = source.wickedUsed;
  if (target.role === "judge") own.judgeUsed = source.judgeUsed;
  if (target.role === "knight") { own.knightUses = source.knightUses; own.knightMustUseRound = source.knightMustUseRound; }
  if (target.role === "gravedigger") own.gravediggerUses = source.gravediggerUses;
}

type DeathResolutionOptions = { persist?: boolean; saveTargetId?: string | null; collectWitchVictims?: boolean };

function nightReason(source: AttackSource) {
  if (source === "wolf") return "Bị Sói cắn";
  if (source === "vampire") return "Bị Ma Cà Rồng tấn công";
  return "Bị chết thay hoặc kéo chết theo";
}

async function applyDeaths(room: RoomRow, list: MutablePlayer[], meta: GameMeta, events: Array<{ targetId: string; source: AttackSource }>, isNight: boolean, options: DeathResolutionOptions = {}) {
  const byId = new Map(list.map((p) => [p.id, p])); const dead: string[] = []; const notes: string[] = [];
  const witchVictims = new Map<string, NightVictim>(); const unsavableDeaths = new Set<string>(); const rescued = new Set<string>();
  const addWitchVictim = (target: MutablePlayer, outcome: NightVictim["outcome"], reason: string) => {
    if (!options.collectWitchVictims) return;
    const existing = witchVictims.get(target.id);
    if (!existing) witchVictims.set(target.id, { id: target.id, outcome, reason });
    else witchVictims.set(target.id, { id: target.id, outcome: existing.outcome === "death" || outcome === "death" ? "death" : "transform", reason: existing.reason.includes(reason) ? existing.reason : `${existing.reason}; ${reason.toLocaleLowerCase("vi")}` });
  };
  const guardAction = isNight ? (await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.phase, "night_roles"), eq(actions.actionType, "guard"))).limit(1))[0] : null;
  let shieldAvailable = Boolean(guardAction?.targetId);
  const cultist = list.find((p) => p.alive && p.role === "cultist");
  const cultistAction = isNight ? (await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.actionType, "cultist"))).limit(1))[0] : null;
  const queue = [...events]; const seen = new Set<string>();
  while (queue.length) {
    const event = queue.shift()!; const target = byId.get(event.targetId);
    if (!target || !target.alive) continue;
    if (isNight && target.role === "vampire" && ["wolf", "wicked_wolf", "vampire", "chain"].includes(event.source)) { notes.push(`${target.name} miễn nhiễm một đòn tấn công ban đêm.`); continue; }
    if (isNight && shieldAvailable && guardAction?.targetId === target.id && ["wolf", "vampire", "chain"].includes(event.source)) { shieldAvailable = false; notes.push(`Lớp khiên đã chặn một lượt giết nhắm vào ${target.name}.`); continue; }
    if (target.role === "half_wolf" && event.source === "wolf") {
      addWitchVictim(target, "transform", "Bị Sói cắn — sẽ hóa Sói nếu không được cứu");
      if (options.saveTargetId === target.id) { rescued.add(target.id); notes.push(`Phù Thủy đã cứu ${target.name}; Bán Sói không chuyển phe.`); continue; }
      target.role = "half_wolf"; target.team = "werewolves"; target.state.transformed = true; notes.push(`${target.name} đã thức tỉnh dòng máu Bán Sói.`); continue;
    }
    if (isNight && cultist?.id === target.id && event.source !== "wicked_wolf" && cultistAction?.targetId) {
      notes.push(`${byId.get(cultistAction.targetId)?.name ?? "Một người"} chết thay Cổ Hoặc Sư.`);
      queue.push({ targetId: cultistAction.targetId, source: "chain" }); continue;
    }
    if (target.state.health > 1) { target.state.health -= 1; notes.push(`${target.name} mất một mạng nhưng vẫn sống.`); continue; }
    const witchCanSave = isNight && canWitchSaveSource(event.source);
    if (witchCanSave) addWitchVictim(target, "death", nightReason(event.source));
    if (witchCanSave && (rescued.has(target.id) || options.saveTargetId === target.id)) { rescued.add(target.id); notes.push(`Phù Thủy đã cứu ${target.name} khỏi cái chết trong đêm.`); continue; }
    if (isNight && event.source === "wicked_wolf") unsavableDeaths.add(target.id);
    target.alive = false; dead.push(target.id);
    if (target.role === "sick" && event.source === "wolf") meta.wolfBlockedRound = room.round + 1;
    if (target.role === "sick" && event.source === "vampire") meta.vampireBlockedRound = room.round + 1;
    if (target.role === "wolf_cub") meta.wolfDoubleRound = room.round + 1;
    if (target.state.loverId && !seen.has(`lover:${target.state.loverId}`)) { seen.add(`lover:${target.state.loverId}`); queue.push({ targetId: target.state.loverId, source: "chain" }); }
    if (target.role === "hunter" && target.state.hunterTargetId) queue.push({ targetId: target.state.hunterTargetId, source: "chain" });
    for (const p of list) {
      if (!p.alive || p.state.modelId !== target.id) continue;
      if (p.role === "wild_child") { p.team = "werewolves"; p.state.transformed = true; notes.push(`${p.name} đã trở thành Ma Sói vì hình mẫu chết.`); }
      if (p.role === "shadow") { copyRoleProgress(target, p); p.role = target.role; p.team = target.team; notes.push(`${p.name} đã nhận vai ${ROLE_INFO[target.role as RoleKey].name} cùng trạng thái kỹ năng còn lại.`); }
    }
  }
  if (options.persist !== false) {
    const d1 = getD1() as D1Like; const statements: D1PreparedStatement[] = [];
    for (const p of list) {
      statements.push(d1.prepare(`UPDATE players SET alive=?, role=?, team=? WHERE id=?`).bind(p.alive ? 1 : 0, p.role, p.team, p.id));
      statements.push(d1.prepare(`UPDATE player_game_state SET state_json=? WHERE player_id=?`).bind(JSON.stringify(p.state), p.id));
    }
    if (statements.length) await d1.batch(statements);
  }
  return { dead, notes, witchVictims: [...witchVictims.values()], unsavableDeaths: [...unsavableDeaths] };
}

async function mutablePlayers(roomId: string) {
  const list = await roomPlayers(roomId); const runtimes = await runtimeRows(roomId);
  return list.filter((p) => !runtimes.get(p.id)?.isModerator).map((p) => ({ ...p, state: runtimes.get(p.id)?.state ?? emptyPlayerState() }));
}

type ActionRow = typeof actions.$inferSelect;

function cloneMutablePlayers(list: MutablePlayer[]) {
  return list.map((p) => ({ ...p, state: { ...p.state } }));
}

function applySelectionsNeededForDeathPreview(list: MutablePlayer[], rows: ActionRow[]) {
  const action = (type: string) => rows.find((row) => row.actionType === type);
  const cupid = action("cupid"); const ids = safePayload(cupid?.payload).targetIds as string[] | undefined;
  if (ids?.length === 2) {
    const a = list.find((p) => p.id === ids[0]); const b = list.find((p) => p.id === ids[1]);
    if (a && b) { a.state.loverId = b.id; b.state.loverId = a.id; if (a.team !== b.team) { a.team = "lovers"; b.team = "lovers"; } }
  }
  for (const key of ["shadow", "wild_child"] as const) { const selected = action(key); const actor = selected && list.find((p) => p.id === selected.actorId); if (actor) actor.state.modelId = selected.targetId; }
  const hunter = action("hunter"); const hunterActor = hunter && list.find((p) => p.id === hunter.actorId); if (hunterActor) hunterActor.state.hunterTargetId = hunter.targetId;
}

function baseNightEvents(rows: ActionRow[], meta: GameMeta) {
  const events: Array<{ targetId: string; source: AttackSource }> = meta.pendingWolfTargets.map((targetId) => ({ targetId, source: targetId === meta.empoweredTargetId ? "wicked_wolf" : "wolf" }));
  const vampire = rows.find((row) => row.actionType === "vampire");
  if (vampire?.targetId) events.push({ targetId: vampire.targetId, source: "vampire" });
  return events;
}

async function prepareWitchPreview(room: RoomRow, meta: GameMeta) {
  const rows = await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.phase, "night_roles")));
  const simulation = cloneMutablePlayers(await mutablePlayers(room.id)); applySelectionsNeededForDeathPreview(simulation, rows);
  const simulationMeta = { ...meta, pendingWolfTargets: [...meta.pendingWolfTargets], pendingNightVictims: [], pendingUnsavableDeaths: [], announcementLog: [...meta.announcementLog] };
  const result = await applyDeaths(room, simulation, simulationMeta, baseNightEvents(rows, meta), true, { persist: false, collectWitchVictims: true });
  meta.pendingNightVictims = result.witchVictims;
  meta.pendingUnsavableDeaths = result.unsavableDeaths;
}

function livingForWinner(list: MutablePlayer[]) {
  return list.filter((p) => p.alive).map((p) => ({ id: p.id, role: p.role as RoleKey, team: p.team as TeamKey, charmed: p.state.charmed, loverId: p.state.loverId }));
}

async function finishOrUpdate(room: RoomRow, list: MutablePlayer[], meta: GameMeta, announcement: string, next: { phase: PhaseKey; round?: number }) {
  const winner = checkWinner(livingForWinner(list)); await saveMeta(room.id, meta);
  await getDb().update(rooms).set({ status: winner ? "finished" : "playing", phase: winner ? "finished" : next.phase,
    round: winner ? room.round : next.round ?? room.round, winner, announcement, phaseVersion: room.phaseVersion + 1, updatedAt: new Date().toISOString() }).where(eq(rooms.id, room.id));
}

async function finalizeNight(room: RoomRow, meta: GameMeta) {
  const list = await mutablePlayers(room.id); const rows = await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.phase, "night_roles")));
  const action = (type: string) => rows.find((a) => a.actionType === type);

  const cupid = action("cupid"); if (cupid) {
    const ids = safePayload(cupid.payload).targetIds as string[] | undefined;
    if (ids?.length === 2) {
      const a = list.find((p) => p.id === ids[0]); const b = list.find((p) => p.id === ids[1]);
      if (a && b) { a.state.loverId = b.id; b.state.loverId = a.id; if (a.team !== b.team) { a.team = "lovers"; b.team = "lovers"; } }
    }
  }
  for (const key of ["shadow", "wild_child"] as const) { const a = action(key); const p = a && list.find((x) => x.id === a.actorId); if (p) p.state.modelId = a.targetId; }
  for (const key of ["guard", "mute_wizard", "cultist"] as const) { const a = action(key); const p = a && list.find((x) => x.id === a.actorId); if (p) p.state.lastTargetId = a.targetId; }
  const hunter = action("hunter"); { const p = hunter && list.find((x) => x.id === hunter.actorId); if (p) p.state.hunterTargetId = hunter.targetId; }
  const mute = action("mute_wizard"); { const p = mute?.targetId && list.find((x) => x.id === mute.targetId); if (p) p.state.mutedRound = room.round; }
  const piper = action("piper"); { const p = piper?.targetId && list.find((x) => x.id === piper.targetId); if (p) p.state.charmed = true; }
  const judge = action("judge"); if (judge && safePayload(judge.payload).use === true) { const p = list.find((x) => x.id === judge.actorId); if (p) { p.state.judgeUsed = true; meta.doubleLynchRound = room.round; } }

  const witch = action("witch"); const witchPayload = safePayload(witch?.payload); const saveTarget = typeof witchPayload.saveTargetId === "string" ? witchPayload.saveTargetId : null;
  const poisonTarget = typeof witchPayload.poisonTargetId === "string" ? witchPayload.poisonTargetId : null;
  if (witch) { const p = list.find((x) => x.id === witch.actorId); if (p) { if (saveTarget) p.state.witchHealUsed = true; if (poisonTarget) p.state.witchPoisonUsed = true; } }
  const events = baseNightEvents(rows, meta);
  if (poisonTarget) events.push({ targetId: poisonTarget, source: "witch_poison" });
  const result = await applyDeaths(room, list, meta, events, true, { saveTargetId: saveTarget });
  const names = result.dead.map((id) => list.find((p) => p.id === id)?.name).filter(Boolean);
  const announcement = names.length ? `Trời sáng. ${names.join(", ")} đã chết trong đêm.` : "Trời sáng. Đêm qua không có ai chết.";
  meta.announcementLog = result.notes;
  meta.pendingNightVictims = []; meta.pendingUnsavableDeaths = [];
  await finishOrUpdate(room, list, meta, announcement, { phase: "day_discussion" });
}

async function resolveWolfStep(room: RoomRow, meta: GameMeta) {
  if (meta.wolfBlockedRound === room.round) { meta.pendingWolfTargets = []; return; }
  const rows = await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.actionType, "wolves")));
  const needed = meta.wolfDoubleRound === room.round ? 2 : 1; const list = await roomPlayers(room.id);
  const alpha = list.find((p) => p.alive && p.role === "alpha_wolf"); const alphaAction = rows.find((a) => a.actorId === alpha?.id);
  const ballots = rows.map((a) => (safePayload(a.payload).targetIds as string[] | undefined) ?? []).filter((ids) => ids.length);
  const alphaBallot = alphaAction ? (safePayload(alphaAction.payload).targetIds as string[] | undefined) ?? [] : [];
  meta.pendingWolfTargets = resolveWolfTargets(ballots, needed, alphaBallot);
  const wicked = rows.find((a) => safePayload(a.payload).empower === true);
  if (wicked) { const p = (await mutablePlayers(room.id)).find((x) => x.id === wicked.actorId); if (p) { p.state.wickedUsed = true; await savePlayerState(p.id, p.state); const first = (safePayload(wicked.payload).targetIds as string[] | undefined)?.[0]; if (first && meta.pendingWolfTargets.includes(first)) meta.empoweredTargetId = first; } }
}

async function advanceNight(room: RoomRow, meta: GameMeta) {
  if (meta.nightStep === "wolves") await resolveWolfStep(room, meta);
  const list = await roomPlayers(room.id); const runtimes = await runtimeRows(room.id); const steps = activeNightSteps(list, room.round, runtimes);
  const index = steps.findIndex((s) => s.key === meta.nightStep); const next = steps[index + 1];
  if (next) {
    if (next.key === "witch") await prepareWitchPreview(room, meta);
    meta.nightStep = next.key; await saveMeta(room.id, meta);
    await getDb().update(rooms).set({ announcement: `Quản Trò gọi ${next.name}.`, phaseVersion: room.phaseVersion + 1, updatedAt: new Date().toISOString() }).where(eq(rooms.id, room.id));
  } else await finalizeNight(room, meta);
}

async function beginNextNight(room: RoomRow, meta: GameMeta, announcement: string) {
  const nextRound = room.round + 1; const list = await roomPlayers(room.id); const runtimes = await runtimeRows(room.id); const steps = activeNightSteps(list, nextRound, runtimes);
  meta.nightStep = steps[0]?.key ?? null; meta.pendingWolfTargets = []; meta.pendingNightVictims = []; meta.pendingUnsavableDeaths = []; meta.empoweredTargetId = null; meta.voteStage = 1; meta.lastLynchedId = null; meta.afterVoteStep = null; meta.afterVoteButcherId = null; meta.announcementLog = [];
  await getDb().delete(votes).where(eq(votes.roomId, room.id)); await saveMeta(room.id, meta);
  await getDb().update(rooms).set({ phase: "night_roles", round: nextRound, announcement: `${announcement} Đêm ${nextRound}: Quản Trò gọi ${steps[0]?.name ?? "cả làng"}.`, phaseVersion: room.phaseVersion + 1, updatedAt: new Date().toISOString() }).where(eq(rooms.id, room.id));
}

async function advancePhase(request: Request, force = false) {
  const host = await currentPlayer(request); if (!host) throw new Error("Phiên đã hết hạn.");
  const room = (await getDb().select().from(rooms).where(eq(rooms.id, host.roomId)).limit(1))[0]; const runtimes = await runtimeRows(host.roomId);
  if (!room || !runtimes.get(host.id)?.isModerator || room.status !== "playing") throw new Error("Chỉ Quản Trò được chuyển bước.");
  const meta = await getMeta(room.id);
  if (room.phase === "night_roles") {
    const list = await roomPlayers(room.id); const runtimesNow = await runtimeRows(room.id);
    const step = NIGHT_ORDER.find((item) => item.key === meta.nightStep);
    const blocked = (step?.key === "wolves" && meta.wolfBlockedRound === room.round) || (step?.key === "vampire" && meta.vampireBlockedRound === room.round);
    const expected = blocked || !step ? [] : list.filter((p) => !runtimesNow.get(p.id)?.isModerator && p.alive && (step.key === "wolves" ? p.team === "werewolves" && p.role !== "traitor" : step.roles.includes(p.role as RoleKey)));
    const sent = await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.phase, "night_roles"), eq(actions.actionType, meta.nightStep ?? "")));
    const missing = expected.filter((p) => !sent.some((a) => a.actorId === p.id));
    if (missing.length && !force) throw new Error(`Còn ${missing.length} người chưa hành động: ${missing.map((p) => p.name).join(", ")}. Quản Trò có thể chờ hoặc chủ động bỏ qua.`);
    return advanceNight(room, meta);
  }
  if (room.phase === "day_discussion") {
    const list = await mutablePlayers(room.id); const knight = list.find((p) => p.alive && p.role === "knight");
    if (knight && knight.state.knightUses < 2) {
      await getDb().update(rooms).set({ phase: "day_knight", announcement: knight.state.knightMustUseRound === room.round ? "Kỵ Sỹ bắt buộc dùng lần thách đấu thứ hai." : "Cuối buổi sáng. Kỵ Sỹ có thể thách đấu hoặc bỏ lượt.", phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return;
    }
    await getDb().update(rooms).set({ phase: "day_vote", announcement: "Bắt đầu bỏ phiếu treo cổ lần 1.", phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return;
  }
  if (room.phase === "day_knight") {
    const list = await mutablePlayers(room.id); const knight = list.find((p) => p.alive && p.role === "knight");
    const act = knight ? (await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.phase, "day_knight"), eq(actions.actorId, knight.id))).limit(1))[0] : null;
    if (knight?.state.knightMustUseRound === room.round && !act) throw new Error("Kỵ Sỹ phải dùng lần thách đấu thứ hai trước khi tiếp tục.");
    if (knight && act?.targetId) {
      knight.state.knightUses += 1; knight.state.knightMustUseRound = knight.state.knightUses === 1 ? room.round + 1 : null;
      const target = list.find((p) => p.id === act.targetId); const victim = target && isActualWolf(target.role as RoleKey, target.state.transformed) ? target : knight;
      if (victim) await applyDeaths(room, list, meta, [{ targetId: victim.id, source: "day_skill" }], false);
      const winner = checkWinner(livingForWinner(list)); if (winner) { await saveMeta(room.id, meta); await getDb().update(rooms).set({ status: "finished", phase: "finished", winner, announcement: "Kỵ Sỹ đã kết thúc ván đấu.", phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return; }
    }
    await getDb().update(rooms).set({ phase: "day_vote", announcement: "Bắt đầu bỏ phiếu treo cổ lần 1.", phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return;
  }
  if (room.phase === "day_vote") {
    const list = await mutablePlayers(room.id); const rows = await getDb().select().from(votes).where(and(eq(votes.roomId, room.id), eq(votes.round, room.round)));
    const missingVotes = list.filter((p) => p.alive && !rows.some((vote) => vote.voterId === p.id));
    if (missingVotes.length && !force) throw new Error(`Còn ${missingVotes.length} người chưa bỏ phiếu: ${missingVotes.map((p) => p.name).join(", ")}.`);
    const lynchedId = resolveMajority(rows.map((v) => v.targetId)); const lynched = list.find((p) => p.id === lynchedId);
    if (!lynched) return beginNextNight(room, meta, "Phiếu hòa hoặc không có phiếu; không ai bị treo cổ.");
    const deathResult = await applyDeaths(room, list, meta, [{ targetId: lynched.id, source: "lynch" }], false);
    const actuallyDied = deathResult.dead.includes(lynched.id);
    if (!actuallyDied) {
      if (meta.doubleLynchRound === room.round && meta.voteStage === 1) { meta.voteStage = 2; await saveMeta(room.id, meta); await getDb().delete(votes).where(eq(votes.roomId, room.id)); await getDb().update(rooms).set({ announcement: `${lynched.name} mất một mạng nhưng sống sót. Theo lệnh Thẩm Phán, bắt đầu bỏ phiếu lần 2.`, phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return; }
      return beginNextNight(room, meta, `${lynched.name} mất một mạng nhưng sống sót sau treo cổ.`);
    }
    meta.lastLynchedId = lynched.id;
    if (lynched.role === "butcher") { meta.afterVoteStep = "butcher"; meta.afterVoteButcherId = lynched.id; await saveMeta(room.id, meta); await getDb().update(rooms).set({ phase: "day_after_vote", announcement: `${lynched.name} là Đồ Tể và phải chọn một người chết cùng.`, phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return; }
    const winner = checkWinner(livingForWinner(list), lynched.role as RoleKey); if (winner) { await saveMeta(room.id, meta); await getDb().update(rooms).set({ status: "finished", phase: "finished", winner, announcement: `${lynched.name} bị treo cổ.`, phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return; }
    const grave = list.find((p) => p.alive && p.role === "gravedigger" && p.state.gravediggerUses < 2);
    if (grave) { meta.afterVoteStep = "gravedigger"; await saveMeta(room.id, meta); await getDb().update(rooms).set({ phase: "day_after_vote", announcement: `${lynched.name} đã bị treo cổ. Quản Trò gọi Kẻ Gác Mộ.`, phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return; }
    if (meta.doubleLynchRound === room.round && meta.voteStage === 1) { meta.voteStage = 2; await saveMeta(room.id, meta); await getDb().delete(votes).where(eq(votes.roomId, room.id)); await getDb().update(rooms).set({ announcement: "Theo lệnh Thẩm Phán, bắt đầu bỏ phiếu treo cổ lần 2.", phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return; }
    return beginNextNight(room, meta, `${lynched.name} đã bị treo cổ.`);
  }
  if (room.phase === "day_after_vote") {
    const list = await mutablePlayers(room.id);
    if (meta.afterVoteStep === "butcher" && meta.afterVoteButcherId) {
      const act = (await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.phase, "day_after_vote"), eq(actions.actorId, meta.afterVoteButcherId), eq(actions.actionType, "butcher"))).limit(1))[0];
      if (!act?.targetId) throw new Error("Đồ Tể chưa chọn người chết cùng.");
      await applyDeaths(room, list, meta, [{ targetId: act.targetId, source: "day_skill" }], false);
      const grave = list.find((p) => p.alive && p.role === "gravedigger" && p.state.gravediggerUses < 2);
      if (grave) { meta.afterVoteStep = "gravedigger"; await saveMeta(room.id, meta); await getDb().update(rooms).set({ announcement: "Quản Trò gọi Kẻ Gác Mộ.", phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return; }
    } else if (meta.afterVoteStep === "gravedigger") {
      const grave = list.find((p) => p.alive && p.role === "gravedigger");
      const act = grave ? (await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.phase, "day_after_vote"), eq(actions.actorId, grave.id), eq(actions.actionType, "gravedigger"))).limit(1))[0] : null;
      if (grave && act) { grave.state.gravediggerUses += 1; await savePlayerState(grave.id, grave.state); }
    }
    const winner = checkWinner(livingForWinner(list)); if (winner) { await saveMeta(room.id, meta); await getDb().update(rooms).set({ status: "finished", phase: "finished", winner, announcement: "Các chức năng sau treo cổ đã được giải quyết.", phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return; }
    if (meta.doubleLynchRound === room.round && meta.voteStage === 1) { meta.voteStage = 2; meta.afterVoteStep = null; await saveMeta(room.id, meta); await getDb().delete(votes).where(eq(votes.roomId, room.id)); await getDb().update(rooms).set({ phase: "day_vote", announcement: "Theo lệnh Thẩm Phán, bắt đầu bỏ phiếu lần 2.", phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id)); return; }
    return beginNextNight(room, meta, "Các chức năng sau treo cổ đã được giải quyết.");
  }
  throw new Error("Không thể chuyển bước lúc này.");
}

async function restartGame(request: Request) {
  const host = await currentPlayer(request); if (!host) throw new Error("Phiên đã hết hạn."); const runtimes = await runtimeRows(host.roomId);
  const room = (await getDb().select().from(rooms).where(eq(rooms.id, host.roomId)).limit(1))[0];
  if (!room || !runtimes.get(host.id)?.isModerator) throw new Error("Chỉ Quản Trò được tạo ván mới.");
  const meta = await getMeta(room.id); const d1 = getD1() as D1Like;
  const list = await roomPlayers(room.id); const stmts = list.filter((p) => !runtimes.get(p.id)?.isModerator).flatMap((p) => [
    d1.prepare(`UPDATE players SET role=NULL, team=NULL, alive=1 WHERE id=?`).bind(p.id),
    d1.prepare(`UPDATE player_game_state SET state_json=? WHERE player_id=?`).bind(JSON.stringify(emptyPlayerState()), p.id),
  ]);
  stmts.push(d1.prepare(`DELETE FROM actions WHERE room_id=?`).bind(room.id), d1.prepare(`DELETE FROM votes WHERE room_id=?`).bind(room.id));
  await d1.batch(stmts); const reset = { ...emptyMeta(), deck: meta.deck }; await saveMeta(room.id, reset);
  await getDb().update(rooms).set({ status: "lobby", phase: "lobby", round: 0, winner: null, announcement: "Quản Trò đang chuẩn bị bộ bài cho ván mới.", phaseVersion: room.phaseVersion + 1 }).where(eq(rooms.id, room.id));
}

async function moderatorEliminateMuted(request: Request, targetId: unknown) {
  const host = await currentPlayer(request); if (!host) throw new Error("Phiên đã hết hạn.");
  const room = (await getDb().select().from(rooms).where(eq(rooms.id, host.roomId)).limit(1))[0];
  const runtimes = await runtimeRows(host.roomId);
  if (!room || !runtimes.get(host.id)?.isModerator || room.phase !== "day_discussion") throw new Error("Chỉ Quản Trò được xử phạt trong buổi thảo luận.");
  const list = await mutablePlayers(room.id); const target = typeof targetId === "string" ? list.find((p) => p.id === targetId && p.alive) : null;
  if (!target || target.state.mutedRound !== room.round) throw new Error("Người này không bị Pháp Sư Câm khóa trong sáng nay.");
  const meta = await getMeta(room.id); await applyDeaths(room, list, meta, [{ targetId: target.id, source: "day_skill" }], false);
  const winner = checkWinner(livingForWinner(list)); await saveMeta(room.id, meta);
  await getDb().update(rooms).set({ status: winner ? "finished" : "playing", phase: winner ? "finished" : "day_discussion", winner,
    announcement: `${target.name} đã nói khi bị Pháp Sư Câm khóa và đã chết.`, phaseVersion: room.phaseVersion + 1, updatedAt: new Date().toISOString() }).where(eq(rooms.id, room.id));
}

async function moderatorReopen(request: Request, actorId: unknown) {
  const host = await currentPlayer(request); if (!host) throw new Error("Phiên đã hết hạn.");
  const room = (await getDb().select().from(rooms).where(eq(rooms.id, host.roomId)).limit(1))[0]; const runtimes = await runtimeRows(host.roomId);
  if (!room || !runtimes.get(host.id)?.isModerator || room.status !== "playing") throw new Error("Chỉ Quản Trò được mở lại lựa chọn.");
  if (typeof actorId !== "string") throw new Error("Người chơi không hợp lệ.");
  const belongs = (await roomPlayers(room.id)).some((p) => p.id === actorId && !runtimes.get(p.id)?.isModerator);
  if (!belongs) throw new Error("Người chơi không thuộc phòng này.");
  if (room.phase === "day_vote") {
    await getDb().delete(votes).where(and(eq(votes.roomId, room.id), eq(votes.round, room.round), eq(votes.voterId, actorId)));
    return;
  }
  const meta = await getMeta(room.id);
  const currentType = room.phase === "night_roles" ? meta.nightStep : room.phase === "day_knight" ? "knight" : room.phase === "day_after_vote" ? meta.afterVoteStep : null;
  if (!currentType) throw new Error("Bước hiện tại không có lựa chọn để mở lại.");
  await getDb().delete(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.phase, room.phase), eq(actions.actorId, actorId), eq(actions.actionType, currentType)));
}

async function serializeState(request: Request, code: string) {
  const viewer = await currentPlayer(request); const room = await roomByCode(code);
  if (!viewer || !room || viewer.roomId !== room.id) throw new Error("Bạn không thuộc phòng này.");
  const list = await roomPlayers(room.id); const runtimes = await runtimeRows(room.id); const meta = await getMeta(room.id);
  const isModerator = runtimes.get(viewer.id)?.isModerator ?? false; const state = runtimes.get(viewer.id)?.state ?? emptyPlayerState();
  const actual = list.filter((p) => !runtimes.get(p.id)?.isModerator);
  const phaseActions = room.status === "playing" ? await getDb().select().from(actions).where(and(eq(actions.roomId, room.id), eq(actions.round, room.round), eq(actions.phase, room.phase))) : [];
  const phaseVotes = room.phase === "day_vote" ? await getDb().select().from(votes).where(and(eq(votes.roomId, room.id), eq(votes.round, room.round))) : [];
  const currentType = room.phase === "night_roles" ? meta.nightStep : room.phase === "day_knight" ? "knight" : room.phase === "day_after_vote" ? meta.afterVoteStep : room.phase === "day_vote" ? "vote" : null;
  const myAction = phaseActions.find((a) => a.actorId === viewer.id && (!currentType || a.actionType === currentType));
  const myVote = phaseVotes.find((vote) => vote.voterId === viewer.id) ?? null;
  const step = NIGHT_ORDER.find((s) => s.key === meta.nightStep);
  const eligible = room.phase === "night_roles" && Boolean(step && (step.key === "wolves" ? viewer.team === "werewolves" && viewer.role !== "traitor" : step.roles.includes(viewer.role as RoleKey)));
  const moderatorActions = isModerator ? (room.phase === "day_vote" ? phaseVotes.map((vote) => ({ actorId: vote.voterId, actor: list.find((p) => p.id === vote.voterId)?.name, actionType: "vote", target: list.find((p) => p.id === vote.targetId)?.name ?? null, payload: {} })) : phaseActions.filter((a) => !currentType || a.actionType === currentType).map((a) => ({ actorId: a.actorId, actor: list.find((p) => p.id === a.actorId)?.name, actionType: a.actionType, target: list.find((p) => p.id === a.targetId)?.name ?? null, payload: safePayload(a.payload) }))) : [];
  const privateInfo: Record<string, unknown> = {};
  if (viewer.role === "seer" && myAction?.targetId) { const t = list.find((p) => p.id === myAction.targetId); if (t) privateInfo.seerResult = { id: t.id, name: t.name, isWolf: isSeenAsWolf(t.role as RoleKey, t.team as TeamKey) }; }
  if (viewer.team === "werewolves") privateInfo.wolfPack = actual.filter((p) => p.team === "werewolves" && p.role !== "traitor").map((p) => ({ id: p.id, name: p.name, role: isModerator || p.id === viewer.id ? p.role : undefined }));
  if ((viewer.role === "witch" || isModerator) && meta.nightStep === "witch") privateInfo.nightVictims = meta.pendingNightVictims.map((victim) => { const player = actual.find((p) => p.id === victim.id); return player ? { ...victim, name: player.name } : null; }).filter(Boolean);
  if (isModerator && meta.nightStep === "witch") privateInfo.unsavableDeaths = meta.pendingUnsavableDeaths.map((id) => actual.find((p) => p.id === id)).filter(Boolean).map((p) => ({ id: p!.id, name: p!.name, reason: "Đòn cường hóa Sói Độc Ác — Phù Thủy không nhìn thấy và không thể cứu" }));
  if (isModerator && room.phase !== "night_roles" && meta.announcementLog.length) privateInfo.resolutionNotes = meta.announcementLog;
  if (viewer.role === "gravedigger" && myAction && meta.lastLynchedId) { const p = actual.find((x) => x.id === meta.lastLynchedId); if (p) privateInfo.graveResult = { name: p.name, role: p.role, roleName: ROLE_INFO[p.role as RoleKey].name }; }
  if (state.loverId) { const lover = actual.find((p) => p.id === state.loverId); if (lover) privateInfo.lover = { id: lover.id, name: lover.name }; }
  if (viewer.role === "piper") privateInfo.charmedIds = actual.filter((p) => runtimes.get(p.id)?.state.charmed).map((p) => p.id);
  const blockedStep = (step?.key === "wolves" && meta.wolfBlockedRound === room.round) || (step?.key === "vampire" && meta.vampireBlockedRound === room.round);
  const required = room.phase === "night_roles" && step && !blockedStep ? actual.filter((p) => p.alive && (step.key === "wolves" ? p.team === "werewolves" && p.role !== "traitor" : step.roles.includes(p.role as RoleKey))).length : room.phase === "day_vote" ? actual.filter((p) => p.alive).length : room.phase === "day_after_vote" && meta.afterVoteStep === "butcher" ? 1 : room.phase === "day_knight" ? actual.filter((p) => p.alive && p.role === "knight" && runtimes.get(p.id)?.state.knightMustUseRound === room.round).length : 0;
  const submitted = room.phase === "day_vote" ? phaseVotes.length : phaseActions.filter((a) => a.actionType === currentType).length;
  const winner = room.winner as WinnerKey | null;
  return {
    room: { code: room.code, status: room.status, phase: room.phase as PhaseKey, round: room.round, announcement: room.announcement, winner, currentStep: currentType, currentStepName: room.phase === "night_roles" ? step?.name ?? null : meta.afterVoteStep ? ROLE_INFO[meta.afterVoteStep === "butcher" ? "butcher" : "gravedigger"].name : room.phase === "day_knight" ? ROLE_INFO.knight.name : null, voteStage: meta.voteStage },
    me: { id: viewer.id, name: viewer.name, alive: viewer.alive, isModerator, role: viewer.role as RoleKey | null, team: viewer.team as TeamKey | null, roleInfo: viewer.role ? ROLE_INFO[viewer.role as RoleKey] : null, state },
    players: actual.map((p) => ({ id: p.id, name: p.name, seat: p.seat, alive: p.alive, role: isModerator || room.status === "finished" ? p.role : undefined, team: isModerator || room.status === "finished" ? p.team : undefined, state: isModerator ? runtimes.get(p.id)?.state : undefined })),
    moderator: isModerator ? { deck: meta.deck, allRoles: ALL_ROLES.map((key) => ({ key, ...ROLE_INFO[key] })), actions: moderatorActions } : null,
    privateInfo,
    turn: { eligible, submitted: Boolean(myAction || myVote), submittedTargetId: myAction?.targetId ?? myVote?.targetId ?? null, actionPayload: safePayload(myAction?.payload), progress: { submitted, required }, wolfTargetCount: meta.wolfDoubleRound === room.round ? 2 : 1 },
  };
}

export async function GET(request: Request) {
  const startedAt = Date.now();
  const requestId = requestIdFrom(request);
  const code = cleanCode(new URL(request.url).searchParams.get("code"));
  connectivityLog("BACKEND_RECEIVED", { roomId: code || null, actionType: "refresh", requestId, source: "backend" });
  let response: Response;
  try {
    await ensureSchema();
    if (code.length !== 6) response = apiError("Mã phòng không hợp lệ.");
    else {
      connectivityLog("VALIDATION_FINISHED", { roomId: code, actionType: "refresh", requestId, source: "backend" });
      response = Response.json(await serializeState(request, code), { headers: { "cache-control": "no-store, private" } });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Đã xảy ra lỗi.";
    connectivityLog("AUTH_ERROR", { roomId: code || null, actionType: "refresh", requestId, source: "backend", reason: message });
    response = apiError(message, 401);
  }
  return finalizeResponse(request, response, requestId, startedAt, "refresh", code || null);
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const requestId = requestIdFrom(request);
  let actionType: string | null = null;
  let roomId: string | null = null;
  let response: Response;
  connectivityLog("BACKEND_RECEIVED", { roomId, actionType, requestId, source: "backend" });
  try {
    await ensureSchema();
    const body = await request.json() as Record<string, unknown>;
    const op = typeof body.operation === "string" ? body.operation : "";
    actionType = op || null;
    roomId = cleanCode(body.code) || null;
    connectivityLog("VALIDATION_FINISHED", { roomId, actionType, requestId, source: "backend" });
    if (op === "create") {
      const name = cleanName(body.name);
      response = name.length < 2 ? apiError("Tên phải có ít nhất 2 ký tự.") : Response.json(await createRoom(name), { status: 201 });
    } else if (op === "join") {
      const name = cleanName(body.name);
      const code = cleanCode(body.code);
      roomId = code || null;
      response = name.length < 2 || code.length !== 6 ? apiError("Hãy nhập tên và mã phòng.") : Response.json(await joinRoom(name, code), { status: 201 });
    } else {
      if (op === "configure_deck") await configureDeck(request, body.deck);
      else if (op === "suggest_deck") { const actor = await currentPlayer(request); if (!actor) throw new Error("Phiên đã hết hạn."); const runtimes = await runtimeRows(actor.roomId); const count = (await roomPlayers(actor.roomId)).filter((p) => !runtimes.get(p.id)?.isModerator).length; await configureDeck(request, recommendedDeck(count)); }
      else if (op === "start") await startGame(request);
      else if (op === "action") await submitAction(request, body);
      else if (op === "vote") await submitVote(request, body.targetId);
      else if (op === "advance") await advancePhase(request, body.force === true);
      else if (op === "moderator_eliminate_muted") await moderatorEliminateMuted(request, body.targetId);
      else if (op === "moderator_reopen_action") await moderatorReopen(request, body.actorId);
      else if (op === "restart") await restartGame(request);
      else {
        response = apiError("Yêu cầu không hợp lệ.");
        return finalizeResponse(request, response, requestId, startedAt, actionType, roomId);
      }
      connectivityLog("DATABASE_WRITE_FINISHED", { roomId, actionType, requestId, source: "backend", elapsedMs: Math.max(0, Date.now() - startedAt) });
      response = Response.json({ ok: true }, { headers: { "cache-control": "no-store, private" } });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Đã xảy ra lỗi.";
    if (/phiên|đăng nhập|không thuộc phòng/i.test(message)) connectivityLog("AUTH_ERROR", { roomId, actionType, requestId, source: "backend", reason: message });
    response = apiError(message);
  }
  return finalizeResponse(request, response, requestId, startedAt, actionType, roomId);
}

export function OPTIONS(request: Request) {
  const startedAt = Date.now();
  const requestId = requestIdFrom(request);
  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;
  const response = origin && origin !== requestOrigin
    ? apiError("Origin không được phép.", 403)
    : new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "authorization, content-type, x-request-id",
          "access-control-max-age": "86400",
        },
      });
  return finalizeResponse(request, response, requestId, startedAt, "options", null);
}
