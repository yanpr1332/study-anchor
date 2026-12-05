import {afterEach,describe,expect,it,vi} from "vitest";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {quickCapture} from "./quick-capture";
import {LocalStore} from "./local-store";
import {FixedCalendarStore} from "./fixed-calendar-store";
import {KnowledgeStore} from "./knowledge-store";
import {auditKnowledgeSources,refreshAuditedKnowledgeSources} from "./knowledge-source-lifecycle";
import {globalSearch} from "./global-search";
import {isOwnedNoteSource,parseQuickCapture,quickCaptureMinute} from "../shared/quick-capture-model";

const day="2026-12-03";
const close:Array<()=>void>=[];
afterEach(()=>{while(close.length)close.pop()?.();});
function fixture(blocked=false,knowledgePath=":memory:"){
  const local=new LocalStore(":memory:");
  const calendar=new FixedCalendarStore(":memory:",
    ()=>blocked?[{day,startMinute:540,durationMinutes:60}]:[]);
  const knowledge=new KnowledgeStore(knowledgePath);
  close.push(()=>local.close(),()=>calendar.close(),()=>knowledge.close());
  const invoke=(input:unknown)=>quickCapture(input,{
    tasks:()=>local,calendar:()=>calendar,knowledge:()=>knowledge,
  });
  return {invoke,local,calendar,knowledge,closeKnowledge:()=>{close.pop()?.();}};
}

