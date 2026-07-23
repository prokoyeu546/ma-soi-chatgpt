import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable(
  "rooms",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull(),
    hostPlayerId: text("host_player_id"),
    status: text("status").notNull().default("lobby"),
    phase: text("phase").notNull().default("lobby"),
    round: integer("round").notNull().default(0),
    phaseVersion: integer("phase_version").notNull().default(0),
    pendingWolfTargetId: text("pending_wolf_target_id"),
    announcement: text("announcement").notNull().default("Phòng đã được tạo."),
    winner: text("winner"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [uniqueIndex("rooms_code_unique").on(table.code)]
);

export const players = sqliteTable(
  "players",
  {
    id: text("id").primaryKey(),
    roomId: text("room_id").notNull(),
    token: text("token").notNull(),
    name: text("name").notNull(),
    seat: integer("seat").notNull(),
    role: text("role"),
    team: text("team"),
    alive: integer("alive", { mode: "boolean" }).notNull().default(true),
    guardLastTargetId: text("guard_last_target_id"),
    witchHealAvailable: integer("witch_heal_available", { mode: "boolean" }).notNull().default(true),
    witchPoisonAvailable: integer("witch_poison_available", { mode: "boolean" }).notNull().default(true),
    joinedAt: text("joined_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("players_token_unique").on(table.token),
    uniqueIndex("players_room_seat_unique").on(table.roomId, table.seat),
    index("players_room_idx").on(table.roomId),
  ]
);

export const actions = sqliteTable(
  "actions",
  {
    id: text("id").primaryKey(),
    roomId: text("room_id").notNull(),
    round: integer("round").notNull(),
    phase: text("phase").notNull(),
    actorId: text("actor_id").notNull(),
    actionType: text("action_type").notNull(),
    targetId: text("target_id"),
    payload: text("payload"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("actions_turn_actor_unique").on(
      table.roomId,
      table.round,
      table.phase,
      table.actorId,
      table.actionType
    ),
    index("actions_turn_idx").on(table.roomId, table.round, table.phase),
  ]
);

export const votes = sqliteTable(
  "votes",
  {
    id: text("id").primaryKey(),
    roomId: text("room_id").notNull(),
    round: integer("round").notNull(),
    voterId: text("voter_id").notNull(),
    targetId: text("target_id").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("votes_turn_voter_unique").on(table.roomId, table.round, table.voterId),
    index("votes_turn_idx").on(table.roomId, table.round),
  ]
);
