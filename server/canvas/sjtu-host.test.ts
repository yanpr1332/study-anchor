import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { ManagedCanvasGateway } from "../../src/main/connectors/canvas-gateway";
import { createSjtuManagedCanvasHost } from "./sjtu-host";
import { CANVAS_READ_SCOPES } from "./sjtu-oauth";

it("accepts a verified browser session and a separately minted Desktop bearer for the same application account", async () => {
  const database = new DatabaseSync(":memory:"), sessionDatabase = new DatabaseSync(":memory:");
  const origin = "https://study.example.edu", path = origin + "/integrations/canvas/";
  try {
    let allow = true;
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes("/login/oauth2/token"))
        return Response.json({user:{id:29}, token_type:"Bearer", expires_in:3600,
          access_token:"synthetic-provider-access", refresh_token:"synthetic-provider-refresh"});
      throw Error("Unexpected upstream access");
    });
    const options = {
      database, sessionDatabase, origin, fetcher, sessionIndexKey:Buffer.alloc(32,3),
      vaultKeys:{indexingKey:Buffer.alloc(32,4), activeKeyId:"first",
        encryptionKeys:new Map([["first",Buffer.alloc(32,5)]])},
      approvedKey:{schoolApprovedScopedKey:true as const, clientId:"123", clientSecret:"synthetic",
        redirectUri:path + "callback", scopes:CANVAS_READ_SCOPES},
      allowRequest:async()=>allow,
    };
    const {handle,sessions} = createSjtuManagedCanvasHost(options);
    const browser = sessions.issueBrowser("app:alice"), second = sessions.issueBrowser("app:alice");
    const desktop = sessions.issueDesktop("app:alice"), outsider = sessions.issueDesktop("app:bob");
    const desktopFor = (bearer: string) => new ManagedCanvasGateway(origin,bearer,(url,init)=>handle(new Request(url,init)));
    const send = (route: string, method = "GET", setCookie = browser.setCookie) =>
      handle(new Request(path + route,{method,headers:{cookie:setCookie.split(";")[0],origin}}));
    expect((await send("connect")).status).toBe(200);
    expect((await send("status")).status).toBe(401);
    const start = await send("begin","POST");
    expect(start.status).toBe(303);
    const state = new URL(start.headers.get("location")!).searchParams.get("state");
    const callback = "callback?state=" + state + "&code=synthetic";
    expect((await send(callback,"GET",second.setCookie)).headers.get("location")).toBe("/integrations/canvas/incomplete");
    expect(fetcher).not.toHaveBeenCalled();
    expect((await send(callback)).headers.get("location")).toBe("/integrations/canvas/complete");
    expect(await desktopFor(desktop.bearer).connectedAccount()).toBe(29);
    expect(await desktopFor(outsider.bearer).connectedAccount()).toBeNull();
    expect((await handle(new Request(path + "connect",{headers:{authorization:"Bearer " + desktop.bearer}}))).status).toBe(401);
    allow = false;
    await expect(desktopFor(desktop.bearer).connectedAccount()).rejects.toThrow("rate limit");
    allow = true;
    sessions.revoke("app:alice",desktop.sessionId);
    await expect(desktopFor(desktop.bearer).connectedAccount()).rejects.toThrow("invalid or expired");
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {sessionDatabase.close();database.close();}
});
