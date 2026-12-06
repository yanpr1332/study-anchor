import { requireKnowledgeId } from "./knowledge-model";

export type KnowledgeRelation = "related" | "supports" | "contrasts";
export type GraphEdgeStatus = "confirmed" | "pending";

export interface GraphNode {
  id:string;
  documentId:string;
  documentTitle:string;
  sourceRevision:number;
  sourceOrdinal:number;
  sourcePage:number|null;
  sourceHash:string;
  evidence:string;
  title:string;
  note:string;
  needsReview:boolean;
  createdAt:string;
  updatedAt:string;
  mergedSources?:GraphMergedSource[];
  fromAI?:true;
}
export type GraphMergedSource=Omit<GraphNode,"mergedSources"|"createdAt"|"updatedAt">;
export interface GraphMergeInput{keepId:string;mergeId:string;}
export interface GraphMergeConfirm extends GraphMergeInput{fingerprint:string;}
export interface GraphMergePreview{
  keep:GraphNode; absorbed:GraphNode;fingerprint:string;
  moves:Array<{before:GraphEdge;after:GraphEdge;otherTitle:string}>;
}
export const GRAPH_MERGE_CONFLICT="合并会产生自连或重复关系。请先检查并处理相关关系，现有数据未修改。";
export const GRAPH_MERGE_CHANGED="合并预览已过期，请重新预览。";
export const GRAPH_MERGE_STALE="两张节点的原文都必须有效。请先检查旧版证据。";
export interface GraphEdge {
  id:string;
  sourceId:string;
  targetId:string;
  relation:KnowledgeRelation;
  note:string;
  status:GraphEdgeStatus;
  createdAt:string;
  aiCitations?:GraphEdgeCitation[];
}
export interface GraphEdgeCitation {
  side:"source"|"target";documentId:string;documentTitle:string;
  sourceRevision:number;sourceOrdinal:number;sourcePage:number|null;quote:string;needsReview:boolean;
}
export interface KnowledgeGraphSnapshot { nodes:GraphNode[]; edges:GraphEdge[]; }
export interface GraphNodeInput {
  documentId:string; sourceOrdinal:number; expectedRevision:number; title:string; note:string;
}
export interface GraphNodeEdit {id:string;title:string;note:string;}
export interface GraphEdgeInput {
  sourceId:string; targetId:string; relation:KnowledgeRelation; note:string;
}

export interface GraphEdgeEdit {
  id:string;relation:KnowledgeRelation;note:string;
  expectedRelation:KnowledgeRelation;expectedNote:string;
}
export const GRAPH_EDGE_EDIT_CHANGED="关系已变更或删除，请重新打开编辑。";
export const GRAPH_EDGE_EDIT_DUPLICATE="这两个节点已有同类型关系，未覆盖任何记录。";
export const GRAPH_EDGE_EDIT_UNAVAILABLE="只能编辑原文仍有效、已人工确认的关系。";

export type GraphLinkEvidence=Pick<GraphNode,"id"|"documentId"|"documentTitle"|"title"|"evidence"|
  "sourceOrdinal"|"sourcePage"|"sourceHash"|"sourceRevision">;
export interface GraphLinkSuggestion{
  source:GraphLinkEvidence;target:GraphLinkEvidence;
  basis:"same-title"|"shared-phrase";match:string;fingerprint:string;
}
export interface GraphLinkConfirm extends GraphEdgeInput{fingerprint:string;}
export const GRAPH_LINK_CHANGED="这条建议已失效或已有关联，请刷新建议后再确认。";
export function parseGraphLinkConfirm(value:unknown):GraphLinkConfirm{
  const {sourceId,targetId,relation,note,fingerprint}=exact(value,["sourceId","targetId","relation","note","fingerprint"]);
  if(typeof fingerprint!=="string"||!/^[a-f0-9]{64}$/.test(fingerprint))throw Error(GRAPH_LINK_CHANGED);
  return {...parseGraphEdge({sourceId,targetId,relation,note}),fingerprint};
}

function exact(value:unknown,keys:string[]):Record<string,unknown>{
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Invalid graph input");
  const r=value as Record<string,unknown>;
  if(Object.keys(r).sort().join(",")!==keys.sort().join(","))throw Error("Invalid graph fields");
  return r;
}
export function parseGraphMerge(value:unknown):GraphMergeInput{
  const r=exact(value,["keepId","mergeId"]);
  const keepId=requireKnowledgeId(r.keepId),mergeId=requireKnowledgeId(r.mergeId);
  if(keepId===mergeId)throw Error("请选择两个不同的知识节点。");
  return {keepId,mergeId};
}
export function parseGraphMergeConfirm(value:unknown):GraphMergeConfirm{
  const {keepId,mergeId,fingerprint}=exact(value,["keepId","mergeId","fingerprint"]);
  if(typeof fingerprint!=="string"||!/^[a-f0-9]{64}$/.test(fingerprint))throw Error(GRAPH_MERGE_CHANGED);
  return {...parseGraphMerge({keepId,mergeId}),fingerprint};
}
function cleanText(value:unknown,max:number,required:boolean):string{
  if(typeof value!=="string"||value.length>max||
     /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)||
     (required&&!value.trim()))throw Error("Invalid graph text");
  return value.trim();
}
export function parseGraphNode(value:unknown):GraphNodeInput{
  const r=exact(value,["documentId","sourceOrdinal","expectedRevision","title","note"]);
  if(!Number.isSafeInteger(r.expectedRevision)||(r.expectedRevision as number)<1)
    throw Error("Invalid source revision");
  if(!Number.isSafeInteger(r.sourceOrdinal)||(r.sourceOrdinal as number)<0||
    (r.sourceOrdinal as number)>2500)throw Error("Invalid passage ordinal");
  return {documentId:requireKnowledgeId(r.documentId),
    sourceOrdinal:r.sourceOrdinal as number,expectedRevision:r.expectedRevision as number,
    title:cleanText(r.title,120,true),note:cleanText(r.note,600,false)};
}
function parseRelation(value:unknown):KnowledgeRelation{
  if(value!=="related"&&value!=="supports"&&value!=="contrasts")
    throw Error("Unsupported relation");
  return value;
}
export function parseGraphEdgeEdit(value:unknown):GraphEdgeEdit{
  const r=exact(value,["id","relation","note","expectedRelation","expectedNote"]);
  return {id:requireKnowledgeId(r.id),relation:parseRelation(r.relation),note:cleanText(r.note,600,false),
    expectedRelation:parseRelation(r.expectedRelation),expectedNote:cleanText(r.expectedNote,600,false)};
}
export function parseGraphEdge(value:unknown):GraphEdgeInput{
  const r=exact(value,["sourceId","targetId","relation","note"]);
  const sourceId=requireKnowledgeId(r.sourceId),targetId=requireKnowledgeId(r.targetId);
  if(sourceId===targetId)throw Error("A relation must connect different nodes");
  return {sourceId,targetId,relation:parseRelation(r.relation),
    note:cleanText(r.note,600,false)};
}

export function parseGraphNodeEdit(value:unknown):GraphNodeEdit{
  const r=exact(value,["id","title","note"]);
  return {id:requireKnowledgeId(r.id),title:cleanText(r.title,120,true),
    note:cleanText(r.note,600,false)};
}
