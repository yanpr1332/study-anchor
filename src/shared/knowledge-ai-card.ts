import {parseChoiceDistractors,requireKnowledgeId,type KnowledgePassage} from "./knowledge-model";
import {buildKnowledgeAIPrompt} from "./knowledge-ai-prompt";

export type AIReviewKind="flashcard"|"choice";
export interface FlashcardCandidate {
  question:string;
  answer:string;
  evidenceQuote:string;
}
export interface AIReviewCandidate extends FlashcardCandidate {distractors?:string[];}
export interface AIReviewDraft extends AIReviewCandidate {id:string;kind:AIReviewKind;}
export interface AIReviewPrepare {documentId:string;ordinal:number;revision:number;kind:AIReviewKind;}
export interface AIReviewSave {
  id:string;question:string;answer:string;distractors?:string[];confirmation:"REVIEWED_SOURCE_AND_ANSWERS";
}
export const AI_REVIEW_ERRORS={
  sourceChanged:"原文已更新或删除，请重新打开片段并预览。",
  expired:"这次预览或草稿已过期、取消或保存，请重新预览。",
  invalidDraft:"模型未返回可核对的题目和逐字引文，没有保存任何复习卡。",
} as const;

export function parseAIReviewPrepare(raw:unknown):AIReviewPrepare{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid review source");
  const v=raw as Record<string,unknown>;
  if(Object.keys(v).sort().join(",")!=="documentId,kind,ordinal,revision"||
    (v.kind!=="flashcard"&&v.kind!=="choice")||!Number.isSafeInteger(v.ordinal)||
    (v.ordinal as number)<0||(v.ordinal as number)>=2500||
    !Number.isSafeInteger(v.revision)||(v.revision as number)<1)throw Error("Invalid review source");
  return {documentId:requireKnowledgeId(v.documentId),ordinal:v.ordinal as number,
    revision:v.revision as number,kind:v.kind};
}

/** Exactly one local passage is disclosed, after an explicit preview. */
export function buildAIReviewRequest(passage:KnowledgePassage,kind:AIReviewKind){
  const question=kind==="choice"?
    '根据原文出一道只有一项正确的单选题。仅输出紧凑 JSON：{"question":"题目","answer":"唯一正确选项","distractors":["错误1","错误2","错误3"],"evidenceQuote":"连续引文"}。三个错误选项应可信但明确错误，不重复、不用“以上都是”，每项尽量在50字内。引文须逐字复制原文且不超过200字，证据不足就返回 {}。':
    '按原文出一道可直接验证的学习问答题。只输出 JSON 对象（不用 Markdown）：{"question":"题目","answer":"答案","evidenceQuote":"连续引文"}。引文须逐字复制原文且不超过200字，证据不足就返回 {}。';
  return buildKnowledgeAIPrompt(question,passage);
}
export const buildFlashcardRequest=(passage:KnowledgePassage)=>buildAIReviewRequest(passage,"flashcard");

/** Exact quote/text/shape validation, not semantic verification of the answer. */
export function parseAIReviewCandidate(raw:unknown,excerpt:string,kind:AIReviewKind):AIReviewCandidate{
  if(typeof raw!=="string"||raw.length>12000||typeof excerpt!=="string"||!excerpt.trim())
    throw Error(AI_REVIEW_ERRORS.invalidDraft);
  let value:unknown;
  try{value=JSON.parse(raw.trim());}catch{throw Error(AI_REVIEW_ERRORS.invalidDraft);}
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error(AI_REVIEW_ERRORS.invalidDraft);
  const v=value as Record<string,unknown>;
  const expected=kind==="choice"?"answer,distractors,evidenceQuote,question":"answer,evidenceQuote,question";
  if(Object.keys(v).sort().join(",")!==expected)throw Error(AI_REVIEW_ERRORS.invalidDraft);
  const {question,answer,evidenceQuote}=v;
  if(typeof question!=="string"||!question.trim()||question.length>500||
    typeof answer!=="string"||!answer.trim()||answer.length>2000||
    typeof evidenceQuote!=="string"||!evidenceQuote.trim()||
    evidenceQuote.length>200||!excerpt.includes(evidenceQuote)||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(question+answer))
    throw Error(AI_REVIEW_ERRORS.invalidDraft);
  return {question:question.trim(),answer:answer.trim(),evidenceQuote,
    ...(kind==="choice"?{distractors:parseChoiceDistractors(v.distractors,answer.trim())}:{})};
}
export const parseFlashcardCandidate=(raw:unknown,excerpt:string):FlashcardCandidate=>
  parseAIReviewCandidate(raw,excerpt,"flashcard");
