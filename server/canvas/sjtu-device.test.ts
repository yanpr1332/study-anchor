import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { CanvasDesktopPairing } from "../../src/main/connectors/canvas-pairing";
import { CANVAS_PAIR_ROOT, CANVAS_PAIR_TTL_MS } from "../../src/shared/canvas-pairing-model";
import { createSjtuCanvasDeviceRoutes } from "./sjtu-device";
import { createSjtuManagedCanvasHost } from "./sjtu-host";
import { CANVAS_READ_SCOPES } from "./sjtu-oauth";
import { createSjtuCanvasSessions } from "./sjtu-sessions";

const origin = "https://study.example.edu", root = origin + CANVAS_PAIR_ROOT;
const codeOnly = (setCookie: string) => setCookie.split(";")[0];
const fromDesktop = (path: string, data: object, headers: Record<string,string> = {}) =>
  new Request(root+path,{method:"POST",headers:{"content-type":"application/json",...headers},body:JSON.stringify(data)});
const approval = (code: string, cookie: string, source = origin) =>
  new Request(root+"confirm",{method:"POST",headers:{origin:source,"content-type":"application/x-www-form-urlencoded",cookie},
    body:new URLSearchParams({code})});

it("runs proof-bound Desktop pairing through the composed host without sharing the bearer with the browser",async()=>{
  const database = new DatabaseSync(":memory:"), sessionDatabase = new DatabaseSync(":memory:");
  try {
    const provider = vi.fn(async()=>{throw Error("No provider access during pairing");});
    const {handle,sessions}=createSjtuManagedCanvasHost({
      database,sessionDatabase,origin, sessionIndexKey:Buffer.alloc(32,10),
      vaultKeys:{indexingKey:Buffer.alloc(32,11),activeKeyId:"one",encryptionKeys:new Map([["one",Buffer.alloc(32,12)]])},
      approvedKey:{schoolApprovedScopedKey:true,clientId:"123",clientSecret:"fixture",scopes:CANVAS_READ_SCOPES,
        redirectUri:origin+"/integrations/canvas/callback"},
      allowRequest:async()=>true,fetcher:provider,
    });
    const approved=sessions.issueBrowser("account-1"), transport=vi.fn((url:string,init:RequestInit)=>handle(new Request(url,init)));
    const desktop=new CanvasDesktopPairing(origin,transport);
    const pairing=await desktop.begin();
    expect(Object.keys(pairing)).toEqual(["code","expiresAt"]);
    expect(transport.mock.calls[0][0]).toBe(root+"start");
    expect(transport.mock.calls[0][1]).toMatchObject({credentials:"omit",redirect:"error",cache:"no-store"});
    expect(desktop.approvalPage()).toBe(root+"approve");
    expect((await handle(new Request(desktop.approvalPage()))).status).toBe(401);
    const cookie=codeOnly(approved.setCookie);
    const form=await handle(new Request(desktop.approvalPage(),{headers:{cookie}}));
    expect(await form.text()).toContain("请勿输入邮件、聊天或他人提供的配对码");
    expect(form.headers.get("cache-control")).toBe("no-store");
    expect((await handle(approval(pairing.code,cookie,"https://other.example.edu"))).status).toBe(403);
    const confirmed=await handle(approval(pairing.code,cookie));
    expect(confirmed.status).toBe(200);
    expect(await confirmed.text()).not.toMatch(/bearer|sessionId|account-1/);
    const gateway=await desktop.claim();
    expect(await gateway?.connectedAccount()).toBeNull();
    const start=JSON.parse(String(transport.mock.calls[0][1].body));
    const issued=JSON.parse(String(transport.mock.calls[1][1].body));
    const authorization=new Headers(transport.mock.calls[2][1].headers).get("authorization");
    expect(start.challenge).toEqual(createHash("sha256").update(issued.proof).digest("base64url"));
    expect(sessions.authenticate(new Request(root,{headers:{authorization:authorization!}}))?.principal.accountId).toBe("account-1");
    expect((await handle(fromDesktop("claim",issued))).status).toBe(404);
    expect((await handle(approval(pairing.code,cookie))).status).toBe(400);
    expect(provider).not.toHaveBeenCalled();
  } finally {database.close();sessionDatabase.close();}
});

it("throttles repeated claims, rejects wrong proofs, browser API claims and revoked approvals",async()=>{
  const db=new DatabaseSync(":memory:");
  try {
    let time=1_800_000_000_000;
    const sessions=createSjtuCanvasSessions(db,Buffer.alloc(32,3),()=>time);
    const browser=sessions.issueBrowser("user");
    const cookie=codeOnly(browser.setCookie), handle=createSjtuCanvasDeviceRoutes(origin,sessions,async()=>true,()=>time);
    const proof=randomBytes(32).toString("base64url");
    const challenge=createHash("sha256").update(proof).digest("base64url");
    const pair=await (await handle(fromDesktop("start",{challenge}))).json() as {ticket:string;code:string};
    const claim={ticket:pair.ticket,proof};
    expect((await handle(fromDesktop("claim",claim,{origin}))).status).toBe(403);
    expect((await handle(fromDesktop("claim",claim,{cookie}))).status).toBe(403);
    expect((await handle(fromDesktop("claim",{...claim,proof:randomBytes(32).toString("base64url")}))).status).toBe(404);
    expect((await handle(fromDesktop("claim",claim))).status).toBe(202);
    expect((await handle(approval(pair.code,cookie))).status).toBe(200);
    expect((await handle(fromDesktop("claim",claim))).status).toBe(429);
    time+=3000;
    expect(sessions.revoke("user",browser.sessionId)).toBe(true);
    expect((await handle(fromDesktop("claim",claim))).status).toBe(401);
    expect((await handle(fromDesktop("claim",claim))).status).toBe(404);
    const second=await (await handle(fromDesktop("start",{challenge}))).json() as {ticket:string;code:string};
    time+=CANVAS_PAIR_TTL_MS;
    expect((await handle(fromDesktop("claim", {...claim,ticket:second.ticket}))).status).toBe(404);
    const newBrowser=sessions.issueBrowser("user");
    expect((await handle(approval(second.code,codeOnly(newBrowser.setCookie)))).status).toBe(400);
    expect(db.prepare("SELECT count(*) AS n FROM canvas_sessions_v1 WHERE channel='desktop'").get()?.n).toBe(0);
  } finally {db.close();}
});

it("bounds request bodies and validates the device proof without accepting extra fields",async()=>{
  const db=new DatabaseSync(":memory:");
  try {
    const sessions=createSjtuCanvasSessions(db,Buffer.alloc(32,3));
    const authorize=vi.fn(async()=>true);
    const handle=createSjtuCanvasDeviceRoutes(origin,sessions,authorize);
    const proof=randomBytes(32).toString("base64url");
    expect((await handle(fromDesktop("start",{challenge:proof,accountId:"not-trusted"}))).status).toBe(400);
    expect((await handle(fromDesktop("start",{challenge:"A".repeat(1048)}))).status).toBe(400);
    expect((await handle(new Request(root+"start"))).status).toBe(405);
    expect((await handle(new Request(root+"approve?code=CCFFFF-112233"))).status).toBe(404);
    authorize.mockResolvedValueOnce(false);
    expect((await handle(fromDesktop("start",{challenge:proof}))).status).toBe(429);
  } finally {db.close();}
});
