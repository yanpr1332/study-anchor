import {afterEach,describe,expect,it,vi} from "vitest";
import {selectNativeFocusTargets} from "../shared/focus-native-model";
import {createNativeFocusAdapter} from "./focus-native";

afterEach(()=>vi.unstubAllEnvs());
describe("native focus foreground adapters",()=>{
  it("never expands a whitelist beyond the opt-in launcher catalogue",()=>{
    expect(selectNativeFocusTargets("block",["steam"])).toEqual(["steam"]);
    expect(selectNativeFocusTargets("allow",["steam"])).toEqual(["epic"]);
    expect(()=>selectNativeFocusTargets("block",["Task Manager"])).toThrow();
    expect(()=>selectNativeFocusTargets("allow",["steam","epic"])).toThrow();
    expect(()=>selectNativeFocusTargets("block",[])).toThrow();
  });
  it("invokes only the system Windows helper with bounded targets, deadline and abort",async()=>{
    vi.stubEnv("SystemRoot","C:\\Windows");
    const run=vi.fn(async(_file:string,_args:string[],_options:unknown)=>({stdout:"steam\r\n"}));
    const native=createNativeFocusAdapter("win32",run,()=>10_000),signal=new AbortController().signal;
    expect(await native!(["steam"],12_000,signal)).toEqual({kind:"interrupted",target:"steam"});
    const [file,args,opts]=run.mock.calls[0];
    expect(file).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    expect(args).toEqual(["-NoLogo","-NoProfile","-NonInteractive","-Command",expect.any(String)]);
    expect(args[4]).toContain("ShowWindowAsync");
    expect(args[4]).not.toMatch(/Stop-Process|Set-AppLockerPolicy/);
    expect(opts).toMatchObject({windowsHide:true,signal,env:{
      STUDY_ANCHOR_FOCUS_LEASE_END:"12000",STUDY_ANCHOR_FOCUS_LEASE_TARGETS:"steam",
    }});
    await expect(native!(["epic"],12_000,signal)).rejects.toThrow("Unrecognized");
  });
  it("uses the macOS AppKit frontmost application and declines stale or unsupported calls",async()=>{
    let now=10_000;
    const run=vi.fn(async(_file:string,_args:string[],_options:unknown)=>({stdout:"clear\n"}));
    expect(createNativeFocusAdapter("linux",run)).toBeNull();
    const native=createNativeFocusAdapter("darwin",run,()=>now)!;
    const abort=new AbortController();
    expect(await native(["epic"],12_000,abort.signal)).toEqual({kind:"clear"});
    expect(run.mock.calls[0]).toMatchObject(["/usr/bin/osascript",
      ["-l","JavaScript","-e",expect.stringContaining("frontmostApplication"),"12000","epic"],
      {timeout:2500,signal:abort.signal}]);
    now=12_001;
    await expect(native(["epic"],12_000,abort.signal)).rejects.toThrow("lease");
    abort.abort();
    await expect(native(["epic"],13_000,abort.signal)).rejects.toThrow("lease");
    expect(run).toHaveBeenCalledTimes(1);
  });
});
