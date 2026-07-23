export type ConnectivityEvent =
  | "PAGE_LOAD_STARTED"
  | "API_REQUEST_STARTED"
  | "API_RESPONSE_RECEIVED"
  | "API_REQUEST_FAILED"
  | "BACKEND_RECEIVED"
  | "VALIDATION_FINISHED"
  | "DATABASE_WRITE_FINISHED"
  | "REALTIME_CONNECTING"
  | "REALTIME_CONNECTED"
  | "REALTIME_DISCONNECTED"
  | "REALTIME_RECONNECTING"
  | "WEBSOCKET_ERROR"
  | "AUTH_ERROR"
  | "UI_RENDERED";

export type ConnectivityLogFields = {
  roomId?: string | null;
  phaseId?: string | null;
  actorPlayerId?: string | null;
  actionType?: string | null;
  requestId?: string | null;
  source?: "client" | "backend" | "edge";
  status?: number;
  elapsedMs?: number;
  online?: boolean;
  reason?: string;
  edgeColo?: string | null;
};

export function createRequestId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function connectivityLog(event: ConnectivityEvent, fields: ConnectivityLogFields = {}) {
  console.info("[MA_SOI_CONNECTIVITY]", JSON.stringify({
    event,
    roomId: fields.roomId ?? null,
    phaseId: fields.phaseId ?? null,
    actorPlayerId: fields.actorPlayerId ?? null,
    actionType: fields.actionType ?? null,
    requestId: fields.requestId ?? null,
    timestamp: new Date().toISOString(),
    ...fields,
  }));
}
