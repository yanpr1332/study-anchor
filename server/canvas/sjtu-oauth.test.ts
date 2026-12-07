import { describe, expect, it, vi } from "vitest";
import {
  CANVAS_READ_SCOPES, createSjtuCanvasOAuth, SJTU_CANVAS_ORIGIN, type ApprovedCanvasKey,
} from "./sjtu-oauth";

const approved: ApprovedCanvasKey = {
  schoolApprovedScopedKey: true,
  clientId: "12345678901234567890",
  clientSecret: "synthetic-server-secret",
  redirectUri: "https://staging.example.test/integrations/canvas/callback",
  scopes: CANVAS_READ_SCOPES,
};
const grantResponse = {
  user: { id: 19, name: "Do not retain" },
  token_type: "Bearer",
  access_token: "synthetic-access",
  refresh_token: "synthetic-refresh",
  expires_in: 3600,
};

function setup() {
  const network = vi.fn(async (_url: string, _init: RequestInit) => Response.json(grantResponse));
  let clock = 10_000;
  const oauth = createSjtuCanvasOAuth(approved, network, () => clock);
  const state = (session = "signed-in-session") => new URL(oauth.begin(session)).searchParams.get("state");
  const callback = (value: string | null) => approved.redirectUri + "?code=synthetic-code&state=" + value;
  return { network, oauth, state, callback, advance: (ms: number) => { clock += ms; } };
}

