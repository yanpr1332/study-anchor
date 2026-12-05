import {fixedReminderStart,fixedReminderState,type FixedReminderCandidate} from "../shared/fixed-reminder-model";
import type {DesktopReminderStatus,DesktopReminderPhase} from "../shared/notification-center-model";
import {dayOffset} from "../shared/planning-model";

export const DESKTOP_REMINDER_POLL_MS=15_000;
const MAX_DELAY_MS=90_000;
const CONFIRMATION_MS=10_000;
export type DesktopReminderOutcome="shown"|"failed";
export type DesktopReminderCandidate=Pick<FixedReminderCandidate,"day"|"startMinute"|"minutes">;
interface ReminderHost {
  isSupported:()=>boolean;
  candidates:(first:string,last:string)=>readonly DesktopReminderCandidate[];
  resolveDeadline?:(day:string,minute:number)=>number|null;
  showGeneric:(report:(outcome:DesktopReminderOutcome)=>void)=>()=>void;
}
function localDay(now:Date):string {
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),
    String(now.getDate()).padStart(2,"0")].join("-");
}

/** Opt-in for a single run, no data sent to the OS except static generic text. */
export class DesktopReminderController {
  private enabled=false;
  private quiet=false;
  private scannedAt=0;
  private requestedAt=0;
  private phase:DesktopReminderPhase="ready";
  private attempt=0;
  private dismiss:(()=>void)|null=null;

  constructor(private readonly host:ReminderHost,private readonly now=()=>new Date()){}

  status():DesktopReminderStatus {
    let supported=false;
    try{supported=this.host.isSupported();}catch{/* Capability not available. */}
    const phase=!supported?"unsupported":!this.enabled?"off":this.quiet?"muted":
      this.phase==="sending"&&this.now().getTime()-this.requestedAt>=CONFIRMATION_MS?"unconfirmed":this.phase;
    return {enabled:supported&&this.enabled,phase};
  }

  setEnabled(raw:unknown):DesktopReminderStatus {
    if(typeof raw!=="boolean")throw Error("Desktop reminder opt-in must be a boolean");
    if(!raw){this.close();return this.status();}
    if(!this.enabled&&this.status().phase!=="unsupported"){
      this.enabled=true;
      this.phase="ready";
      this.scannedAt=this.now().getTime();
    }
    return this.status();
  }

  setQuiet(raw:unknown):DesktopReminderStatus {
    if(typeof raw!=="boolean")throw Error("Desktop reminder quiet mode must be a boolean");
    if(this.quiet!==raw){
      this.quiet=raw;
      this.attempt++;
      this.dismissCurrent();
      this.phase="ready";
      // Resume from now; quiet-mode reminders remain in the in-app feed.
      this.scannedAt=this.now().getTime();
    }
    return this.status();
  }

  tick():void {
    if(this.quiet||!this.enabled||this.status().phase==="unsupported")return;
    const now=this.now(),stamp=now.getTime(),last=this.scannedAt;
    if(!Number.isFinite(stamp)||stamp<=last)return;
    this.scannedAt=stamp;
    // Do not flood after sleep, app startup, or a large clock adjustment.
    if(stamp-last>MAX_DELAY_MS)return;
    const day=localDay(now);
    let due=false;
    try {
      due=this.host.candidates(day,dayOffset(day,2)).some(rule=>{
        const start=(this.host.resolveDeadline??fixedReminderStart)(rule.day,rule.startMinute);
        return start!==null&&start-rule.minutes*60_000>last&&
          fixedReminderState(start,rule.minutes,stamp)==="due";
      });
      if(this.phase==="scan-failed")this.phase="ready";
    }catch{
      this.phase="scan-failed";
      return;
    }
    if(!due)return;
    const attempt=++this.attempt;
    this.dismissCurrent();
    this.requestedAt=stamp;
    this.phase="sending";
    try {
      this.dismiss=this.host.showGeneric(outcome=>{
        if(this.enabled&&this.attempt===attempt)this.phase=outcome;
      });
    }catch{
      this.phase="failed";
    }
  }

  close():void {
    this.enabled=false;
    this.attempt++;
    this.phase="ready";
    this.dismissCurrent();
  }

  private dismissCurrent():void {
    const dismiss=this.dismiss;this.dismiss=null;
    try{dismiss?.();}catch{/* The native notification may already be gone. */}
  }
}
