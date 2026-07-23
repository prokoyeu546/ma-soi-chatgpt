/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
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

type RuntimeWithDatabase = typeof globalThis & {
  __MA_SOI_ENV__?: Env;
};

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    (globalThis as RuntimeWithDatabase).__MA_SOI_ENV__ = env;
    const url = new URL(request.url);
    const requestWithCloudflare = request as Request & { cf?: { colo?: string; country?: string } };
    const edgeColo = requestWithCloudflare.cf?.colo ?? null;
    const startedAt = Date.now();

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      const response = await handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
      return withSecurityHeaders(response);
    }

    if (url.pathname.startsWith("/api/")) {
      console.info("[MA_SOI_CONNECTIVITY]", JSON.stringify({
        event: "API_REQUEST_STARTED",
        roomId: url.searchParams.get("code"),
        phaseId: null,
        actorPlayerId: null,
        actionType: url.pathname,
        requestId: request.headers.get("x-request-id"),
        timestamp: new Date().toISOString(),
        source: "edge",
        edgeColo,
      }));
    }

    const response = await handler.fetch(request, env, ctx);
    if (url.pathname.startsWith("/api/")) {
      console.info("[MA_SOI_CONNECTIVITY]", JSON.stringify({
        event: "API_RESPONSE_RECEIVED",
        roomId: url.searchParams.get("code"),
        phaseId: null,
        actorPlayerId: null,
        actionType: url.pathname,
        requestId: request.headers.get("x-request-id"),
        timestamp: new Date().toISOString(),
        source: "edge",
        edgeColo,
        status: response.status,
        elapsedMs: Math.max(0, Date.now() - startedAt),
      }));
    }
    return withSecurityHeaders(response);
  },
};

function withSecurityHeaders(response: Response) {
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  headers.set("content-security-policy", "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: blob: https:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' https: wss:; media-src 'self' blob:; worker-src 'self' blob:; upgrade-insecure-requests; block-all-mixed-content");
  headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default worker;
