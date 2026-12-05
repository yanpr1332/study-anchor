import {personalDeadlineInstant} from "../shared/task-reminder-model";
import {describe,expect,it,vi} from "vitest";
import {DesktopReminderController} from "./desktop-reminder-controller";
import type {FixedReminderCandidate} from "../shared/fixed-reminder-model";

const item:FixedReminderCandidate={
  id:"test",title:"DO NOT SEND: Private appointment",day:"2026-11-11",startMinute:1140,minutes:15,
};
const initial="2026-11-11T18:44:50";
function fixture(supported=true,rows=[item]){
  let now=new Date(initial);
  let outcome:((phase:"failed"|"shown")=>void)|undefined;
  const dismiss=vi.fn();
  const showGeneric=vi.fn((report:typeof outcome)=>{outcome=report;return dismiss;});
  const candidates=vi.fn(()=>rows);
  const controller=new DesktopReminderController({isSupported:()=>supported,candidates,showGeneric},()=>now);
  return {controller,candidates,showGeneric,dismiss,set:(value:string)=>{now=new Date(value);},
    outcome:(phase:"failed"|"shown")=>outcome?.(phase)};
}

describe("opt-in fixed reminder delivery",()=>{
  it("ships off by default and never scans or delivers if unsupported",()=>{
    const a=fixture(),b=fixture(false);
    expect(a.controller.status()).toEqual({enabled:false,phase:"off"});
    a.controller.tick();
    expect(a.candidates).not.toHaveBeenCalled();
    expect(b.controller.setEnabled(true)).toEqual({enabled:false,phase:"unsupported"});
    b.controller.tick();
    expect(b.candidates).not.toHaveBeenCalled();
    expect(()=>a.controller.setEnabled("true")).toThrow("boolean");
  });

  it("delivers a generic message once when multiple newly due reminders cross the same tick",()=>{
    const f=fixture(true,[item,{...item,id:"test2"}]);
    const c=f.controller;
    expect(c.setEnabled(true)).toEqual({enabled:true,phase:"ready"});
    expect(f.showGeneric).not.toHaveBeenCalled();
    f.set("2026-11-11T18:45:05");c.tick();
    expect(f.candidates).toHaveBeenCalledWith("2026-11-11","2026-11-13");
    expect(f.showGeneric).toHaveBeenCalledTimes(1);
    expect(f.showGeneric).toHaveBeenCalledWith(expect.any(Function));
    f.outcome("shown");
    expect(c.status().phase).toBe("shown");
    f.set("2026-11-11T18:45:20");c.tick();c.tick();
    expect(f.showGeneric).toHaveBeenCalledTimes(1);
  });

  it("does not replay already-due items, missed reminders after sleep, or expired events",()=>{
    const a=fixture();
    a.set("2026-11-11T18:45:01");a.controller.setEnabled(true);a.controller.tick();
    a.set("2026-11-11T18:45:16");a.controller.tick();
    expect(a.showGeneric).not.toHaveBeenCalled();
    const b=fixture();
    b.controller.setEnabled(true);
    b.set("2026-11-11T18:50:00");b.controller.tick();
    b.set("2026-11-11T18:50:15");b.controller.tick();
    expect(b.showGeneric).not.toHaveBeenCalled();
    const c=fixture(true,[item]);
    c.set("2026-11-11T19:00:00");c.controller.setEnabled(true);
    c.set("2026-11-11T19:00:15");c.controller.tick();
    expect(c.showGeneric).not.toHaveBeenCalled();
  });

  it("distinguishes explicit failure from unconfirmed delivery and ignores callbacks after disabling",()=>{
    const f=fixture(),c=f.controller;
    c.setEnabled(true);
    f.set("2026-11-11T18:45:05");c.tick();
    expect(c.status().phase).toBe("sending");
    f.set("2026-11-11T18:45:16");
    expect(c.status().phase).toBe("unconfirmed");
    f.outcome("failed");
    expect(c.status().phase).toBe("failed");
    expect(c.setEnabled(false)).toEqual({enabled:false,phase:"off"});
    expect(f.dismiss).toHaveBeenCalledTimes(1);
    f.outcome("shown");
    expect(c.status().phase).toBe("off");
    c.setEnabled(true);c.tick();
    expect(c.status().phase).toBe("ready");
    expect(f.showGeneric).toHaveBeenCalledTimes(1);
  });

  it("keeps quiet-mode reminders in-app and resumes only for future arrivals",()=>{
    const f=fixture(true,[item,{...item,id:"future",startMinute:1141}]),c=f.controller;
    expect(c.setQuiet(true)).toEqual({enabled:false,phase:"off"});
    expect(c.setEnabled(true)).toEqual({enabled:true,phase:"muted"});
    f.set("2026-11-11T18:45:05");c.tick();
    expect(f.candidates).not.toHaveBeenCalled();
    expect(f.showGeneric).not.toHaveBeenCalled();
    expect(c.setQuiet(false)).toEqual({enabled:true,phase:"ready"});
    f.set("2026-11-11T18:45:15");c.tick();
    expect(f.showGeneric).not.toHaveBeenCalled();
    f.set("2026-11-11T18:45:50");c.tick();
    f.set("2026-11-11T18:46:01");c.tick();
    expect(f.showGeneric).toHaveBeenCalledTimes(1);
  });

  it("dismisses an outstanding popup on mute and ignores its late result",()=>{
    const f=fixture(),c=f.controller;
    c.setEnabled(true);
    f.set("2026-11-11T18:45:05");c.tick();
    expect(c.status().phase).toBe("sending");
    expect(c.setQuiet(true)).toEqual({enabled:true,phase:"muted"});
    expect(f.dismiss).toHaveBeenCalledTimes(1);
    f.outcome("shown");
    expect(c.status().phase).toBe("muted");
    expect(c.setQuiet(false)).toEqual({enabled:true,phase:"ready"});
    expect(()=>c.setQuiet(1)).toThrow("boolean");
    f.outcome("failed");
    expect(c.status().phase).toBe("ready");
  });

  it("keeps personal delivery separately opt-in, supports late-night minutes and skips muted arrivals",()=>{
    let now=new Date("2026-11-11T23:43:50");
    const fixed=fixture();
    const due=vi.fn(()=>[
      {day:"2026-11-11",startMinute:1439,minutes:15},
      {day:"2026-11-12",startMinute:1,minutes:15},
    ]);
    const show=vi.fn(()=>()=>{});
    const personal=new DesktopReminderController({isSupported:()=>true,candidates:due,
      showGeneric:show,resolveDeadline:personalDeadlineInstant},()=>now);
    fixed.controller.setEnabled(true);personal.tick();
    expect(due).not.toHaveBeenCalled();
    expect(personal.setEnabled(true).phase).toBe("ready");
    now=new Date("2026-11-11T23:44:02");personal.tick();
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith(expect.any(Function));
    expect(personal.setQuiet(true).phase).toBe("muted");
    now=new Date("2026-11-11T23:46:03");personal.tick();
    expect(due).toHaveBeenCalledTimes(1);
    personal.setQuiet(false);
    now=new Date("2026-11-11T23:46:15");personal.tick();
    expect(show).toHaveBeenCalledTimes(1);
    expect(fixed.controller.status().phase).toBe("ready");
  });

  it("surfaces calendar-read failure and keeps future reminders eligible",()=>{
    const f=fixture(),c=f.controller;
    c.setEnabled(true);
    f.candidates.mockImplementationOnce(()=>{throw Error("local read failed");});
    f.set("2026-11-11T18:44:55");c.tick();
    expect(c.status().phase).toBe("scan-failed");
    f.set("2026-11-11T18:45:05");c.tick();
    expect(f.showGeneric).toHaveBeenCalledTimes(1);
  });
});
