import type {AIProjectSourceType} from "./ai-project-model";
export type ContextSourceType=Exclude<AIProjectSourceType,"knowledge-document">;
export interface ContextSourceKey{sourceType:ContextSourceType;sourceId:string;}
export interface ContextSource extends ContextSourceKey{
  title:string;date:string|null;priority:"low"|"normal"|"high"|null;
}
export interface ContextPrepareInput{projectId:string;sources:ContextSourceKey[];question:string;}
export interface ContextCitation extends ContextSource{evidenceId:string;}
export interface ContextAccepted{
  status:"answered"|"insufficient_evidence";answer:string;citations:ContextCitation[];
  providerModel:string;usage:{inputTokens:number|null;outputTokens:number|null};
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function contextKey(source:ContextSourceKey):string{return source.sourceType+":"+source.sourceId;}
export function parseContextPrepare(input:unknown):ContextPrepareInput{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid project context request");
  const x=input as Record<string,unknown>;
  if(Object.keys(x).sort().join(",")!=="projectId,question,sources"||
    typeof x.projectId!=="string"||!UUID.test(x.projectId)||
    typeof x.question!=="string"||!x.question.trim()||x.question.length>1500||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x.question)||
    !Array.isArray(x.sources)||x.sources.length<1||x.sources.length>6)
    throw Error("Choose 1–6 sources and a question of at most 1500 characters");
  const sources:ContextSourceKey[]=x.sources.map((raw:unknown)=>{
    if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid context source");
    const s=raw as Record<string,unknown>;
    if(Object.keys(s).sort().join(",")!=="sourceId,sourceType"||
      (s.sourceType!=="task"&&s.sourceType!=="canvas-assignment"&&s.sourceType!=="mail-header")||
      typeof s.sourceId!=="string"||!UUID.test(s.sourceId))throw Error("Invalid context source");
    return {sourceType:s.sourceType,sourceId:s.sourceId.toLowerCase()};
  });
  if(new Set(sources.map(contextKey)).size!==sources.length)throw Error("Duplicate context source");
  return {projectId:x.projectId.toLowerCase(),question:x.question.trim(),sources};
}
