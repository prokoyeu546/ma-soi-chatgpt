import { createRequestId } from "../../../lib/connectivity-log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const preferredRegion = "sin1";
export const maxDuration = 30;

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "authorization",
  "content-type",
  "x-request-id",
] as const;

const FORWARDED_RESPONSE_HEADERS = [
  "cache-control",
  "content-type",
  "server-timing",
  "x-request-id",
] as const;

function backendOrigin(): URL {
  const configured = process.env.GAME_BACKEND_ORIGIN?.trim();
  if (!configured) {
    throw new Error("GAME_BACKEND_ORIGIN chưa được cấu hình.");
  }

  const origin = new URL(configured);
  if (origin.protocol !== "https:") {
    throw new Error("GAME_BACKEND_ORIGIN phải sử dụng HTTPS.");
  }

  return origin;
}

async function proxy(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const requestId =
    request.headers.get("x-request-id")?.slice(0, 128) || createRequestId();

  try {
    const incomingUrl = new URL(request.url);
    const targetUrl = new URL("/api/game", backendOrigin());
    targetUrl.search = incomingUrl.search;

    const headers = new Headers();
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set("x-request-id", requestId);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

    let upstream: Response;
    try {
      upstream = await fetch(targetUrl, {
        method: request.method,
        headers,
        body:
          request.method === "GET" || request.method === "HEAD"
            ? undefined
            : await request.arrayBuffer(),
        cache: "no-store",
        redirect: "manual",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    const responseHeaders = new Headers();
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set("cache-control", "no-store, private");
    responseHeaders.set("x-request-id", requestId);
    responseHeaders.set(
      "server-timing",
      [
        upstream.headers.get("server-timing"),
        `vercel-proxy;dur=${Math.max(0, Date.now() - startedAt)}`,
      ]
        .filter(Boolean)
        .join(", "),
    );

    console.info(
      "[MA_SOI_PROXY]",
      JSON.stringify({
        event: "API_RESPONSE_RECEIVED",
        requestId,
        method: request.method,
        status: upstream.status,
        elapsedMs: Math.max(0, Date.now() - startedAt),
        region: process.env.VERCEL_REGION ?? null,
        timestamp: new Date().toISOString(),
      }),
    );

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    const timedOut =
      error instanceof DOMException && error.name === "AbortError";
    const message = timedOut
      ? "Backend phản hồi quá lâu. Vui lòng thử lại."
      : "Không thể kết nối backend của game.";

    console.error(
      "[MA_SOI_PROXY]",
      JSON.stringify({
        event: "API_REQUEST_FAILED",
        requestId,
        method: request.method,
        status: 502,
        elapsedMs: Math.max(0, Date.now() - startedAt),
        region: process.env.VERCEL_REGION ?? null,
        reason: error instanceof Error ? error.message : "unknown_error",
        timestamp: new Date().toISOString(),
      }),
    );

    return Response.json(
      { error: message, requestId },
      {
        status: timedOut ? 504 : 502,
        headers: {
          "cache-control": "no-store, private",
          "x-request-id": requestId,
        },
      },
    );
  }
}

export function GET(request: Request) {
  return proxy(request);
}

export function POST(request: Request) {
  return proxy(request);
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers":
        "authorization, content-type, x-request-id",
      "access-control-max-age": "86400",
    },
  });
}
