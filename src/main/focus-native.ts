import {execFile} from "node:child_process";
import {join, win32} from "node:path";
import {promisify} from "node:util";
import {NATIVE_FOCUS_TARGETS,type NativeFocusTarget} from "../shared/focus-native-model";
const exec=promisify(execFile);

export type NativeFocusResult = {kind:"clear"} | {kind:"interrupted"; target:NativeFocusTarget};
export type NativeFocusAdapter = (targets:readonly NativeFocusTarget[], deadline:number, signal:AbortSignal) => Promise<NativeFocusResult>;

const WINDOWS_SCRIPT=String.raw`
$ErrorActionPreference='Stop'
$deadline=[long]$env:STUDY_ANCHOR_FOCUS_LEASE_END
if([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $deadline){exit 4}
$enabled=$env:STUDY_ANCHOR_FOCUS_LEASE_TARGETS.Split(',')
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class StudyAnchorFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint id);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr handle, int style);
}
'@
$h=[StudyAnchorFocus]::GetForegroundWindow()
if($h -eq [IntPtr]::Zero){'clear';exit 0}
[uint32]$appPid=0
[void][StudyAnchorFocus]::GetWindowThreadProcessId($h,[ref]$appPid)
if($appPid -eq 0){'clear';exit 0}
$p=Get-Process -Id $appPid -ErrorAction SilentlyContinue
if($null -eq $p){'clear';exit 0}
$id=switch($p.ProcessName){
  'steam' {'steam'}
  'EpicGamesLauncher' {'epic'}
  default {''}
}
if(!$id -or $id -notin $enabled){'clear';exit 0}
$base=@([Environment]::GetEnvironmentVariable("ProgramFiles"),[Environment]::GetEnvironmentVariable("ProgramFiles(x86)")) | Where-Object {$_}
$relative=if($id -eq 'steam'){'Steam\steam.exe'}else{'Epic Games\Launcher\Portal\Binaries\Win64\EpicGamesLauncher.exe'}
$approved=$base | ForEach-Object {Join-Path $_ $relative}
if(!$p.Path){exit 3}
if($p.Path -notin $approved){'clear';exit 0}
if([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $deadline){exit 4}
[uint32]$currentPid=0
[void][StudyAnchorFocus]::GetWindowThreadProcessId($h,[ref]$currentPid)
if($currentPid -ne $appPid -or [StudyAnchorFocus]::GetForegroundWindow() -ne $h){'clear';exit 0}
# SW_MINIMIZE: no termination, no policy, no keyboard interception.
if(![StudyAnchorFocus]::ShowWindowAsync($h,6)){exit 3}
$id
`;

const MAC_SCRIPT=String.raw`
ObjC.import('AppKit')
function run(argv) {
  const deadline=Number(argv[0]), enabled=argv[1].split(',')
  if (!Number.isSafeInteger(deadline) || Date.now()>=deadline) throw Error('expired')
  const app=$.NSWorkspace.sharedWorkspace.frontmostApplication
  if (!app || app.isNil()) return 'clear'
  const id=ObjC.unwrap(app.bundleIdentifier)
  const bundle=app.bundleURL
  if(!bundle || bundle.isNil()) return 'clear'
  const path=ObjC.unwrap(bundle.path)
  let target=''
  if(id==='com.valvesoftware.steam' && path==='/Applications/Steam.app') target='steam'
  if(id==='com.epicgames.EpicGamesLauncher' && path==='/Applications/Epic Games Launcher.app') target='epic'
  if(!enabled.includes(target)) return 'clear'
  if(Date.now()>=deadline) throw Error('expired')
  const front=$.NSWorkspace.sharedWorkspace.frontmostApplication
  if(!front || front.isNil() || front.processIdentifier!==app.processIdentifier || !app.isActive) return 'clear'
  if(!app.hide) throw Error('could not hide')
  return target
}
`;

export function createNativeFocusAdapter(platform=process.platform,
  run:(file:string,args:string[],options:{timeout:number;maxBuffer:number;windowsHide?:boolean;env?:NodeJS.ProcessEnv;signal:AbortSignal})=>Promise<{stdout:string}> = exec,
  now=Date.now):NativeFocusAdapter|null {
  if(platform!=="win32"&&platform!=="darwin")return null;
  return async (targets,deadline,signal)=>{
    if(signal.aborted || !Number.isSafeInteger(deadline) || deadline<=now() ||
       targets.length===0 || targets.some(id=>!NATIVE_FOCUS_TARGETS.some(target=>target.id===id)))
      throw Error("Invalid native focus lease");
    const selected=targets.join(",");
    const common={timeout:2500,maxBuffer:2048,signal};
    let result:{stdout:string};
    if(platform==="win32"){
      const windows=process.env.SystemRoot;
      if(!windows||!win32.isAbsolute(windows)||windows.startsWith("\\\\"))throw Error("Windows directory unavailable");
      result=await run(win32.join(windows,"System32","WindowsPowerShell","v1.0","powershell.exe"),
        ["-NoLogo","-NoProfile","-NonInteractive","-Command",WINDOWS_SCRIPT],{
          ...common,windowsHide:true,env:{...process.env,
            STUDY_ANCHOR_FOCUS_LEASE_END:String(deadline),STUDY_ANCHOR_FOCUS_LEASE_TARGETS:selected},
        });
    }else{
      result=await run(join("/usr/bin","osascript"),["-l","JavaScript","-e",MAC_SCRIPT,String(deadline),selected],common);
    }
    if(signal.aborted||deadline<=now())throw Error("Expired native focus lease");
    const value=result.stdout.trim();
    if(value==="clear")return {kind:"clear"};
    const target=targets.find(id=>id===value);
    if(!target)throw Error("Unrecognized OS response");
    return {kind:"interrupted",target};
  };
}