describe("SJTU Canvas confidential OAuth staging", () => {
  it.each([null, { ...approved, scopes: [] },
    { ...approved, scopes: [...CANVAS_READ_SCOPES, "url:POST|/api/v1/calendar_events"] },
    { ...approved, redirectUri: "http://staging.example.test/callback" },
    { ...approved, redirectUri: approved.redirectUri + "?next=other" },
    { ...approved, redirectUri: approved.redirectUri + "#" },
    { ...approved, redirectUri: "https://user@staging.example.test/callback" },
  ])("fails closed on unapproved scopes or callback (case %#)", (config) => {
    const { network } = setup();
    expect(() => createSjtuCanvasOAuth(config, network)).toThrow("not_configured");
    expect(network).not.toHaveBeenCalled();
  });

  it("starts at the institutional origin and requests exactly the three read scopes without secrets", () => {
    const { oauth, network } = setup();
    const url = new URL(oauth.begin("signed-in-session"));
    expect(url.origin + url.pathname).toBe(SJTU_CANVAS_ORIGIN + "/login/oauth2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: approved.clientId,
      response_type: "code",
      redirect_uri: approved.redirectUri,
      state: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      scope: CANVAS_READ_SCOPES.join(" "),
    });
    expect(url.href).not.toContain(approved.clientSecret);
    expect(network).not.toHaveBeenCalled();
  });

  it("binds valid state to the same authenticated session and exact registered callback, only once", async () => {
    const { oauth, network, state, callback } = setup();
    const value = state();
    const target = callback(value);
    await expect(oauth.complete("other-session", target)).rejects.toThrow("invalid_callback");
    await expect(oauth.complete("signed-in-session", target.replace("staging.example.test", "wrong.example.test")))
      .rejects.toThrow("invalid_callback");
    await expect(oauth.complete("signed-in-session", target.replace("/callback", "/other")))
      .rejects.toThrow("invalid_callback");
    await expect(oauth.complete("signed-in-session", target + "&code=duplicate")).rejects.toThrow("invalid_callback");
    expect(network).not.toHaveBeenCalled();
    const result = oauth.complete("signed-in-session", target);
    await expect(oauth.complete("signed-in-session", target)).rejects.toThrow("invalid_callback");
    await expect(result).resolves.toEqual({
      canvasUserId: 19, accessToken: "synthetic-access", refreshToken: "synthetic-refresh", expiresAt: 3_610_000,
    });
    expect(network).toHaveBeenCalledExactlyOnceWith(
      SJTU_CANVAS_ORIGIN + "/login/oauth2/token",
      expect.objectContaining({ method: "POST", redirect: "error", cache: "no-store" }),
    );
    expect(Object.fromEntries(network.mock.calls[0][1].body as URLSearchParams)).toEqual({
      client_id: approved.clientId, client_secret: approved.clientSecret,
      redirect_uri: approved.redirectUri, grant_type: "authorization_code", code: "synthetic-code",
    });
  });

  it("expires at five minutes and retires the previous state on a new start", async () => {
    const { oauth, network, state, callback, advance } = setup();
    const first = state();
    const second = state();
    await expect(oauth.complete("signed-in-session", callback(first))).rejects.toThrow("invalid_callback");
    advance(5 * 60_000);
    await expect(oauth.complete("signed-in-session", callback(second))).rejects.toThrow("invalid_callback");
    expect(network).not.toHaveBeenCalled();
  });

  it("caps pending sessions and frees expired slots", () => {
    const { oauth, state, advance } = setup();
    for (let i = 0; i < 256; i++) state("session-" + i);
    expect(() => oauth.begin("overflow")).toThrow("busy");
    advance(5 * 60_000);
    expect(() => oauth.begin("overflow")).not.toThrow();
  });

  it("consumes a denied state without forwarding provider errors or exchanging a code", async () => {
    const { oauth, network, state, callback } = setup();
    const value = state();
    await expect(oauth.complete("signed-in-session",
      approved.redirectUri + "?error=access_denied&error_description=private-marker&state=" + value))
      .rejects.toMatchObject({ message: "Canvas OAuth: denied" });
    await expect(oauth.complete("signed-in-session", callback(value))).rejects.toThrow("invalid_callback");
    expect(network).not.toHaveBeenCalled();
  });

  it("preserves the refresh grant when Canvas omits it, and rejects a changed account", async () => {
    const { oauth, network, state, callback } = setup();
    const grant = await oauth.complete("signed-in-session", callback(state()));
    const { refresh_token: _notReturned, ...rest } = grantResponse;
    network.mockResolvedValueOnce(Response.json({ ...rest, access_token: "next-access" }));
    await expect(oauth.refresh(grant)).resolves.toMatchObject({
      canvasUserId: 19, accessToken: "next-access", refreshToken: "synthetic-refresh",
    });
    expect(Object.fromEntries(network.mock.calls[1][1].body as URLSearchParams)).toEqual({
      client_id: approved.clientId, client_secret: approved.clientSecret,
      redirect_uri: approved.redirectUri, grant_type: "refresh_token", refresh_token: "synthetic-refresh",
    });
    network.mockResolvedValueOnce(Response.json({ ...rest, user: { id: 20 } }));
    await expect(oauth.refresh(grant)).rejects.toThrow("invalid_response");
  });

  it.each([
    { access_token: null }, { token_type: "unknown" }, { expires_in: 0 },
    { scope: "url:POST|/api/v1/calendar_events" }, { refresh_token: undefined },
    { user: { id: 0 } },
  ])("rejects malformed or overbroad token response (case %#)", async (override) => {
    const { oauth, network, state, callback } = setup();
    network.mockResolvedValueOnce(Response.json({ ...grantResponse, ...override }));
    await expect(oauth.complete("signed-in-session", callback(state()))).rejects.toThrow("invalid_response");
  });

  it("redacts network details and does not permit exchange retries with consumed state", async () => {
    const { oauth, network, state, callback } = setup();
    network.mockRejectedValueOnce(new Error("provider private marker"));
    const target = callback(state());
    await expect(oauth.complete("signed-in-session", target)).rejects.toMatchObject({
      message: "Canvas OAuth: unavailable",
    });
    await expect(oauth.complete("signed-in-session", target)).rejects.toThrow("invalid_callback");
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("distinguishes unauthorized and throttled provider responses without leaking their bodies", async () => {
    const { oauth, network, state, callback } = setup();
    network.mockResolvedValueOnce(new Response("private marker", { status: 401 }));
    await expect(oauth.complete("signed-in-session", callback(state()))).rejects.toThrow("authorization_expired");
    network.mockResolvedValueOnce(new Response("private marker", { status: 429 }));
    await expect(oauth.complete("signed-in-session", callback(state()))).rejects.toThrow("unavailable");
  });

  it("revokes only the app token with a header, discarding any web sign-out destination", async () => {
    const { oauth, network, state, callback } = setup();
    const grant = await oauth.complete("signed-in-session", callback(state()));
    network.mockResolvedValueOnce(Response.json({ forward_url: "https://irrelevant.example.test" }));
    await expect(oauth.revoke(grant)).resolves.toBeUndefined();
    expect(network.mock.calls[1]).toEqual([SJTU_CANVAS_ORIGIN + "/login/oauth2/token",
      expect.objectContaining({ method: "DELETE", redirect: "error", headers: {
        authorization: "Bearer synthetic-access",
      } }),
    ]);
  });
});
