import {randomUUID} from "node:crypto";
import {parseQuickCapture,type QuickCaptureResult} from "../shared/quick-capture-model";
import type {LocalStore} from "./local-store";
import type {FixedCalendarStore} from "./fixed-calendar-store";
import type {KnowledgeStore} from "./knowledge-store";

type Stores={
  tasks:()=>Pick<LocalStore,"createTask">;
  calendar:()=>Pick<FixedCalendarStore,"create">;
  knowledge:()=>Pick<KnowledgeStore,"importText">;
};

/** Local write only; purpose-built storage methods retain normal overlap and input checks. */
export function quickCapture(raw:unknown,stores:Stores):QuickCaptureResult{
  const capture=parseQuickCapture(raw);
  if(capture.kind==="task"){
    const {kind,...task}=capture;
    return {kind,item:stores.tasks().createTask(task)};
  }
  if(capture.kind==="event"){
    const {kind,...event}=capture;
    return {kind,item:stores.calendar().create({...event,weeks:1})[0]};
  }
  // The canonical original is the local SQLite snapshot, not a path to read.
  // Identity is generated only in Main and cannot overwrite an existing import.
  const {document}=stores.knowledge().importText({
    sourcePath:"study-anchor-note:"+randomUUID(),title:capture.title,format:"text",text:capture.text,
  });
  const {id,title,revision}=document;
  return {kind:"note",item:{id,title,revision}};
}
