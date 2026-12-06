import {createHash} from "node:crypto";
import {requireKnowledgeId} from "../shared/knowledge-model";
import {knowledgeShareAudience,knowledgeShareKind} from "../shared/team-knowledge";
import {COLLECTION_MIN_ENTRIES,COLLECTION_MAX_ENTRIES,COLLECTION_TITLE_LIMIT,COLLECTION_EXCERPT_LIMIT,
  type CollectionPreview} from "../shared/team-knowledge-collections";
import {prepareTeamKnowledgePreview,type KnowledgePreviewSource} from "./team-knowledge-preview";

export function prepareCollection(input:unknown,workspaceInput:unknown,userInput:unknown,
  local:KnowledgePreviewSource):CollectionPreview{
  const workspace=requireKnowledgeId(workspaceInput).toLowerCase(),user=requireKnowledgeId(userInput).toLowerCase();
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("无效的知识集合。");
  const x=input as Record<string,unknown>;
  if(Object.keys(x).sort().join(",")!=="audience,sources,title"||typeof x.title!=="string"||
    x.title.length>COLLECTION_TITLE_LIMIT*2||!Array.isArray(x.sources)||
    x.sources.length<COLLECTION_MIN_ENTRIES||x.sources.length>COLLECTION_MAX_ENTRIES)throw Error("请选择 2 到 6 个本机条目。");
  const title=x.title.trim();
  if(!title||title.includes("\u0000")||Array.from(title).length>COLLECTION_TITLE_LIMIT)throw Error("集合名称无效。");
  const audience=knowledgeShareAudience(x.audience),seen=new Set<string>();
  // Validate every selection before opening any of the chosen local records.
  const sources=x.sources.map((raw:unknown)=>{
    if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).sort().join(",")!=="sourceId,sourceKind")
      throw Error("无效的集合条目。");
    const r=raw as Record<string,unknown>,sourceKind=knowledgeShareKind(r.sourceKind),
      sourceId=requireKnowledgeId(r.sourceId).toLowerCase();
    const key=sourceKind+":"+sourceId;
    if(seen.has(key))throw Error("同一个本机条目不能重复选择。");
    seen.add(key);
    return {sourceKind,sourceId};
  });
  const truncated:boolean[]=[];
  const entries=sources.map(source=>{
    const one=prepareTeamKnowledgePreview({...source,audience},workspace,user,local);
    const excerpt=Array.from(one.excerpt).slice(0,COLLECTION_EXCERPT_LIMIT).join("").trimEnd();
    truncated.push(one.truncated||excerpt!==one.excerpt);
    return {sourceKind:one.sourceKind,title:one.title,excerpt};
  });
  const digest=createHash("sha256").update(JSON.stringify([workspace,user,title,audience,sources,entries,truncated])).digest("hex");
  return {title,audience,entries,truncated,digest};
}