describe("DASH-05 quick capture",()=>{
  it("uses the existing local stores and keeps created items out of cloud enrollment",()=>{
    const f=fixture();
    const task=f.invoke({kind:"task",title:"准备校园分享",priority:"high",dueDate:day});
    const event=f.invoke({kind:"event",title:"排练",day,startMinute:540,durationMinutes:30});
    expect(task).toMatchObject({kind:"task",item:{source:null,visible:true}});
    expect(event).toMatchObject({kind:"event",item:{source:"manual",seriesId:null}});
    expect(f.local.listTasks()).toEqual([task.item]);
    expect(f.calendar.list()).toEqual([event.item]);
  });
  it("uses normal date and overlap validation without partial writes",()=>{
    const f=fixture(true);
    expect(()=>f.invoke({kind:"event",title:"Overlap",day,startMinute:550,durationMinutes:30})).toThrow("overlaps");
    expect(()=>f.invoke({kind:"event",title:"Cross midnight",day,startMinute:1430,durationMinutes:20})).toThrow();
    expect(()=>f.invoke({kind:"task",title:"Bad date",dueDate:"2026-02-31"})).toThrow();
    expect(f.calendar.list()).toEqual([]);
    expect(f.local.listTasks()).toEqual([]);
  });
  it("indexes a plain-text note; identity survives SQLite restart without an external file",()=>{
    const directory=mkdtempSync(join(tmpdir(),"study-anchor-capture-"));
    const path=join(directory,"knowledge.sqlite");
    close.push(()=>rmSync(directory,{recursive:true,force:true}));
    const f=fixture(false,path);
    const result=f.invoke({kind:"note",title:"今日笔记",text:"去找 chlorophyll 图示\n<p>plain text</p>"});
    const saved=f.knowledge.getDocument(result.item.id);
    expect(result).toEqual({kind:"note",item:{id:saved.id,title:"今日笔记",revision:1}});
    expect(saved).toMatchObject({sourceKind:"local-note",format:"text"});
    expect(isOwnedNoteSource(saved.sourcePath)).toBe(true);
    expect(f.knowledge.search("chlorophyll")[0]?.documentId).toBe(saved.id);
    const all=globalSearch("chlorophyll",{
      tasks:()=>f.local.listTasks(),events:()=>f.calendar.list(),plans:()=>[],
      documents:()=>f.knowledge.listDocuments(),passages:term=>f.knowledge.search(term),
      mail:()=>[],mailAccount:null,canvasScope:null,
    });
    expect(all.sections[2].hits[0]).toMatchObject({id:saved.id,kind:"knowledge"});
    expect(JSON.stringify(all)).not.toContain("study-anchor-note:");
    f.closeKnowledge();
    const reopened=new KnowledgeStore(path);
    try{expect(reopened.getDocument(saved.id)).toMatchObject({text:saved.text,sourceKind:"local-note"});}
    finally{reopened.close();}
  });
  it("edits only a current local note while keeping evidence and manual links intact",()=>{
    const f=fixture(),store=f.knowledge;
    const {item:{id}}=f.invoke({kind:"note",title:"原笔记",text:"chlorophyll absorbs light"});
    const {item:{id:otherId}}=f.invoke({kind:"note",title:"另一个概念",text:"ATP transfers energy"});
    const original=store.getDocument(id);
    const card=store.createCard({documentId:id,sourceOrdinal:0,question:"Pigment?",answer:"chlorophyll"});
    const a=store.createGraphNode({documentId:id,sourceOrdinal:0,expectedRevision:1,title:"Pigment",note:""});
    const b=store.createGraphNode({documentId:otherId,sourceOrdinal:0,expectedRevision:1,title:"Energy",note:""});
    const edge=store.createGraphEdge({sourceId:a.id,targetId:b.id,relation:"related",note:"keep"});
    const input={id,expectedRevision:1,title:"新笔记",text:"mitochondria release energy"};
    expect(store.editLocalNote(input)).toMatchObject({changed:true,document:{id,revision:2,title:"新笔记"}});
    expect(store.getDocument(id)).toMatchObject({sourcePath:original.sourcePath,importedAt:original.importedAt,
      sourceKind:"local-note",text:input.text});
    expect(store.search("chlorophyll")).toEqual([]);
    expect(store.search("mitochondria")[0]).toMatchObject({documentId:id,documentRevision:2,documentTitle:"新笔记"});
    expect(store.listCards()[0]).toMatchObject({id:card.id,needsReview:true,evidence:card.evidence});
    expect(store.graph().nodes.find(node=>node.id===a.id)).toMatchObject({needsReview:true,sourceRevision:1,evidence:a.evidence});
    expect(store.graph().edges).toEqual([edge]);
    expect(()=>store.editLocalNote({...input,text:"stale draft"})).toThrow("新版本");
    expect(store.getDocument(id).text).toBe(input.text);
  });
  it("versions title-only changes, treats normalized no-ops as unchanged, and rejects external or malformed edits",()=>{
    const f=fixture(),store=f.knowledge;
    const {item:{id}}=f.invoke({kind:"note",title:"First",text:"First line\nSecond line"});
    const original=store.getDocument(id);
    const input={id,expectedRevision:1,title:"New",text:" First line\r\nSecond line "};
    expect(store.editLocalNote({...input,title:" First "})).toMatchObject({changed:false,document:{revision:1}});
    expect(store.editLocalNote(input)).toMatchObject({changed:true,document:{revision:2,contentHash:original.contentHash}});
    expect(store.getPassage(id,0)).toMatchObject({revision:2,documentTitle:"New"});
    const imported=store.importText({sourcePath:"/other.txt",title:"Other",text:"File contents",format:"text"}).document;
    expect(()=>store.editLocalNote({...input,id:imported.id})).toThrow("仅可编辑");
    for(const bad of [{...input,expectedRevision:0},{...input,sourcePath:original.sourcePath},
      {...input,expectedRevision:2,text:"x".repeat(12001)},{...input,text:" "}])
      expect(()=>store.editLocalNote(bad)).toThrow();
    expect(store.getDocument(imported.id)).toMatchObject({revision:1,text:"File contents"});
    expect(store.getDocument(id).revision).toBe(2);
  });
  it("does not invoke disk readers for notes and cannot refresh them from renderer-supplied input",async()=>{
    const f=fixture();
    const a=f.invoke({kind:"note",title:"same",text:"first"});
    const b=f.invoke({kind:"note",title:"same",text:"first"});
    expect(a.item.id).not.toBe(b.item.id);
    const read=vi.fn(()=>{throw Error("no disk read");});
    const audited=await auditKnowledgeSources(f.knowledge,[a.item.id],read);
    expect(audited[0].status).toBe("local-note");
    const refreshed=await refreshAuditedKnowledgeSources(f.knowledge,
      [{documentId:a.item.id,expectedRevision:1,observedHash:"0".repeat(64)}],read);
    expect(refreshed.items[0]).toMatchObject({status:"failed"});
    expect(read).not.toHaveBeenCalled();
    expect(f.knowledge.getDocument(a.item.id).revision).toBe(1);
  });
  it("validates the whole request before opening a store; rejects provenance, paths and repeated events",()=>{
    const forbidden:unknown[]=[
      {kind:"event",title:"x",day,startMinute:600,durationMinutes:20,weeks:2},
      {kind:"note",title:"x",text:"y",sourcePath:"C:\\private.txt"},
      {kind:"task",title:"x",source:{accountId:1}},
      {kind:"note",title:"x",text:"\u0000secret"},
      {kind:"note",title:"x",text:"z".repeat(12001)}, {kind:"other"},null,
    ];
    const open=vi.fn(()=>{throw Error("store should never open");});
    for(const input of forbidden)
      expect(()=>quickCapture(input,{tasks:open,calendar:open,knowledge:open})).toThrow();
    expect(open).not.toHaveBeenCalled();
    expect(parseQuickCapture({kind:"task",title:"无日期"})).toMatchObject({dueDate:null});
    expect(quickCaptureMinute("08:05")).toBe(485);
    expect(()=>quickCaptureMinute("24:00")).toThrow();
  });
});
