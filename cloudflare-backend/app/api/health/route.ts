import { getD1 } from "../../../db";
import { connectivityLog, createRequestId } from "../../../lib/connectivity-log";

type RequestWithCloudflare = Request & {
  cf?: { colo?: string; country?: string };
};

export async function GET(request: RequestWithCloudflare) {
  const startedAt = Date.now();
  const requestId = request.headers.get("x-request-id")?.slice(0, 128) || createRequestId();
  const edgeColo = request.cf?.colo ?? null;
  connectivityLog("BACKEND_RECEIVED", { actionType: "health", requestId, source: "backend", edgeColo });

  try {
    await getD1().prepare("SELECT 1 AS ok").first();
    const elapsedMs = Math.max(0, Date.now() - startedAt);
    connectivityLog("API_RESPONSE_RECEIVED", { actionType: "health", requestId, source: "backend", status: 200, elapsedMs, edgeColo });
    return Response.json({
      ok: true,
      timestamp: new Date().toISOString(),
      edge: { colo: edgeColo, country: request.cf?.country ?? null },
      database: { provider: "Cloudflare D1", reachable: true },
      elapsedMs,
      requestId,
    }, { headers: { "cache-control": "no-store", "x-request-id": requestId, "server-timing": `health;dur=${elapsedMs}` } });
  } catch {
    const elapsedMs = Math.max(0, Date.now() - startedAt);
    connectivityLog("API_REQUEST_FAILED", { actionType: "health", requestId, source: "backend", status: 503, elapsedMs, edgeColo, reason: "database_unreachable" });
    return Response.json({
      ok: false,
      timestamp: new Date().toISOString(),
      edge: { colo: edgeColo, country: request.cf?.country ?? null },
      database: { provider: "Cloudflare D1", reachable: false },
      elapsedMs,
      requestId,
    }, { status: 503, headers: { "cache-control": "no-store", "x-request-id": requestId, "server-timing": `health;dur=${elapsedMs}` } });
  }
}
