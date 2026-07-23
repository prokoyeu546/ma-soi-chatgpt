import { createRequestId } from "../../../lib/connectivity-log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const preferredRegion = "sin1";
export const maxDuration = 30;

export async function GET(request: Request) {
  const startedAt = Date.now();
  const requestId =
    request.headers.get("x-request-id")?.slice(0, 128) || createRequestId();
  const configured = process.env.GAME_BACKEND_ORIGIN?.trim();

  if (!configured) {
    return Response.json(
      {
        ok: false,
        proxy: { provider: "Vercel", region: process.env.VERCEL_REGION ?? null },
        backend: { reachable: false, reason: "not_configured" },
        requestId,
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const origin = new URL(configured);
    if (origin.protocol !== "https:") throw new Error("invalid_protocol");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    let upstream: Response;
    try {
      upstream = await fetch(new URL("/api/health", origin), {
        headers: { "x-request-id": requestId },
        cache: "no-store",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    const backend = (await upstream.json()) as Record<string, unknown>;
    const elapsedMs = Math.max(0, Date.now() - startedAt);

    return Response.json(
      {
        ok: upstream.ok,
        timestamp: new Date().toISOString(),
        proxy: {
          provider: "Vercel",
          region: process.env.VERCEL_REGION ?? null,
          elapsedMs,
        },
        backend,
        requestId,
      },
      {
        status: upstream.ok ? 200 : 503,
        headers: {
          "cache-control": "no-store",
          "x-request-id": requestId,
          "server-timing": `health;dur=${elapsedMs}`,
        },
      },
    );
  } catch (error) {
    return Response.json(
      {
        ok: false,
        timestamp: new Date().toISOString(),
        proxy: { provider: "Vercel", region: process.env.VERCEL_REGION ?? null },
        backend: {
          reachable: false,
          reason:
            error instanceof DOMException && error.name === "AbortError"
              ? "timeout"
              : "connection_failed",
        },
        requestId,
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
