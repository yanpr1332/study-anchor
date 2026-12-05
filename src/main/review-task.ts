import type {KnowledgeStore} from "./knowledge-store";
import type {LocalStore} from "./local-store";
import {parseReviewTaskConfirm,type ReviewTaskResult} from "../shared/review-task-model";

/** No cloud/model calls; verify the source synchronously before writing the task. */
export function confirmReviewTask(input:unknown,knowledge:Pick<KnowledgeStore,"requireDueReviewCard">,
  tasks:Pick<LocalStore,"createReviewTask">,now=new Date()):ReviewTaskResult {
  const request=parseReviewTaskConfirm(input);
  const today=[String(now.getFullYear()).padStart(4,"0"),
    String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
  if(request.dueDate<today)throw Error("个人待办日期不能早于今天。");
  const card=knowledge.requireDueReviewCard(request.cardId,request.expectedUpdatedAt,now);
  return tasks.createReviewTask(card.id,card.reviewCount,request.title,request.dueDate,now);
}
