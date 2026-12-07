import {afterEach,describe,expect,it,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {FocusGuardController,parseFocusGuardStart,isFocusDistraction,
  type FocusGuardPlatform,type FocusWindowControl} from "./focus-guard";

let exit:()=>void=()=>{};
let registrations=0,unregistrations=0;
let time=0;
class TestWindow implements FocusWindowControl{
  full=false;top=false;destroyed=false;fails=false;
  isDestroyed(){return this.destroyed;}
  isFullScreen(){return this.full;}
  isAlwaysOnTop(){return this.top;}
  setFullScreen(v:boolean){if(this.fails)throw Error("fullscreen unavailable");this.full=v;}
  setAlwaysOnTop(v:boolean){this.top=v;}
  focus(){}
}
function fixture(probe:()=>Promise<string|null>=async()=> "Safari",register=true){
  const platform:FocusGuardPlatform={
    registerEmergencyShortcut(callback){registrations++;exit=callback;return register;},
    unregisterEmergencyShortcut(){unregistrations++;},
  };
  const owner=new TestWindow();
  const guard=new FocusGuardController(platform,probe,()=>1_700_000_000_000+time,
    ()=>time);
  return {guard,owner};
}
const request=(mode:"monitor"|"shield"="shield")=>({
  sessionId:randomUUID(),durationSeconds:60,mode,
  listMode:"block" as const,appNames:["Safari"],
});
afterEach(()=>{vi.useRealTimers();time=0;exit=()=>{};registrations=0;unregistrations=0;});
describe("FOC-003/004 opt-in fail-open application guard",()=>{
  it("rejects arbitrary paths and malformed lists, never starts without explicit UI intent",()=>{
    const valid=request();
    for(const bad of [
      {...valid,appNames:["Safari","safari"]},{...valid,appNames:["C:/Apps/Chrome"]},{...valid,appNames:[""]},
      {...valid,appNames:["Safari\nSystem Events"]},
      {...valid,durationSeconds:10801},{...valid,durationSeconds:0},
      {...valid,mode:"root-kill"},{...valid,sourcePath:"/private"},
      {...valid,sessionId:"../../config"}, {...valid,listMode:"all"},
    ])expect(()=>parseFocusGuardStart(bad)).toThrow();
    expect(parseFocusGuardStart(valid)).toMatchObject(valid);
  });
  it("enables a reversible fullscreen focus window and supports emergency exit",async()=>{
    const {guard,owner}=fixture();
    owner.full=false;owner.top=false;
    const state=guard.start(request(),owner);
    expect(state).toMatchObject({active:true,mode:"shield"});
    expect(owner).toMatchObject({full:false,top:false});
    await Promise.resolve();
    expect(owner).toMatchObject({full:true,top:true});
    expect(guard.status()).toMatchObject({
      monitor:"available",distraction:true,foregroundApp:"Safari",
    });
    exit();
    expect(guard.status()).toMatchObject({active:false,monitor:"idle"});
    expect(owner).toMatchObject({full:false,top:false});
    guard.stop();
    expect(registrations).toBe(1);
    expect(unregistrations).toBeGreaterThanOrEqual(1);
  });
  it("will fail open on OS permission issues without claiming restrictions",async()=>{
    const {guard,owner}=fixture(async()=>null);
    guard.start(request("monitor"),owner);
    await guard.checkForeground();
    expect(guard.status()).toMatchObject({
      monitor:"unavailable",distraction:false,foregroundApp:null,
    });
    expect(owner).toMatchObject({full:false,top:false});
    guard.close();
  });
  it("expires automatically by monotonic clock, restoring prior window state",()=>{
    const {guard,owner}=fixture();
    owner.top=true;owner.full=true;
    guard.start(request(),owner);
    time=61_000;
    expect(guard.status().active).toBe(false);
    expect(owner).toMatchObject({top:true,full:true});
  });
  it("does not trap when native shortcut or fullscreen permissions fail",async()=>{
    const a=fixture(async()=>null,false);
    expect(()=>a.guard.start(request(),a.owner)).toThrow("Emergency");
    expect(a.owner.full).toBe(false);
    const b=fixture();
    b.owner.fails=true;
    b.guard.start(request(),b.owner);
    await Promise.resolve();
    expect(b.guard.status()).toMatchObject({active:false,lastRelease:{reason:"unavailable"}});
    expect(b.owner.top).toBe(false);
    expect(unregistrations).toBe(1);
  });
  it("advisory blacklist/allowlist excludes recovery facilities",()=>{
    expect(isFocusDistraction("Safari",["Safari"],"block")).toBe(true);
    expect(isFocusDistraction("Chrome",["Safari"],"allow")).toBe(true);
    expect(isFocusDistraction("Safari",["Safari"],"allow")).toBe(false);
    expect(isFocusDistraction("Task Manager",["Task Manager"],"block")).toBe(false);
    expect(isFocusDistraction("Finder",["Safari"],"allow")).toBe(false);
    expect(isFocusDistraction("",["Safari"],"allow")).toBe(false);
    expect(isFocusDistraction("Chrome",[],"allow")).toBe(false);
  });
  it("never leaks stale asynchronous foreground results to the next session",async()=>{
    const resolvers:Array<(name:string)=>void>=[];
    const probe=vi.fn(()=>new Promise<string>(r=>{resolvers.push(r);}));
    const {guard,owner}=fixture(probe);
    guard.start(request("monitor"),owner);
    guard.stop();
    guard.start(request("monitor"),owner);
    resolvers[0]("Safari"); // resolve OLD observation after a new lease starts
    await Promise.resolve();
    expect(guard.status().distraction).toBe(false);
    guard.close();
  });
  it("releases an elevated window if a later probe loses permission",async()=>{
    const probe=vi.fn<()=>Promise<string|null>>().mockResolvedValueOnce("Safari").mockResolvedValueOnce(null);
    const {guard,owner}=fixture(probe);
    const input=request();
    guard.start(input,owner);
    await Promise.resolve();
    expect(owner).toMatchObject({full:true,top:true});
    time=30_000;
    await guard.checkForeground();
    expect(guard.status()).toMatchObject({active:false,foregroundApp:null,lastRelease:{
      reason:"unavailable",sessionId:input.sessionId,at:new Date(1_700_000_030_000).toISOString(),
    }});
    expect(owner).toMatchObject({full:false,top:false});
    guard.stop();
    expect(guard.status().lastRelease?.reason).toBe("unavailable");
    expect(unregistrations).toBe(1);
  });
  it("never elevates when the initial probe is denied or hangs; does not stack probes",async()=>{
    vi.useFakeTimers();
    const deny=fixture(async()=>null);
    deny.guard.start(request(),deny.owner);
    await Promise.resolve();
    expect(deny.guard.status()).toMatchObject({active:false,lastRelease:{reason:"unavailable"}});
    expect(deny.owner).toMatchObject({full:false,top:false});
    const hanging=vi.fn(()=>new Promise<string>(()=>{}));
    const {guard,owner}=fixture(hanging);
    guard.start(request(),owner);
    void guard.checkForeground();
    await vi.advanceTimersByTimeAsync(3100);
    expect(hanging).toHaveBeenCalledTimes(1);
    expect(guard.status()).toMatchObject({active:false,lastRelease:{reason:"unavailable"}});
    expect(owner).toMatchObject({full:false,top:false});
  });
  it("releases on system events and window loss without reviving from a stale shortcut or probe",async()=>{
    const {guard,owner}=fixture();
    const first=request();
    guard.start(first,owner);
    await Promise.resolve();
    const staleExit=exit;
    time=12_000;
    guard.stop("system");
    expect(guard.status().lastRelease).toEqual({sessionId:first.sessionId,reason:"system",
      at:new Date(1_700_000_012_000).toISOString()});
    expect(owner.full).toBe(false);
    const next=request();
    guard.start(next,owner);
    staleExit();
    expect(guard.status().active).toBe(true);
    guard.close();
    await Promise.resolve();
    expect(guard.status()).toMatchObject({active:false,lastRelease:{sessionId:next.sessionId,reason:"window"}});
    expect(owner).toMatchObject({full:false,top:false});
    expect(unregistrations).toBe(2);
  });
});

describe("explicit native focus preview lease",()=>{
  const cfg=()=>({...request(),mode:"native",appNames:["steam"]});
  const platform:FocusGuardPlatform={
    registerEmergencyShortcut(callback){exit=callback;return true;},
    unregisterEmergencyShortcut(){},
  };
  it("never uses native controls without a configured backend and valid reviewed targets",()=>{
    const f=fixture();
    expect(()=>f.guard.start(cfg(),f.owner)).toThrow("未启用");
    expect(()=>parseFocusGuardStart({...cfg(),appNames:["explorer"]})).toThrow();
    expect(()=>parseFocusGuardStart({...cfg(),appNames:[]})).toThrow();
    expect(registrations).toBe(0);
  });
  it("limits native work to the approved targets and aborts the old operation on emergency stop",async()=>{
    let resolve!: (value:{kind:"interrupted";target:"steam"})=>void;
    const run=vi.fn((_targets:readonly string[],_deadline:number,_signal:AbortSignal)=>
      new Promise<{kind:"interrupted";target:"steam"}>(r=>{resolve=r;}));
    const guard=new FocusGuardController(platform,async()=>null,()=>1_700_000_000_000+time,()=>time,run);
    const owner=new TestWindow();
    expect(guard.start(cfg(),owner)).toMatchObject({nativePreviewAvailable:true,nativeState:"checking"});
    const [targets,deadline,signal]=run.mock.calls[0];
    expect(targets).toEqual(["steam"]);
    expect(deadline).toBe(1_700_000_003_000);
    expect(signal.aborted).toBe(false);
    exit();
    expect(signal.aborted).toBe(true);
    resolve({kind:"interrupted",target:"steam"});
    await Promise.resolve();
    expect(guard.status()).toMatchObject({active:false,foregroundApp:null,nativeState:"idle",lastRelease:{reason:"emergency"}});
    expect(owner.full).toBe(false);
  });
  it("reports the OS action and fails open if a later native call errors",async()=>{
    const run=vi.fn(async()=>({kind:"interrupted",target:"steam"} as const)).mockRejectedValueOnce(new Error("permission"));
    const guard=new FocusGuardController(platform,async()=>null,()=>1_700_000_000_000+time,()=>time,run);
    const owner=new TestWindow();
    guard.start(cfg(),owner);
    await Promise.resolve();
    expect(guard.status()).toMatchObject({active:false,nativeState:"idle",lastRelease:{reason:"unavailable"}});
    guard.start(cfg(),owner);
    await Promise.resolve();
    expect(guard.status()).toMatchObject({active:true,nativeState:"interrupted",foregroundApp:"Steam"});
    guard.close();
  });
});
