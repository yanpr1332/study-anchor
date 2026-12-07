import {performance} from "node:perf_hooks";
import type {FocusGuardStartInput,FocusGuardStatus,FocusGuardListMode,FocusGuardRelease,FocusGuardReleaseReason}
  from "../shared/local-model";
import {parseTaskId} from "../shared/local-model";

/** Native operations are isolated behind a tiny interface, so migrations,
 * permission errors, headless CI, and OS hotkeys cannot trap users. */
export interface FocusWindowControl {
  isDestroyed():boolean;
  isFullScreen():boolean;
  isAlwaysOnTop():boolean;
  setFullScreen(value:boolean):void;
  setAlwaysOnTop(value:boolean):void;
  focus():void;
}
export type ForegroundAppProbe=()=>Promise<string|null>;
export interface FocusGuardPlatform {
  registerEmergencyShortcut(callback:()=>void):boolean;
  unregisterEmergencyShortcut():void;
}
const EXIT_SHORTCUT="CommandOrControl+Shift+F12";
const MAX_NAMES=20;
const PROBE_TIMEOUT_MS=3_000;
const BANNED_CONTROL=/[\u0000-\u001f\u007f]/;
export function parseFocusGuardStart(raw:unknown):FocusGuardStartInput {
  if(!raw||typeof raw!=="object"||Array.isArray(raw))
    throw Error("Invalid focus protection input");
  const r=raw as Record<string,unknown>;
  if(Object.keys(r).sort().join(",")!==
    "appNames,durationSeconds,listMode,mode,sessionId"||
    !Number.isSafeInteger(r.durationSeconds)||(r.durationSeconds as number)<1||
    (r.durationSeconds as number)>180*60||
    !["off","monitor","shield"].includes(r.mode as string)||
    !["block","allow"].includes(r.listMode as string)||
    !Array.isArray(r.appNames)||r.appNames.length>MAX_NAMES||
    r.appNames.some((n:unknown)=>typeof n!=="string"||n.length<1||
      n.length>80||BANNED_CONTROL.test(n)||/[\\/:]/.test(n)||n.trim()!==n)||
    new Set((r.appNames as string[]).map(x=>x.toLocaleLowerCase())).size!==r.appNames.length)
    throw Error("Invalid focus protection options");
  return {sessionId:parseTaskId(r.sessionId),
    durationSeconds:r.durationSeconds as number,
    mode:r.mode as FocusGuardStartInput["mode"],
    listMode:r.listMode as FocusGuardListMode,
    appNames:[...(r.appNames as string[])]};
}
export function isFocusDistraction(
  appName:string,names:readonly string[],mode:FocusGuardListMode,
):boolean{
  const actual=appName.trim().toLocaleLowerCase();
  if(!actual)return false;
  // Never classify the host application or common OS recovery facilities
  // as distracting, regardless of user lists. Monitoring is advisory only.
  if(["study anchor","finder","explorer","windowserver","loginwindow",
    "taskmgr","task manager","activity monitor","system settings",
    "system preferences","securityhealthsystray"].includes(actual))
    return false;
  const match=names.some(n=>n.toLocaleLowerCase()===actual);
  return mode==="block"?match:names.length>0&&!match;
}

/** Process-local lease, never persisted or resumed after app restart. Safe
 * release is idempotent and always happens on timeout, close or app quit. */
export class FocusGuardController {
  private current:FocusGuardStartInput|null=null;
  private owner:FocusWindowControl|null=null;
  private until=0;
  private expiresAt=0;
  private before:{full:boolean;top:boolean}|null=null;
  private timer:ReturnType<typeof setTimeout>|null=null;
  private poller:ReturnType<typeof setInterval>|null=null;
  private generation=0;
  private shortcutHeld=false;
  private elevated=false;
  private probeGeneration:number|null=null;
  private probeTimer:ReturnType<typeof setTimeout>|null=null;
  private monitor:FocusGuardStatus["monitor"]="idle";
  private foregroundApp:string|null=null;
  private distraction=false;
  private warning:string|null=null;
  private lastRelease:FocusGuardRelease|null=null;

  constructor(private readonly platform:FocusGuardPlatform,
    private readonly foreground:ForegroundAppProbe,
    private readonly clock:()=>number=()=>Date.now(),
    private readonly monotonic:()=>number=()=>performance.now()){}

