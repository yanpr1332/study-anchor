import { expect, it, vi } from "vitest";
import { createSjtuCanvasAccount } from "./sjtu-account";
import { createSjtuCanvasHandler } from "./sjtu-http";
import { CANVAS_READ_SCOPES, type CanvasGrant } from "./sjtu-oauth";

it("isolates the browser callback from desktop API requests and returns no Canvas credentials", async () => {
  const host = "https://study.example.edu", base = host + "/integrations/canvas/";
  const session = { accountId: "app-user", sessionId: "browser-session" };
  let grant: CanvasGrant | null = null;
  const fetcher = vi.fn(async () => Response.json({
    user: { id: 19 }, expires_in: 3600, token_type: "Bearer",
    access_token: "never-return-to-desktop", refresh_token: "never-return-this-either",
  }));
  const account = createSjtuCanvasAccount({
    schoolApprovedScopedKey: true, clientId: "123", clientSecret: "example",
    redirectUri: base + "callback", scopes: CANVAS_READ_SCOPES,
  }, {
    async load() { return grant; },
    async save(_id, value) { grant = value; },
    async clear() { grant = null; },
  }, fetcher);
  const handle = createSjtuCanvasHandler(host, account, async request => {
    const marker = request.headers.get("authorization");
    if (marker === "fixture-browser") return { channel: "browser", principal: session };
    if (marker === "fixture-desktop") return { channel: "desktop", principal: { ...session, sessionId: "desktop" } };
    return null;
  });
  const call = (route: string, auth = "fixture-browser", method = "GET", origin = host) =>
    handle(new Request(base + route, { method, headers: { authorization: auth, origin } }));
  expect((await call("status", "")).status).toBe(401);
  expect((await call("begin")).status).toBe(405);
  expect((await call("begin", "fixture-browser", "POST", "https://wrong.example")).status).toBe(403);
  expect((await call("begin", "fixture-desktop", "POST")).status).toBe(403);
  const begin = await call("begin", "fixture-browser", "POST");
  expect(begin.status).toBe(303);
  const state = new URL(begin.headers.get("location")!).searchParams.get("state");
  const callback = "callback?code=sensitive-code&state=" + state;
  expect((await call(callback, "fixture-desktop")).status).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
  const completed = await call(callback);
  expect(completed.status).toBe(303);
  expect(completed.headers.get("location")).toBe("/integrations/canvas/complete");
  expect(completed.headers.get("referrer-policy")).toBe("no-referrer");
  expect(await completed.text()).toBe("");
  const status = await call("status", "fixture-desktop");
  expect(status.headers.get("cache-control")).toBe("no-store");
  expect(await status.json()).toEqual({ connected: true, canvasUserId: 19 });
  expect((await call("assignments?courseId=1e2")).status).toBe(400);
  expect((await call("events?courseId=1&courseId=2&start=2026-11-01")).status).toBe(400);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect((await call(callback)).headers.get("location")).toBe("/integrations/canvas/incomplete");
});
