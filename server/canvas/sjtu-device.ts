import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  CANVAS_PAIR_CODE, CANVAS_PAIR_PROOF, CANVAS_PAIR_ROOT, CANVAS_PAIR_TICKET, CANVAS_PAIR_TTL_MS,
} from "../../src/shared/canvas-pairing-model";
import type { CanvasAppPrincipal } from "./sjtu-account";
import type { createSjtuCanvasSessions } from "./sjtu-sessions";

type Sessions = ReturnType<typeof createSjtuCanvasSessions>;
type Attempt = { challenge: string; code: string; expires: number; nextClaim: number; approved?: CanvasAppPrincipal };
const MAX_ATTEMPTS = 128;
const MIN_CLAIM_INTERVAL_MS = 3_000;
const baseHeaders = {
  "cache-control":"no-store", "referrer-policy":"no-referrer", "x-content-type-options":"nosniff",
  "content-security-policy":"default-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
};
function json(status: number, value: object): Response { return Response.json(value,{status,headers:baseHeaders}); }
function html(title: string, contents: string, status = 200): Response {
  return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${title}</title><h1>${title}</h1>${contents}</html>`,
    {status,headers:{...baseHeaders,"content-type":"text/html; charset=utf-8"}});
}
function limited(status = 429) {
  return new Response(null,{status,headers:{...baseHeaders,"retry-after":"3"}});
}

async function parseBody(request: Request, contentType: string, fields: readonly string[]) {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== contentType) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8",{fatal:true});
  let bytes = 0, text = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 1024) return null;
      text += decoder.decode(part.value,{stream:true});
    }
    text += decoder.decode();
    if (contentType === "application/x-www-form-urlencoded") {
      const params = new URLSearchParams(text);
      if ([...params.keys()].length !== fields.length || fields.some(k=>params.getAll(k).length!==1)) return null;
      return Object.fromEntries(params) as Record<string,unknown>;
    }
    const value:unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        Object.keys(value).sort().join(",") !== [...fields].sort().join(",")) return null;
    return value as Record<string,unknown>;
  } catch { return null; }
  finally { void reader.cancel().catch(()=>{}); }
}

/** A bounded local-device handoff to the approved host; no account IDs come from untrusted inputs. */
export function createSjtuCanvasDeviceRoutes(origin: string, sessions: Sessions,
  allowRequest: (request: Request) => Promise<boolean>, now = Date.now) {
  const pending = new Map<string,Attempt>();
  const codes = new Map<string,string>();
  const discard = (ticket: string, entry: Attempt) => { pending.delete(ticket); codes.delete(entry.code); };
  // Bound aggregate approval work independently of any proxy/per-IP facilities.
  let approvalWindow = 0, approvalCount = 0;
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (request.url.length > 512 || url.origin !== origin || url.search || !url.pathname.startsWith(CANVAS_PAIR_ROOT))
      return json(404,{error:"not_found"});
    const route = url.pathname.slice(CANVAS_PAIR_ROOT.length);
    const method = route === "approve" ? "GET" : ["start","claim","confirm"].includes(route) ? "POST" : null;
    if (!method) return json(404,{error:"not_found"});
    if (request.method !== method) return new Response(null,{status:405,headers:{...baseHeaders,allow:method}});
    try {
      if (!await allowRequest(request)) return limited();
      if (route === "approve" || route === "confirm") {
        const auth = sessions.authenticate(request);
        if (auth?.channel !== "browser") return html("请先登录 Study Anchor","<p>使用宿主提供的应用登录入口，然后重新打开配对页面。</p>",401);
        if (route === "approve") return html("确认配对这台桌面",
          `<p>仅输入你手边 Study Anchor 桌面刚显示的配对码。请勿输入邮件、聊天或他人提供的配对码。</p>
<p>确认后，这台桌面可在短时间内读取当前应用账号已授权的 Canvas 课程、作业和日历，或主动撤销连接；学校授权仍需另行确认。</p>
<form method="post" action="${CANVAS_PAIR_ROOT}confirm">
<label>桌面配对码 <input name="code" maxlength="13" autocomplete="off" spellcheck="false" required></label>
<button type="submit">确认是我手边的设备</button></form>`);
        if (request.headers.get("origin") !== origin) return json(403,{error:"origin"});
        const body = await parseBody(request,"application/x-www-form-urlencoded",["code"]);
        const raw = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
        const code = raw.length === 12 ? raw.slice(0,6) + "-" + raw.slice(6) : raw;
        const time = now();
        if (time - approvalWindow >= CANVAS_PAIR_TTL_MS) {approvalWindow=time;approvalCount=0;}
        if (++approvalCount > 128) return limited();
        const ticket = CANVAS_PAIR_CODE.test(code) ? codes.get(code) : undefined;
        const entry = ticket ? pending.get(ticket) : undefined;
        if (!entry || entry.approved || time >= entry.expires)
          return html("未确认配对","<p>配对码无效、已用过或已过期。请在桌面重新发起。</p>",400);
        // Authentication may have changed during body reading.
        const current = sessions.authenticate(request);
        if (current?.channel !== "browser" || current.principal.sessionId !== auth.principal.sessionId)
          return json(401,{error:"unauthenticated"});
        entry.approved = current.principal;
        return html("已确认桌面配对","<p>请回到桌面，点击验证。不要转发配对码或凭据。</p>");
      }
      // These native-client endpoints never accept ambient browser authentication.
      if (request.headers.has("cookie") || request.headers.has("authorization") ||
          request.headers.has("origin") || request.headers.has("sec-fetch-site"))
        return json(403,{error:"desktop_only"});
      if (route === "start") {
        const body = await parseBody(request,"application/json",["challenge"]);
        if (typeof body?.challenge !== "string" || !CANVAS_PAIR_PROOF.test(body.challenge))
          return json(400,{error:"invalid_request"});
        const time = now();
        for (const [id,entry] of pending) if (entry.expires <= time) discard(id,entry);
        if (pending.size >= MAX_ATTEMPTS) return limited();
        let code: string;
        do {
          const hex = randomBytes(6).toString("hex").toUpperCase();
          code = hex.slice(0,6) + "-" + hex.slice(6);
        } while (codes.has(code));
        const ticket = randomBytes(16).toString("hex"), expires = time + CANVAS_PAIR_TTL_MS;
        pending.set(ticket,{challenge:body.challenge,code,expires,nextClaim:time});
        codes.set(code,ticket);
        return json(201,{ticket,code,expiresAt:new Date(expires).toISOString()});
      }
      const body = await parseBody(request,"application/json",["proof","ticket"]);
      if (typeof body?.proof !== "string" || !CANVAS_PAIR_PROOF.test(body.proof) ||
          typeof body.ticket !== "string" || !CANVAS_PAIR_TICKET.test(body.ticket))
        return json(400,{error:"invalid_request"});
      const entry = pending.get(body.ticket), time = now();
      const digest = createHash("sha256").update(body.proof).digest("base64url");
      if (!entry || entry.expires <= time || !timingSafeEqual(Buffer.from(entry.challenge),Buffer.from(digest)))
        return json(404,{error:"invalid_or_expired"});
      if (time < entry.nextClaim) return limited();
      entry.nextClaim = time + MIN_CLAIM_INTERVAL_MS;
      if (!entry.approved) return json(202,{pending:true});
      // Spend the ticket before issuing, with no async gap between revoke-check and issue.
      discard(body.ticket,entry);
      if (!sessions.isBrowserActive(entry.approved)) return json(401,{error:"approval_expired"});
      const {bearer, expiresAt} = sessions.issueDesktop(entry.approved.accountId);
      return json(200,{bearer, expiresAt});
    } catch {
      return json(503,{error:"unavailable"});
    }
  };
}
