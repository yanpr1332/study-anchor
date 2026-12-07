import { CanvasAccountError, type CanvasAppPrincipal, type createSjtuCanvasAccount } from "./sjtu-account";
import { CanvasOAuthError } from "./sjtu-oauth";

type AccountService = ReturnType<typeof createSjtuCanvasAccount>;
export type CanvasHttpAuth = {
  readonly channel: "browser" | "desktop";
  readonly principal: CanvasAppPrincipal;
};

const ROOT = "/integrations/canvas/";
const methods: ReadonlyMap<string, string> = new Map([
  ["connect", "GET"], ["complete", "GET"], ["incomplete", "GET"], ["begin", "POST"], ["callback", "GET"], ["status", "GET"], ["courses", "GET"],
  ["assignments", "GET"], ["events", "GET"], ["disconnect", "POST"],
]);
const headers = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};

const errorStatuses = {
  unauthenticated: 401, not_connected: 409, invalid_request: 400,
  account_mismatch: 409, busy: 429, permissions: 403, rate_limited: 429,
  unavailable: 502, not_configured: 503, invalid_callback: 400,
  denied: 403, authorization_expired: 409, invalid_response: 502,
} as const;

function fail(code: keyof typeof errorStatuses): Response {
  return Response.json({ error: code }, { headers, status: errorStatuses[code] });
}

/**
 * Mount behind the approved HTTPS host. authenticate() must validate real
 * browser session cookies or desktop bearer credentials and apply rate limits.
 * The host must cap body size; handlers do not consume bodies. Proxies must
 * not log callback query strings, request authorization or bodies.
 * Browser sign-in and the same-origin UI that POSTs /begin belong to the host.
 */
export function createSjtuCanvasHandler(
  hostOrigin: string,
  account: AccountService,
  authenticate: (request: Request) => Promise<CanvasHttpAuth | null>,
) {
  const origin = new URL(hostOrigin);
  if (origin.protocol !== "https:" || origin.origin !== hostOrigin || origin.port) {
    throw new Error("Canvas host must be a canonical HTTPS origin");
  }

  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.origin !== hostOrigin || !url.pathname.startsWith(ROOT)) return new Response(null, { status: 404, headers });
    const route = url.pathname.slice(ROOT.length);
    const method = methods.get(route);
    if (!method) return new Response(null, { status: 404, headers });
    if (request.method !== method) return new Response(null, { status: 405, headers: { ...headers, allow: method } });
    if (request.url.length > 8192) return fail("invalid_request");
    const names = route === "assignments" ? ["courseId", "canvasUserId"] :
      route === "events" ? ["courseId", "start", "end", "canvasUserId"] :
      route === "courses" || route === "disconnect" ? ["canvasUserId"] : [];
    if (route !== "callback" && (Array.from(url.searchParams.keys()).length !== names.length ||
      names.some(name => url.searchParams.getAll(name).length !== 1))) return fail("invalid_request");
    const rawCourse = url.searchParams.get("courseId");
    const rawUser = url.searchParams.get("canvasUserId");
    for (const id of [rawCourse, rawUser]) {
      if (id !== null && (!/^[1-9][0-9]{0,15}$/.test(id) || !Number.isSafeInteger(Number(id)))) {
        return fail("invalid_request");
      }
    }
    const expectedUserId = Number(rawUser);
    try {
      const auth = await authenticate(request);
      if (!auth || (auth.channel !== "browser" && auth.channel !== "desktop")) return fail("unauthenticated");
      const { principal } = auth;
      if (["callback", "begin", "connect", "complete", "incomplete"].includes(route) && auth.channel !== "browser") return fail("permissions");
      if (method === "POST" && auth.channel === "browser" &&
          request.headers.get("origin") !== hostOrigin) return fail("permissions");
      switch (route) {
        case "connect":
          return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<title>授权交大 Canvas</title><h1>授权交大 Canvas</h1>
<p>Study Anchor 只读取你可访问的课程、作业和日历。请确认浏览器与桌面端使用同一个 Study Anchor 账号。</p>
<form method="post" action="/integrations/canvas/begin"><button type="submit">前往交大 Canvas 授权</button></form></html>`,
          { headers: { ...headers, "content-type": "text/html; charset=utf-8",
            "content-security-policy": headers["content-security-policy"] + "; form-action 'self' https://oc.sjtu.edu.cn; base-uri 'none'" } });
        case "complete":
        case "incomplete": {
          const message = route === "complete" ? "交大 Canvas 授权已完成。请回到 Study Anchor 验证并同步。"
            : "没有完成 Canvas 授权。请回到 Study Anchor 并重新发起。";
          return new Response(message, { headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
        }
        case "begin": {
          const { authorizationUrl } = await account.begin(principal);
          return new Response(null, { status: 303, headers: { ...headers, location: authorizationUrl } });
        }
        case "callback":
          await account.complete(principal, request.url);
          // Replace the sensitive callback address with a clean URL.
          return new Response(null, { status: 303, headers: { ...headers, location: ROOT + "complete" } });
        case "status": return Response.json(await account.status(principal), { headers });
        case "courses": return Response.json(await account.courses(principal, expectedUserId), { headers });
        case "assignments":
          return Response.json(await account.assignments(principal, Number(rawCourse), expectedUserId), { headers });
        case "events":
          return Response.json(await account.events(principal, Number(rawCourse),
            url.searchParams.get("start")!, url.searchParams.get("end")!, expectedUserId), { headers });
        case "disconnect": return Response.json(await account.disconnect(principal, expectedUserId), { headers });
      }
    } catch (error) {
      if (route === "callback" && (error instanceof CanvasOAuthError || error instanceof CanvasAccountError)) {
        // No provider details, code or state in the redirect.
        return new Response(null, { status: 303, headers: { ...headers, location: ROOT + "incomplete" } });
      }
      if (error instanceof CanvasOAuthError || error instanceof CanvasAccountError) return fail(error.code);
      return fail("unavailable");
    }
    return new Response(null, { status: 404, headers });
  };
}
