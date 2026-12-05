import {requireKnowledgeId} from "./knowledge-model";
import {validCivilDay} from "./planning-model";

export const DEFAULT_REVIEW_TASK_TITLE="复习知识卡片";
export interface ReviewTaskConfirm {
  cardId:string;
  expectedUpdatedAt:string;
  title:string;
  dueDate:string;
}
export interface ReviewTaskResult {taskId:string;created:boolean}

export function parseReviewTaskConfirm(input:unknown):ReviewTaskConfirm {
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("无效的复习待办确认。");
  const x=input as Record<string,unknown>;
  if(Object.keys(x).sort().join(",")!=="cardId,dueDate,expectedUpdatedAt,title"||
    typeof x.expectedUpdatedAt!=="string"||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(x.expectedUpdatedAt)||
    typeof x.title!=="string"||!x.title.trim()||x.title.trim().length>120||!validCivilDay(x.dueDate))
    throw Error("无效的复习待办名称、日期或复习卡版本。");
  return {cardId:requireKnowledgeId(x.cardId),expectedUpdatedAt:x.expectedUpdatedAt,
    title:x.title.trim(),dueDate:x.dueDate};
}
