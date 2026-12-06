import {parseAIApprovalId} from "./ai-model";
import {parseGraphNodeEdit} from "./knowledge-graph-model";
import {requireKnowledgeId,type KnowledgePassage} from "./knowledge-model";
import {buildKnowledgeAIPrompt} from "./knowledge-ai-prompt";

export interface AIGraphSource{documentId:string;ordinal:number;revision:number;}
export interface AIGraphDraft {id:string;title:string;note:string;quote:string;}
export interface AIGraphSave{id:string;title:string;note:string;confirmation:"REVIEWED_GRAPH_EVIDENCE";}
export const GRAPH_AI_ERRORS={
  changed:"原文已更新或不可用，请重新读取片段后预览。",
  expired:"这次预览或草稿已过期、取消或保存。",
  invalid:"模型未返回可核对的概念及逐字引文，没有写入图谱。",
} as const;
function exact(input:unknown,keys:string):Record<string,unknown>{
  if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).sort().join(",")!==keys)
    throw Error("Invalid graph draft input");
  return input as Record<string,unknown>;
}
export function parseAIGraphSource(input:unknown):AIGraphSource{
  const v=exact(input,"documentId,ordinal,revision");
  if(typeof v.ordinal!=="number"||!Number.isSafeInteger(v.ordinal)||v.ordinal<0||v.ordinal>=2500||
    typeof v.revision!=="number"||!Number.isSafeInteger(v.revision)||v.revision<1)throw Error("Invalid graph source");
  return {documentId:requireKnowledgeId(v.documentId),ordinal:v.ordinal,revision:v.revision};
}
export function buildAIGraphRequest(passage:KnowledgePassage){
  return buildKnowledgeAIPrompt(
    '从选中的原文提取一个明确概念，并写一句简短说明。只返回 JSON 对象 {"title":"概念名","note":"简述","quote":"逐字引文"}，不得有其他字段。引文必须是以下原文中连续逐字复制的文字，最多200字。不得凭常识补充事实；证据不足则返回空对象。',passage);
}
export function parseAIGraphDraft(raw:unknown,excerpt:string,id:string):AIGraphDraft{
  try{
    if(typeof raw!=="string"||raw.length>4000)throw Error();
    const v=exact(JSON.parse(raw),"note,quote,title");
    if(typeof v.quote!=="string"||!v.quote.trim()||v.quote.length>200||!excerpt.includes(v.quote))throw Error();
    const {title,note}=parseGraphNodeEdit({id,title:v.title,note:v.note});
    return {id,title,note,quote:v.quote};
  }catch{throw Error(GRAPH_AI_ERRORS.invalid);}
}
export function parseAIGraphSave(raw:unknown):AIGraphSave{
  const v=exact(raw,"confirmation,id,note,title"),id=parseAIApprovalId(v.id);
  if(v.confirmation!=="REVIEWED_GRAPH_EVIDENCE")throw Error("Missing graph evidence confirmation");
  const {title,note}=parseGraphNodeEdit({id,title:v.title,note:v.note});
  return {id,title,note,confirmation:"REVIEWED_GRAPH_EVIDENCE"};
}
