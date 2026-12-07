import {parseAIApprovalId} from "./ai-model";
import {parseAIProjectKnowledgeResponse} from "./ai-project-knowledge-model";
import {parseCreateTask,type CreateTaskInput,type TaskPriority} from "./local-model";
import {isAIProjectSourceType,type AIProjectSourceType} from "./ai-project-model";
export type ContextSourceType=AIProjectSourceType|"external-calendar-block"|"team-task-window";
export interface ContextSourceKey{sourceType:ContextSourceType;sourceId:string;}
export interface ContextSource extends ContextSourceKey{
  title:string;date:string|null;priority:"low"|"normal"|"high"|null;
  calendarTime?:{startMinute:number;durationMinutes:number};
  externalTime?:{start:string;end:string;allDay:boolean};
  teamCompleted?:boolean;
}
export interface ContextPrepareInput{projectId:string;sources:ContextSourceKey[];question:string;includeTaskCandidates?:boolean;singleRequest?:true;}
export function eligibleForSingleContext(type:ContextSourceType):boolean{
  return type==="task"||type==="manual-calendar-event"||type==="external-calendar-block"||type==="team-task-window";
}
export interface ContextCitation extends ContextSource{
  evidenceId:string;excerpt?:string;pageNumber?:number|null;documentRevision?:number;ordinal?:number;
}
export interface ContextTaskCandidate{candidateId:string;title:string;citationIds:string[];}
export interface ContextTaskCreateInput{
  projectId:string;candidateId:string;title:string;dueDate:string|null;priority:TaskPriority;
}
export interface ContextAccepted{
  status:"answered"|"insufficient_evidence";answer:string;citations:ContextCitation[];
  taskCandidates:ContextTaskCandidate[];
  providerModel:string;usage:{inputTokens:number|null;outputTokens:number|null};
}
const UNSAFE_TITLE=/[\x00-\x1f\x7f\u2028-\u202e\u2066-\u2069]/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function contextKey(source:ContextSourceKey):string{return source.sourceType+":"+source.sourceId;}
export function parseContextPrepare(input:unknown):ContextPrepareInput{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid project context request");
  const x=input as Record<string,unknown>;
  if(Object.keys(x).some(k=>!["projectId","question","sources","includeTaskCandidates","singleRequest"].includes(k))||
    (Object.hasOwn(x,"includeTaskCandidates")&&typeof x.includeTaskCandidates!=="boolean")||
    (Object.hasOwn(x,"singleRequest")&&x.singleRequest!==true)||
    typeof x.projectId!=="string"||!UUID.test(x.projectId)||
    typeof x.question!=="string"||!x.question.trim()||x.question.length>1500||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x.question)||
    !Array.isArray(x.sources)||x.sources.length<1||x.sources.length>6)
    throw Error("Choose 1–6 sources and a question of at most 1500 characters");
  const sources:ContextSourceKey[]=x.sources.map((raw:unknown)=>{
    if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid context source");
    const s=raw as Record<string,unknown>;
    if(Object.keys(s).sort().join(",")!=="sourceId,sourceType"||
      !(isAIProjectSourceType(s.sourceType)||(x.singleRequest===true&&
        (s.sourceType==="external-calendar-block"||s.sourceType==="team-task-window")))||
      typeof s.sourceId!=="string"||!UUID.test(s.sourceId))throw Error("Invalid context source");
    return {sourceType:s.sourceType,sourceId:s.sourceId.toLowerCase()};
  });
  if(new Set(sources.map(contextKey)).size!==sources.length)throw Error("Duplicate context source");
  if(x.singleRequest===true&&(x.includeTaskCandidates===true||sources.some(s=>!eligibleForSingleContext(s.sourceType))))
    throw Error("仅本次授权只支持个人任务、已选日历事项和主负责人为自己的小组任务，不生成任务候选。");
  if(sources.filter(x=>x.sourceType==="mail-body").length>2)
    throw Error("Choose at most 2 email bodies per analysis");
  if(sources.filter(x=>x.sourceType==="knowledge-document").length>3)
    throw Error("Choose at most 3 knowledge documents per analysis");
  const mailHeaderIds=new Set(sources.filter(x=>x.sourceType==="mail-header").map(x=>x.sourceId));
  if(sources.some(x=>x.sourceType==="mail-body"&&mailHeaderIds.has(x.sourceId)))
    throw Error("Choose either a mail header or its body, not both");
  return {projectId:x.projectId.toLowerCase(),question:x.question.trim(),sources,includeTaskCandidates:x.includeTaskCandidates===true,
    ...(x.singleRequest===true?{singleRequest:true as const}:{})};
}