  start(raw:unknown,owner:FocusWindowControl):FocusGuardStatus{
    const requested=parseFocusGuardStart(raw);
    if(requested.mode==="off")throw Error("Disabled protection cannot start");
    if(this.current)throw Error("Another focus protection session is active");
    if(owner.isDestroyed())throw Error("The focus window is no longer available");
    // Snapshot before acquiring the hotkey. A failing snapshot cannot leave it registered.
    const before=requested.mode==="shield"?{full:owner.isFullScreen(),top:owner.isAlwaysOnTop()}:null;
    const generation=++this.generation;
    if(!this.platform.registerEmergencyShortcut(()=>{
      if(this.generation===generation)this.stop("emergency");
    })){
      throw Error("Emergency exit shortcut is unavailable; protection was not enabled");
    }
    this.shortcutHeld=true;
    this.current=requested;this.owner=owner;this.before=before;
    this.lastRelease=null;
    this.monitor="checking";this.foregroundApp=null;this.distraction=false;
    this.warning=requested.mode==="shield"?"正在检测前台应用，尚未进入全屏。":null;
    this.until=this.monotonic()+requested.durationSeconds*1000;
    this.expiresAt=this.clock()+requested.durationSeconds*1000;
    this.timer=setTimeout(()=>this.stop("expired"),requested.durationSeconds*1000);
    this.poller=setInterval(()=>{void this.checkForeground();},4000);
    void this.checkForeground();
    return this.status();
  }

  async checkForeground():Promise<void>{
    if(!this.validateLease())return;
    if(this.monitor==="unavailable" || this.probeGeneration!==null)return;
    const generation=this.generation;
    this.probeGeneration=generation;
    this.probeTimer=setTimeout(()=>this.probeFailed(generation),PROBE_TIMEOUT_MS);
    try{
      const name=await this.foreground();
      if(generation!==this.generation||this.probeGeneration!==generation||!this.validateLease()||!this.current)return;
      if(!name?.trim()){
        this.probeFailed(generation);
        return;
      }
      this.monitor="available";this.foregroundApp=name.slice(0,80);
      this.distraction=isFocusDistraction(name,this.current.appNames,this.current.listMode);
      this.warning=this.distraction?"检测到偏离应用名单，仅提醒，不会阻断程序。":null;
      const owner=this.owner;
      if(this.current.mode==="shield"&&!this.elevated&&owner){
        // Can only change this app's own window after a healthy native observation.
        // Set the rollback flag before any operation that could partially succeed.
        this.elevated=true;
        owner.setFullScreen(true);
        owner.setAlwaysOnTop(true);
        owner.focus();
      }
    }catch{
      this.probeFailed(generation);
    }finally{
      if(this.probeGeneration===generation)this.clearProbe();
    }
  }

  private clearProbe():void{
    if(this.probeTimer)clearTimeout(this.probeTimer);
    this.probeTimer=null;this.probeGeneration=null;
  }

  private probeFailed(generation:number):void{
    if(!this.current||generation!==this.generation||this.probeGeneration!==generation)return;
    this.clearProbe();
    if(this.current.mode==="shield"){
      this.stop("unavailable");
      return;
    }
    this.monitor="unavailable";this.foregroundApp=null;this.distraction=false;
    this.warning="前台应用检测不可用。仅计时，不会阻断程序。";
  }

  private validateLease():boolean{
    if(!this.current)return false;
    if(!this.owner||this.owner.isDestroyed()){
      this.stop("window");return false;
    }
    if(this.monotonic()>=this.until||this.clock()>=this.expiresAt){
      this.stop("expired");return false;
    }
    return true;
  }

  status():FocusGuardStatus{
    this.validateLease();
    return {active:this.current!==null,
      mode:this.current?.mode??"off",
      endsAt:this.current?new Date(this.expiresAt).toISOString():null,
      monitor:this.current?this.monitor:"idle",
      foregroundApp:this.current?this.foregroundApp:null,
      distraction:this.current&&this.distraction||false,
      warning:this.current?this.warning:null,
      safeExitShortcut:EXIT_SHORTCUT,
      lastRelease:this.lastRelease?{...this.lastRelease}:null};
  }

  stop(reason:FocusGuardReleaseReason="manual"):FocusGuardStatus{
    if(reason==="manual"&&this.current&&(this.monotonic()>=this.until||this.clock()>=this.expiresAt))reason="expired";
    this.generation++;
    if(this.timer)clearTimeout(this.timer);
    if(this.poller)clearInterval(this.poller);
    this.timer=null;this.poller=null;this.clearProbe();
    const owner=this.owner,before=this.before,elevated=this.elevated;
    if(this.current){
      this.lastRelease={
        sessionId:this.current.sessionId,reason,
        at:new Date(reason==="expired"?Math.min(this.expiresAt,this.clock()):this.clock()).toISOString(),
      };
    }
    this.owner=null;this.current=null;this.before=null;this.elevated=false;
    this.until=0;this.expiresAt=0;
    this.monitor="idle";this.distraction=false;
    this.foregroundApp=null;this.warning=null;
    try{
      if(owner&&!owner.isDestroyed()&&before&&elevated){
        // Independent best-effort restoration even if one native call fails.
        try{owner.setAlwaysOnTop(before.top);}catch{/* OS may be closing */}
        try{owner.setFullScreen(before.full);}catch{/* OS may be closing */}
      }
    }finally{
      if(this.shortcutHeld){
        this.shortcutHeld=false;
        try{this.platform.unregisterEmergencyShortcut();}catch{/* App may be quitting */}
      }
    }
    return this.status();
  }

  close():void{this.stop("window");}
}
