import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { FOCUS_EXPORT_LIMIT } from "../shared/focus-export";
import { exportFocusHistory } from "./focus-export";
import { LocalStore } from "./local-store";

it("exports more than the display history limit, preserving UTF-8 and distinguishing legacy dates", async () => {
  const root=mkdtempSync(join(tmpdir(),"sa-focus-export-"));
  const db=new LocalStore(":memory:");
  try {
    const time=Date.now()-1000;
    const end=new Date(time).toISOString(), start=new Date(time-60_000).toISOString();
    for(let i=0;i<500;i++){
      db.recordFocusSession({sessionId:randomUUID(),title:"早前记录 "+i,plannedMinutes:1,elapsedSeconds:60});
    }
    db.recordFocusSession({sessionId:randomUUID(),title:'本机笔记，“计时”',plannedMinutes:1,elapsedSeconds:60,startedAt:start,endedAt:end});
    expect(db.listFocusSessions()).toHaveLength(500);
    const history=db.listFocusSessionsForExport();
    expect(history).toHaveLength(501);
    const path=join(root,"focus.csv");
    expect(await exportFocusHistory(history,async()=>path)).toEqual({kind:"saved",count:501});
    const csv=readFileSync(path,"utf8");
    expect(csv.startsWith("\uFEFFtitle,started_at_utc,ended_at_utc,time_source,")).toBe(true);
    expect(csv).toContain('"本机笔记，“计时”","'+start+'","'+end+'",recorded,1,60,true,1');
    expect(csv).toContain(",estimated,1,60,true,1");
    expect(csv.trimEnd().split("\r\n")).toHaveLength(502);
    await expect(exportFocusHistory(history,async()=>path)).rejects.toMatchObject({code:"EEXIST"});
    expect(readFileSync(path,"utf8")).toBe(csv);
    expect(await exportFocusHistory(history,async()=>null)).toEqual({kind:"canceled"});
    const choose=vi.fn(async()=>path);
    expect(await exportFocusHistory([],choose)).toEqual({kind:"empty"});
    expect(await exportFocusHistory(Array.from({length:FOCUS_EXPORT_LIMIT+1},()=>history[0]),choose)).toEqual({kind:"too-many"});
    expect(choose).not.toHaveBeenCalled();
  }finally{
    db.close();
    rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});
