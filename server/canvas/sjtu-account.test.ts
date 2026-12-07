import { describe, expect, it, vi } from "vitest";
import { createSjtuCanvasAccount } from "./sjtu-account";
import { CANVAS_READ_SCOPES, SJTU_CANVAS_ORIGIN, type CanvasGrant } from "./sjtu-oauth";

const principal = { accountId: "learner-a", sessionId: "session-a" };
const otherSession = { ...principal, sessionId: "different-session" };
const otherAccount = { ...principal, accountId: "learner-b" };
const redirectUri = "https://study.example.edu/integrations/canvas/callback";
const tokenResponse = (id = 19) => Response.json({
  access_token: "opaque-access", refresh_token: "opaque-refresh",
  token_type: "Bearer", expires_in: 3600, user: { id, name: "Not a response field" },
});

function setup() {
  let time = 100_000;
  const storage = new Map<string, CanvasGrant>();
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const account = createSjtuCanvasAccount({
    schoolApprovedScopedKey: true, clientId: "123", clientSecret: "staged-example",
    redirectUri, scopes: [...CANVAS_READ_SCOPES],
  }, {
    async load(id) { return storage.get(id) ?? null; },
    async save(id, grant) { storage.set(id, grant); },
    async clear(id) { storage.delete(id); },
  }, fetcher, () => time);
  return { account, fetcher, storage, advance(ms: number) { time += ms; } };
}

async function callbackFor(account: ReturnType<typeof createSjtuCanvasAccount>,
  who = principal) {
  const { authorizationUrl } = await account.begin(who);
  const url = new URL(authorizationUrl);
  expect(url.origin).toBe(SJTU_CANVAS_ORIGIN);
  return redirectUri + "?code=staged-code&state=" + url.searchParams.get("state");
}

describe("confidential SJTU Canvas account bridge", () => {
  it("binds callback to both the app account and the initiating login session", async () => {
    const { account, fetcher } = setup();
    const callback = await callbackFor(account);
    await expect(account.complete(otherSession, callback)).rejects.toMatchObject({ code: "invalid_callback" });
    await expect(account.complete(otherAccount, callback)).rejects.toMatchObject({ code: "invalid_callback" });
    expect(fetcher).not.toHaveBeenCalled();

    fetcher.mockResolvedValueOnce(tokenResponse());
    expect(await account.complete(principal, callback)).toEqual({ connected: true, canvasUserId: 19 });
    expect(await account.status(otherAccount)).toEqual({ connected: false, canvasUserId: null });
    await expect(account.complete(principal, callback)).rejects.toMatchObject({ code: "invalid_callback" });
    await expect(account.status(null)).rejects.toMatchObject({ code: "unauthenticated" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("returns bounded provider data without reading the unscoped users API", async () => {
    const { account, fetcher } = setup();
    fetcher.mockResolvedValueOnce(tokenResponse());
    await account.complete(principal, await callbackFor(account));
    fetcher.mockResolvedValueOnce(Response.json([{ id: 7, name: "Course", secret: "omit" }]))
      .mockResolvedValueOnce(Response.json([{ id: 8, name: "Assignment", description: "omit" }]))
      .mockResolvedValueOnce(Response.json([{ id: 9, context_code: "course_7", title: "Event", description: "omit" }]));
    expect(await account.courses(principal)).toEqual([{ id: 7, name: "Course", courseCode: "" }]);
    expect((await account.assignments(principal, 7))[0]).toEqual({
      id: 8, courseId: 7, name: "Assignment", dueAt: null, htmlUrl: null, pointsPossible: null,
    });
    expect((await account.events(principal, 7, "2026-09-01", "2026-10-01"))[0]).toEqual({
      id: 9, courseId: 7, title: "Event", startAt: null, endAt: null, allDayDate: null,
    });
    expect(fetcher.mock.calls.slice(1).map(([url, init]) => [new URL(url).pathname, init.method, init.redirect]))
      .toEqual([["/api/v1/courses", "GET", "error"],
        ["/api/v1/courses/7/assignments", "GET", "error"], ["/api/v1/calendar_events", "GET", "error"]]);
  });

  it("rejects invalid inputs before touching the grant and denies off-scope pagination", async () => {
    const { account, fetcher, advance } = setup();
    fetcher.mockResolvedValueOnce(tokenResponse());
    await account.complete(principal, await callbackFor(account));
    advance(4_000_000);
    await expect(account.events(principal, 7, "2026-02-30", "2026-03-05"))
      .rejects.toMatchObject({ code: "invalid_request" });
    await expect(account.assignments(principal, "../")).rejects.toMatchObject({ code: "invalid_request" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(Response.json([], {
      headers: { link: '<https://oc.sjtu.edu.cn/api/v1/users/self>; rel="next"' },
    }));
    await expect(account.courses(principal)).rejects.toMatchObject({ code: "unavailable" });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("refreshes once on unexpected 401, stores the rotated grant and never switches campus identity", async () => {
    const { account, fetcher, storage } = setup();
    fetcher.mockResolvedValueOnce(tokenResponse());
    await account.complete(principal, await callbackFor(account));
    fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({
        access_token: "rotated-access", refresh_token: "rotated-refresh", token_type: "Bearer",
        expires_in: 3600, user: { id: 19 },
      })).mockResolvedValueOnce(Response.json([]));
    await expect(account.courses(principal)).resolves.toEqual([]);
    expect(storage.get(principal.accountId)?.refreshToken).toBe("rotated-refresh");
    expect(fetcher.mock.calls[3][1].headers).toMatchObject({ Authorization: "Bearer rotated-access" });

    fetcher.mockResolvedValueOnce(tokenResponse(23)).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(account.complete(principal, await callbackFor(account)))
      .rejects.toMatchObject({ code: "account_mismatch" });
    expect(storage.get(principal.accountId)?.canvasUserId).toBe(19);
  });

  it("cancels pending browser authorization from any authenticated session of that account", async () => {
    const { account, fetcher } = setup();
    const callback = await callbackFor(account);
    expect(await account.disconnect(otherSession)).toEqual({ disconnected: true });
    await expect(account.complete(principal, callback)).rejects.toMatchObject({ code: "invalid_callback" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not clear credentials on transient revoke errors and clears after successful retry", async () => {
    const { account, fetcher } = setup();
    fetcher.mockResolvedValueOnce(tokenResponse());
    await account.complete(principal, await callbackFor(account));
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(account.disconnect(principal)).rejects.toMatchObject({ code: "unavailable" });
    expect((await account.status(principal)).connected).toBe(true);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(account.disconnect(principal)).resolves.toEqual({ disconnected: true });
    expect((await account.status(principal)).connected).toBe(false);
  });

  it("serializes operations on the same account while isolating other accounts", async () => {
    const { account, fetcher } = setup();
    fetcher.mockResolvedValueOnce(tokenResponse());
    await account.complete(principal, await callbackFor(account));
    let resolve!: (response: Response) => void;
    fetcher.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    const pendingRead = account.courses(principal);
    await expect(account.disconnect(otherSession)).rejects.toMatchObject({ code: "busy" });
    expect((await account.status(otherAccount)).connected).toBe(false);
    resolve(Response.json([]));
    await expect(pendingRead).resolves.toEqual([]);
  });
});
