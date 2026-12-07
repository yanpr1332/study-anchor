import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { CANVAS_SESSION_COOKIE, createSjtuCanvasSessions } from "./sjtu-sessions";

const key = Buffer.alloc(32, 21), origin = "https://study.example.edu";
const request = (headers: Record<string, string>) =>
  new Request(origin + "/integrations/canvas/status", {headers});
const cookie = (header: string) => header.split(";")[0];

it("stores only keyed opaque credential indexes and isolates the browser and desktop channels", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const sessions = createSjtuCanvasSessions(db,key);
    const browser = sessions.issueBrowser("app:alice"), desktop = sessions.issueDesktop("app:alice");
    expect(browser.setCookie).toMatch(/^__Host-sa-canvas=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=900; Secure; HttpOnly; SameSite=Lax$/);
    const cookieLine = cookie(browser.setCookie);
    expect(sessions.authenticate(request({cookie:cookieLine}))).toEqual({
      channel:"browser", principal:{accountId:"app:alice",sessionId:browser.sessionId},
    });
    expect(sessions.authenticate(request({authorization:"Bearer " + desktop.bearer}))).toEqual({
      channel:"desktop", principal:{accountId:"app:alice",sessionId:desktop.sessionId},
    });
    expect(sessions.authenticate(request({authorization:"Bearer " + cookieLine.slice(CANVAS_SESSION_COOKIE.length + 1)}))).toBeNull();
    expect(sessions.authenticate(request({cookie:CANVAS_SESSION_COOKIE + "=" + desktop.bearer}))).toBeNull();
    expect(sessions.authenticate(request({cookie:cookieLine + "; " + cookieLine}))).toBeNull();
    expect(sessions.authenticate(request({cookie:cookieLine, authorization:"Bearer " + desktop.bearer}))).toBeNull();
    expect(sessions.authenticate(request({authorization:"Bearer for-another-service"}))).toBeNull();
    const stored = JSON.stringify(db.prepare("SELECT * FROM canvas_sessions_v1").all());
    expect(stored).not.toContain(desktop.bearer);
    expect(stored).not.toContain(cookieLine.slice(CANVAS_SESSION_COOKIE.length + 1));
    expect(sessions.clearBrowserCookie()).toContain("Max-Age=0");
    expect(() => sessions.issueBrowser(" invalid account ")).toThrow();
    expect(() => createSjtuCanvasSessions(db,Buffer.alloc(12))).toThrow();
  } finally { db.close(); }
});

it("expires, rotates and revokes only the intended principal; a changed key fails closed", () => {
  const db = new DatabaseSync(":memory:");
  let now = 1_800_000_000_000;
  try {
    const sessions = createSjtuCanvasSessions(db,key,()=>now);
    const browser = sessions.issueBrowser("app:alice");
    const old = sessions.issueDesktop("app:alice"),other = sessions.issueDesktop("app:other");
    const lookup = (bearer: string) => sessions.authenticate(request({authorization:"Bearer " + bearer}));
    expect(() => sessions.rotateDesktop("app:other",old.sessionId)).toThrow("No active");
    expect(() => sessions.rotateDesktop("app:alice",browser.sessionId)).toThrow("No active");
    expect(sessions.revoke("app:other",old.sessionId)).toBe(false);
    expect(lookup(old.bearer)?.principal.accountId).toBe("app:alice");
    const renewed = sessions.rotateDesktop("app:alice",old.sessionId);
    expect(lookup(old.bearer)).toBeNull();
    expect(lookup(renewed.bearer)?.principal.sessionId).toBe(renewed.sessionId);
    const reopened = createSjtuCanvasSessions(db,key,()=>now);
    expect(reopened.authenticate(request({authorization:"Bearer " + renewed.bearer}))?.channel).toBe("desktop");
    const wrongKey = createSjtuCanvasSessions(db,Buffer.alloc(32,8),()=>now);
    expect(wrongKey.authenticate(request({authorization:"Bearer " + renewed.bearer}))).toBeNull();
    now += 15 * 60 * 1000;
    expect(sessions.authenticate(request({cookie:cookie(browser.setCookie)}))).toBeNull();
    expect(sessions.purgeExpired()).toBe(1);
    expect(lookup(renewed.bearer)).not.toBeNull();
    expect(sessions.revokeAccount("app:alice")).toBe(1);
    expect(lookup(renewed.bearer)).toBeNull();
    expect(lookup(other.bearer)?.principal.accountId).toBe("app:other");
    now += 15 * 60 * 1000;
    expect(lookup(other.bearer)).toBeNull();
  } finally { db.close(); }
});

it("bounds the account's outstanding credentials and still supports a verified replacement",()=>{
  const db = new DatabaseSync(":memory:");
  try {
    const sessions = createSjtuCanvasSessions(db,key);
    const first = sessions.issueDesktop("app:alice");
    for(let i=0;i<11;i++)sessions.issueDesktop("app:alice");
    expect(()=>sessions.issueBrowser("app:alice")).toThrow("Too many");
    expect(sessions.rotateDesktop("app:alice",first.sessionId).bearer).not.toBe(first.bearer);
    expect(sessions.issueDesktop("app:other").bearer).toHaveLength(43);
  } finally {db.close();}
});
