import { describe, expect, it, vi } from "vitest";
import { createSjtuCanvasAccount } from "../../../server/canvas/sjtu-account";
import { createSjtuCanvasHandler } from "../../../server/canvas/sjtu-http";
import { CANVAS_READ_SCOPES, type CanvasGrant } from "../../../server/canvas/sjtu-oauth";
import { ManagedCanvasGateway, SJTU_CANVAS } from "./canvas-gateway";
import { CanvasSyncService } from "./canvas-sync";
import { LocalStore } from "../local-store";

const host = "https://study.example.edu";
const base = host + "/integrations/canvas/";
const bearer = "fixture-only-bearer-value";
const user = { accountId: "student-a", sessionId: "browser" };
const auth = { authorization: "Bearer " + bearer };
function fixture() {
  let grant: CanvasGrant | null = null;
  const provider = vi.fn(async (url: string, init: RequestInit) => {
    if (new URL(url).pathname === "/login/oauth2/token") {
      return init.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({
        access_token: "canvas-opaque-access", refresh_token: "canvas-opaque-refresh",
        token_type: "Bearer", expires_in: 3600, user: { id: 19 },
      });
    }
    if (url.includes("/calendar_events")) return Response.json([{ id: 9, context_code: "course_1", title: "Session" }]);
    if (url.includes("/assignments")) return Response.json([{ id: 5, name: "Homework", html_url: SJTU_CANVAS + "/courses/1/assignments/5" }]);
    return Response.json([{ id: 1, name: "Chemistry", hidden: "irrelevant" }]);
  });
  const service = createSjtuCanvasAccount({
    schoolApprovedScopedKey: true, clientId: "321", clientSecret: "fixture", redirectUri: base + "callback",
    scopes: CANVAS_READ_SCOPES,
  }, {
    async load() { return grant; }, async save(_, value) { grant = value; }, async clear() { grant = null; },
  }, provider);
  const handle = createSjtuCanvasHandler(host, service, async request => {
    if (request.headers.get("authorization") === auth.authorization) {
      return { channel: "desktop", principal: { ...user, sessionId: "desktop" } };
    }
    if (request.headers.get("cookie") === "session=fixture") return { channel: "browser", principal: user };
    return null;
  });
  const transport = vi.fn((url: string, init: RequestInit) => handle(new Request(url, init)));
  const gateway = new ManagedCanvasGateway(host, bearer, transport);
  return { gateway, provider, transport, handle, swapUser() {
    if (grant) grant = { ...grant, canvasUserId: 55 };
  } };
}

describe("managed Canvas desktop gateway", () => {
  it("uses a credential-free browser handoff and reuses the existing Canvas read-source shape", async () => {
    const { gateway, provider, transport, handle } = fixture();
    expect(await gateway.connectedAccount()).toBeNull();
    expect(gateway.browserEntry()).toBe(base + "connect");
    const page = await handle(new Request(gateway.browserEntry(), { headers: { cookie: "session=fixture" } }));
    expect(await page.text()).toContain('method="post"');
    expect(provider).not.toHaveBeenCalled();
    const begin = await handle(new Request(base + "begin", {
      method: "POST", headers: { cookie: "session=fixture", origin: host },
    }));
    const location = new URL(begin.headers.get("location")!);
    expect(location.origin).toBe(SJTU_CANVAS);
    expect(location.href).not.toContain(bearer);
    const callback = await handle(new Request(base + "callback?code=synthetic&state=" + location.searchParams.get("state"), {
      headers: { cookie: "session=fixture" },
    }));
    expect(callback.headers.get("location")).toBe("/integrations/canvas/complete");
    expect(await gateway.connectedAccount()).toBe(19);
    const source = gateway.reader(19);
    expect(source.origin).toBe(SJTU_CANVAS);
    expect(await source.getCurrentUserId()).toBe(19);
    expect(await source.listCourses()).toEqual([{ id: 1, name: "Chemistry", courseCode: "" }]);
    expect((await source.listAssignments(1))[0]).toMatchObject({ id: 5, courseId: 1 });
    expect((await source.listCalendarEvents(1, "2026-11-01", "2026-12-01"))[0]).toMatchObject({ id: 9, courseId: 1 });
    // Exercise the actual local reconciliation using only the staged source.
    const store = new LocalStore(":memory:");
    try {
      const sync = new CanvasSyncService(store, async () => source);
      expect(await sync.sync()).toMatchObject({ connected: true, created: 1, failedCourses: 0 });
      expect(await sync.sync()).toMatchObject({ created: 0 });
      expect(store.listTasks()).toHaveLength(1);
      expect(store.listImportedCanvasAssignmentIds(SJTU_CANVAS, 19, 1)).toEqual([5]);
      expect(store.listImportedCanvasAssignmentIds(SJTU_CANVAS, 55, 1)).toEqual([]);
    } finally {
      store.close();
    }
    await gateway.disconnect(19);
    expect(await gateway.connectedAccount()).toBeNull();
    expect(transport.mock.calls.every(([u, init]) => new URL(u).origin === host && !u.includes(bearer) &&
      init.redirect === "error" && init.credentials === "omit")).toBe(true);
    expect(provider.mock.calls.slice(1).every(([, init]) => JSON.stringify(init.headers).includes("canvas-opaque-access")))
      .toBe(true);
    expect(JSON.stringify(provider.mock.calls)).not.toContain(bearer);
  });

  it("rejects cross-account reads and disconnect after an account replacement", async () => {
    const { gateway, provider, handle, swapUser } = fixture();
    const begin = await handle(new Request(base + "begin", {
      method: "POST", headers: { cookie: "session=fixture", origin: host },
    }));
    await handle(new Request(base + "callback?code=fixture&state=" + new URL(begin.headers.get("location")!).searchParams.get("state"),
      { headers: { cookie: "session=fixture" } }));
    const source = gateway.reader((await gateway.connectedAccount())!);
    swapUser();
    await expect(source.listCourses()).rejects.toThrow("invalid or expired");
    await expect(gateway.disconnect(19)).rejects.toThrow("invalid or expired");
    expect(provider).toHaveBeenCalledTimes(1);
    expect(await gateway.connectedAccount()).toBe(55);
  });

  it("rejects confidential or untrusted origin mistakes before requesting data", async () => {
    const fetcher = vi.fn(async (): Promise<Response> => Response.json([]));
    for (const url of ["http://study.example.edu", host + "/", "https://localhost", SJTU_CANVAS, host + "?x=1"]) {
      expect(() => new ManagedCanvasGateway(url, bearer, fetcher)).toThrow();
    }
    expect(() => new ManagedCanvasGateway(host, bearer + "\r\n", fetcher)).toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects invalid remote course bindings and external assignment links", async () => {
    const rows = { id: 2, courseId: 7, name: "Assignment", htmlUrl: "https://wrong.example/", dueAt: null, pointsPossible: null };
    const fetcher = vi.fn(async () => Response.json([rows]));
    const source = new ManagedCanvasGateway(host, bearer, fetcher).reader(19);
    await expect(source.listAssignments(8)).rejects.toThrow("无效数据");
    await expect(source.listAssignments(7)).rejects.toThrow("无效数据");
    await expect(source.listCalendarEvents(7, "2026-02-30", "2026-03-02")).rejects.toThrow("无效数据");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
