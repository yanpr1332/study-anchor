import type {CanvasCalendarFixedEvent,CalendarDisplayEvent} from "../shared/canvas-calendar-model";
import {TASK_STATUS_LABELS,taskStatus,type LocalTask} from "../shared/local-model";
import type {KnowledgeDocument,KnowledgeSearchHit} from "../shared/knowledge-model";
import type {MailRecord} from "../shared/mail-model";
import {minuteString,type PlanBlock} from "../shared/planning-model";
import {GLOBAL_SEARCH_GROUPS,GLOBAL_SEARCH_LIMIT,normalizeGlobalSearch,parseGlobalSearchQuery,
  type GlobalSearchGroup,type GlobalSearchHit,type GlobalSearchResult,type GlobalSearchSection} from "../shared/global-search-model";

export type CanvasSearchScope={origin:string;accountId:number;courseIds:ReadonlySet<number>};
export interface GlobalSearchSources{
  tasks:()=>readonly LocalTask[];
  events:()=>readonly CalendarDisplayEvent[];
  plans:()=>readonly PlanBlock[];
  documents:()=>readonly KnowledgeDocument[];
  passages:(query:string)=>readonly KnowledgeSearchHit[];
  mail:(account:string)=>readonly MailRecord[];
  canvasScope:CanvasSearchScope|null;
  mailAccount:string|null;
}

export function taskVisible(task:LocalTask,scope:CanvasSearchScope|null):boolean{
  return task.visible&&(task.source===null||Boolean(scope&&task.source.instanceUrl===scope.origin&&
    task.source.accountId===scope.accountId&&scope.courseIds.has(task.source.courseId)));
}
function eventVisible(event:CalendarDisplayEvent,scope:CanvasSearchScope|null):boolean{
  if(event.source!=="canvas")return true;
  const e:CanvasCalendarFixedEvent=event;
  return e.visible&&!e.missing&&Boolean(scope&&e.instanceOrigin===scope.origin&&e.accountId===scope.accountId&&scope.courseIds.has(e.courseId));
}
function clip(value:string,limit=160):string{
  return value.replace(/[\x00-\x1f\x7f]/gu," ").slice(0,limit);
}
function score(query:string,title:string,body=""):number{
  const normalized=normalizeGlobalSearch(title), extra=normalizeGlobalSearch(body);
  if(normalized===query)return 4;
  if(normalized.startsWith(query))return 3;
  if(normalized.includes(query))return 2;
  if(query.split(" ").every(token=>normalized.includes(token)||extra.includes(token)))return 1;
  return 0;
}
type Ranked={hit:GlobalSearchHit;score:number};
function section(group:GlobalSearchGroup,load:()=>Ranked[]):GlobalSearchSection{
  try{
    const ranked=load().filter(row=>row.score>0).sort((a,b)=>b.score-a.score);
    return {group,status:"ready",hasMore:ranked.length>GLOBAL_SEARCH_LIMIT,
      hits:ranked.slice(0,GLOBAL_SEARCH_LIMIT).map(row=>row.hit)};
  }catch{
    // Isolate source failures. Never propagate private queries, titles or raw errors.
    return {group,status:"unavailable",hasMore:false,hits:[]};
  }
}
function time(day:string,start:number,duration:number):string{
  return start===0&&duration===1440?day+" · 全天":day+" · "+minuteString(start)+"–"+minuteString(start+duration);
}

/** Sources are synchronous cached reads. No network, filesystem traversal or new index. */
export function globalSearch(raw:unknown,sources:GlobalSearchSources):GlobalSearchResult{
  const query=parseGlobalSearchQuery(raw);
  let visible:LocalTask[]|null=null;
  function tasks():LocalTask[]{
    return visible??=(sources.tasks().filter(task=>taskVisible(task,sources.canvasScope)));
  }
  const loaders:Record<GlobalSearchGroup,()=>GlobalSearchSection>={
    tasks:()=>section("tasks",()=>tasks().map(task=>({
      score:score(query,task.title,task.description),
      // Search notes locally without showing the note contents in the popup.
      hit:{kind:"tasks",id:task.id,title:clip(task.title),day:task.dueDate,
        detail:[TASK_STATUS_LABELS[taskStatus(task)],task.dueDate??"未安排日期"].join(" · ")},
    }))),
    calendar:()=>section("calendar",()=>{
      const events:Ranked[]=sources.events().filter(e=>eventVisible(e,sources.canvasScope)).map(e=>({
        score:score(query,e.title),
        hit:{kind:"calendar",eventKind:e.source==="canvas"?"canvas":"fixed",
          id:e.id,day:e.day,title:clip(e.title),detail:time(e.day,e.startMinute,e.durationMinutes)},
      }));
      const plans=sources.plans();
      if(plans.length){
        const allowed=new Map(tasks().map(t=>[t.id,t]));
        for(const p of plans){
          const task=allowed.get(p.taskId);
          if(p.state==="applied"&&task)events.push({
            score:score(query,task.title),
            hit:{kind:"calendar",eventKind:"study",id:p.id,day:p.day,
              title:clip(task.title),detail:time(p.day,p.startMinute,p.durationMinutes)},
          });
        }
      }
      return events;
    }),
    knowledge:()=>section("knowledge",()=>{
      const docs=sources.documents();
      const byId=new Map(docs.map(doc=>[doc.id,doc]));
      const perDoc=new Map<string,Ranked>();
      for(const p of sources.passages(query)){
        const doc=byId.get(p.documentId);
        if(!doc||doc.revision!==p.documentRevision||perDoc.has(doc.id))continue;
        perDoc.set(doc.id,{score:Math.max(1,score(query,doc.title)),
          hit:{kind:"knowledge",id:doc.id,title:clip(doc.title),ordinal:p.ordinal,
            revision:doc.revision,detail:clip(p.excerpt)}});
      }
      for(const doc of docs){
        const weight=score(query,doc.title);
        if(weight&&!perDoc.has(doc.id))perDoc.set(doc.id,{score:weight,
          hit:{kind:"knowledge",id:doc.id,title:clip(doc.title),ordinal:null,revision:doc.revision,detail:null}});
      }
      return [...perDoc.values()];
    }),
    mail:()=>sources.mailAccount?section("mail",()=>sources.mail(sources.mailAccount!).filter(m=>
      m.account===sources.mailAccount).map(m=>({
        score:score(query,m.subject,m.from),
        hit:{kind:"mail",account:m.account,uidValidity:m.uidValidity,uid:m.uid,
          title:clip(m.subject),detail:clip(m.from)},
      }))):{group:"mail",status:"not-connected",hasMore:false,hits:[]},
  };
  return {sections:GLOBAL_SEARCH_GROUPS.map(group=>loaders[group]())};
}