export function parseContextTaskCreate(input:unknown):
  {projectId:string;candidateId:string;draft:Required<Pick<CreateTaskInput,"title"|"description"|"dueDate"|"priority">>}{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid project task confirmation");
  const x=input as Record<string,unknown>;
  if(Object.keys(x).sort().join(",")!=="candidateId,dueDate,priority,projectId,title"||
    typeof x.projectId!=="string"||!UUID.test(x.projectId)||
    typeof x.title!=="string"||UNSAFE_TITLE.test(x.title)||
    (x.dueDate!==null&&typeof x.dueDate!=="string")||
    (x.priority!=="low"&&x.priority!=="normal"&&x.priority!=="high"))
    throw Error("Invalid project task confirmation or task fields");
  return {projectId:x.projectId.toLowerCase(),candidateId:parseAIApprovalId(x.candidateId),
    draft:parseCreateTask({title:x.title,dueDate:x.dueDate,priority:x.priority})};
}

export function parseContextResponse(raw:unknown,evidenceIds:readonly string[],includeTaskCandidates:boolean):
  ReturnType<typeof parseAIProjectKnowledgeResponse>&{taskCandidates:Omit<ContextTaskCandidate,"candidateId">[]}{
  if(!includeTaskCandidates)
    return {...parseAIProjectKnowledgeResponse(raw,evidenceIds),taskCandidates:[]};
  if(typeof raw!=="string"||raw.length>9000)throw Error("Invalid project context result");
  const x=JSON.parse(raw) as unknown;
  if(!x||typeof x!=="object"||Array.isArray(x))throw Error("Invalid project context result");
  const response=x as Record<string,unknown>;
  if(Object.keys(response).sort().join(",")!=="answer,citations,status,taskCandidates")
    throw Error("Expected project context with structured task candidates");
  const parsed=parseAIProjectKnowledgeResponse(JSON.stringify({
    status:response.status,answer:response.answer,citations:response.citations,
  }),evidenceIds);
  if(!Array.isArray(response.taskCandidates)||response.taskCandidates.length>3||
    (parsed.status!=="answered"&&response.taskCandidates.length))
    throw Error("Invalid task candidate list");
  const seen=new Set<string>();
  const taskCandidates=response.taskCandidates.map((item:unknown)=>{
    if(!item||typeof item!=="object"||Array.isArray(item))throw Error("Invalid task candidate");
    const row=item as Record<string,unknown>;
    if(Object.keys(row).sort().join(",")!=="citations,title"||
      typeof row.title!=="string"||row.title.length>100||UNSAFE_TITLE.test(row.title)||
      !Array.isArray(row.citations)||row.citations.length<1||row.citations.length>3)
      throw Error("Invalid task candidate fields");
    const citations=row.citations as unknown[];
    const valid=citations.every((id):id is string=>typeof id==="string"&&parsed.citationIds.includes(id));
    if(!valid||new Set(citations).size!==citations.length)throw Error("Invalid task candidate citation");
    const title=parseCreateTask({title:row.title}).title;
    const key=title.normalize("NFKC").toLowerCase().replace(/\s+/g," ");
    if(seen.has(key))throw Error("Duplicate task candidate");
    seen.add(key);
    return {title,citationIds:citations as string[]};
  });
  return {...parsed,taskCandidates};
}
