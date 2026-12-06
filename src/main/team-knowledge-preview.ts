import {createHash} from "node:crypto";
import {requireKnowledgeId} from "../shared/knowledge-model";
import type {KnowledgeSnapshot} from "../shared/knowledge-model";
import type {GraphNode} from "../shared/knowledge-graph-model";
import {
  knowledgeShareKind,knowledgeShareAudience,TEAM_KNOWLEDGE_TEXT_LIMIT,TEAM_KNOWLEDGE_TITLE_LIMIT,
  type KnowledgeSharePreview,
} from "../shared/team-knowledge";

export interface KnowledgePreviewSource {
  document:(id:string)=>Pick<KnowledgeSnapshot,"title"|"text">|null|undefined;
  node:(id:string)=>Pick<GraphNode,"title"|"note"|"evidence">|null|undefined;
}
export function prepareTeamKnowledgePreview(input:unknown,workspaceInput:unknown,accountInput:unknown,
  source:KnowledgePreviewSource):KnowledgeSharePreview{
  const workspace=requireKnowledgeId(workspaceInput).toLowerCase();
  const account=requireKnowledgeId(accountInput).toLowerCase();
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid knowledge selection");
  const x=input as Record<string,unknown>;
  if(Object.keys(x).length!==3)throw Error("Invalid knowledge selection");
  const sourceKind=knowledgeShareKind(x.sourceKind),audience=knowledgeShareAudience(x.audience);
  const sourceId=requireKnowledgeId(x.sourceId);
  // Only read the explicitly selected source. Do not open its original path or follow graph links.
  const doc=sourceKind==="document"?source.document(sourceId):null;
  const node=sourceKind==="node"?source.node(sourceId):null;
  const original=doc??node;
  if(!original)throw Error("未找到所选的本机资料或节点。");
  const plain=(s:string)=>s.replace(/\u0000/g,"").trim();
  const clip=(value:string,limit:number)=>{
    const chars:string[]=[];
    for(const ch of value){
      if(chars.length===limit)return {text:chars.join(""),clipped:true};
      chars.push(ch);
    }
    return {text:chars.join(""),clipped:false};
  };
  const name=clip(plain(original.title),TEAM_KNOWLEDGE_TITLE_LIMIT);
  const body=clip(plain(doc?doc.text:[node!.note,node!.evidence].map(plain).filter(Boolean).join("\n\n")),
    TEAM_KNOWLEDGE_TEXT_LIMIT);
  const title=name.text,excerpt=body.text;
  if(!title||!excerpt)throw Error("所选内容没有可共享的标题或正文。");
  const truncated=name.clipped||body.clipped;
  const digest=createHash("sha256").update(JSON.stringify(
    [workspace,account,sourceKind,sourceId,audience,title,excerpt,truncated],
  )).digest("hex");
  return {sourceKind,audience,title,excerpt,truncated,digest};
}
