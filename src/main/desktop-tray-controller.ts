import {DESKTOP_TRAY_SHORTCUT,isDesktopTrayCommand,
  type DesktopTrayCommand,type DesktopTrayStatus,type TrayAvailability} from "../shared/desktop-tray-model";

export type TrayHandle={destroy():void};
interface TrayHost{
  createTray:(choose:(command:DesktopTrayCommand)=>void,quit:()=>void)=>TrayHandle;
  register:(accelerator:string,open:()=>void)=>boolean;
  unregister:(accelerator:string)=>void;
  revealAndSignal:()=>void;
  quit:()=>void;
}
const INTENT_LIFETIME_MS=15_000;
export class DesktopTrayController {
  private tray:TrayHandle|null=null;
  private registered=false;
  private enabled=false;
  private pending:{command:DesktopTrayCommand;expiresAt:number}|null=null;
  constructor(private readonly supported:boolean,private readonly host:TrayHost,
    private readonly now=()=>Date.now()){}

  status():DesktopTrayStatus{
    const status=(ready:boolean):TrayAvailability=>!this.supported?"unsupported":
      !this.enabled?"off":ready?"active":"unavailable";
    return {enabled:this.enabled,tray:status(this.tray!==null),shortcut:status(this.registered)};
  }

  setEnabled(raw:unknown):DesktopTrayStatus{
    if(typeof raw!=="boolean")throw Error("Tray opt-in must be a boolean");
    if(!this.supported)return this.status();
    if(!raw){this.close();return this.status();}
    this.enabled=true;
    if(!this.tray){
      try{this.tray=this.host.createTray(command=>this.queue(command),()=>this.host.quit());}
      catch{/* The in-app panel remains available. */}
    }
    if(!this.registered){
      try{this.registered=this.host.register(DESKTOP_TRAY_SHORTCUT,()=>this.queue("panel"));}
      catch{/* Global shortcut collisions and platform policy can reject registration. */}
    }
    return this.status();
  }

  private queue(command:DesktopTrayCommand):void{
    if(!this.enabled||!isDesktopTrayCommand(command))return;
    this.pending={command,expiresAt:this.now()+INTENT_LIFETIME_MS};
    this.host.revealAndSignal();
  }

  take():DesktopTrayCommand|null{
    const latest=this.pending;this.pending=null;
    return this.enabled&&latest&&this.now()<latest.expiresAt?latest.command:null;
  }

  close():void{
    this.enabled=false;this.pending=null;
    const tray=this.tray;this.tray=null;
    try{tray?.destroy();}catch{/* Native tray may already have been reclaimed. */}
    if(this.registered){
      this.registered=false;
      try{this.host.unregister(DESKTOP_TRAY_SHORTCUT);}catch{/* Do not unregister other shortcuts. */}
    }
  }
}
