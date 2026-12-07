import {parseAIApprovalId} from "./ai-model";
import {parseCreateTask} from "./local-model";

export type MailAIKind="coursework"|"deadline"|"event"|"none";
export interface MailAIRef {uid:number;uidValidity:number;}
export interface MailAISelection {sources:MailAIRef[];includeBodies?:boolean; includeTriage?:boolean;includeReplyDrafts?:boolean;}
export const MAIL_TRIAGE_IMPORTANCE = ["high","normal","unclear"] as const;
export const MAIL_TRIAGE_CATEGORY = ["course","administration","event","personal","other"] as const;
export const MAIL_TRIAGE_SUMMARY_MAX = 100;
export const MAIL_TRIAGE_REPLY_MAX = 240;
export interface MailTriage {
  summary:string;
  importance:typeof MAIL_TRIAGE_IMPORTANCE[number];
  category:typeof MAIL_TRIAGE_CATEGORY[number];
}
export interface MailAIProposal extends MailAIRef {
  kind:MailAIKind;title:string;dueDate:string|null;reason:string;
  /** Displays data from the current authorized local mail header. */
  subject:string;
  triage?:MailTriage;
  /** Omitted unless explicitly requested; null means no supported reply. */
  replyDraft?:string|null;
  taskAvailable?:boolean;
  source?:{account:string;receivedAt:string;from:string;date:string|null;messageId:string|null;basis:"headers"|"excerpt"};
}
export interface MailAIReview {
  reviewId:string;expiresAt:string;model:string;
  usage:{inputTokens:number|null;outputTokens:number|null};
  items:MailAIProposal[];
}
export interface MailAIApply extends MailAIRef {
  reviewId:string;title:string;dueDate:string|null;
}
const NO_CONTROL=/[\u0000-\u001f\u007f]/;
function exact(input:unknown,fields:string[]):Record<string,unknown>{
  if(!input||typeof input!=="object"||Array.isArray(input))
    throw Error("Invalid mail AI request");
  const value=input as Record<string,unknown>;
  if(Object.keys(value).sort().join(",")!==fields.sort().join(","))
    throw Error("Unexpected mail AI fields");
  return value;
}
function number(input:unknown):number{
  if(!Number.isSafeInteger(input)||(input as number)<1)
    throw Error("Invalid mail AI message identity");
  return input as number;
}
export function mailAIKey(ref:MailAIRef):string{
  return ref.uidValidity+":"+ref.uid;
}
export function parseMailAISelection(input:unknown):MailAISelection{
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid mail AI selection");
  const incoming=input as Record<string,unknown>;
  const value=exact(input,["sources",...["includeBodies","includeTriage","includeReplyDrafts"].filter(k=>Object.hasOwn(incoming,k))]);
  for(const key of ["includeBodies","includeTriage","includeReplyDrafts"]){
    if(Object.hasOwn(value,key)&&typeof value[key]!=="boolean")
      throw Error("Mail AI preferences must be explicit booleans");
  }
  if(value.includeReplyDrafts===true&&(value.includeBodies!==true||value.includeTriage!==true))
    throw Error("Reply suggestions require explicit excerpt and triage authorization");
  if(!Array.isArray(value.sources)||value.sources.length<1||value.sources.length>3)
    throw Error("Select 1–3 mail headers explicitly");
  if(value.includeReplyDrafts===true&&value.sources.length!==1)
    throw Error("Reply suggestions support one selected mail per request");
  const sources=value.sources.map(item=>{
    const r=exact(item,["uid","uidValidity"]);
    return {uid:number(r.uid),uidValidity:number(r.uidValidity)};
  });
  if(new Set(sources.map(mailAIKey)).size!==sources.length)
    throw Error("Duplicate mail AI selection");
  return {sources,...(value.includeBodies===true?{includeBodies:true}:{}),
    ...(value.includeTriage===true?{includeTriage:true}:{}),
    ...(value.includeReplyDrafts===true?{includeReplyDrafts:true}:{})};
}
export function parseMailAIApply(input:unknown):MailAIApply{
  const v=exact(input,["reviewId","uid","uidValidity","title","dueDate"]);
  const task=parseCreateTask({title:v.title,dueDate:v.dueDate});
  if(NO_CONTROL.test(task.title))throw Error("Invalid mail task title");
  return {reviewId:parseAIApprovalId(v.reviewId),
    uid:number(v.uid),uidValidity:number(v.uidValidity),
    title:task.title,dueDate:task.dueDate};
}

export function parseMailTriage(raw:unknown):MailTriage{
  const value=exact(raw,["summary","category","importance"]);
  const importance=MAIL_TRIAGE_IMPORTANCE.find(x=>x===value.importance);
  const category=MAIL_TRIAGE_CATEGORY.find(x=>x===value.category);
  if(!importance||!category||typeof value.summary!=="string"||!value.summary.trim()||
    value.summary.length>MAIL_TRIAGE_SUMMARY_MAX||NO_CONTROL.test(value.summary)||
    /[\u202a-\u202e\u2066-\u2069]|https?:\/\/|mailto:|www\.|<\/?[a-z]/iu.test(value.summary))
    throw Error("Invalid AI mail summary or classification");
  return {summary:value.summary.trim(),importance,category};
}

function parseReplyDraft(value:unknown,body:string|undefined):string|null{
  if(value===null)return null;
  if(!body?.trim()||typeof value!=="string"||!value.trim()||
    value.length>MAIL_TRIAGE_REPLY_MAX||/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)||
    /https?:|ftp:|mailto:|www\.|[\w.+-]+@[\w.-]+|<\/?[a-z]/iu.test(value))
    throw Error("Invalid AI suggested reply");
  return value.trim();
}

/** Mail subjects are untrusted hints. Model output must be strict JSON
 * with one item for each specifically authorized header. Dates are never
 * derived from mail sent_at; only verbatim ISO dates in the actual source
 * subject may appear as model-suggested deadlines. */
export function parseMailAIAnswer(input:unknown,
  selected:readonly {uid:number;uidValidity:number;subject:string;body?:string}[],
  includeTriage=false,includeReplyDrafts=false):
  Array<Pick<MailAIProposal,"uid"|"uidValidity"|"kind"|"title"|"dueDate"|"reason"|"triage"|"replyDraft">>{
  if(typeof input!=="string"||input.length>8000)throw Error("Invalid AI mail answer");
  let raw:unknown;
  try{raw=JSON.parse(input);}catch{throw Error("AI mail answer must be strict JSON");}
  const data=exact(raw,["items"]);
  if(!Array.isArray(data.items)||data.items.length!==selected.length)
    throw Error("AI mail answer count mismatch");
  const byId=new Map(selected.map(item=>[mailAIKey(item),item]));
  const seen=new Set<string>();
  return data.items.map(item=>{
    const o=exact(item,["uid","uidValidity","kind","title","dueDate","reason",...(includeTriage?["triage"]:[]),...(includeReplyDrafts?["replyDraft"]:[])]);
    const ref={uid:number(o.uid),uidValidity:number(o.uidValidity)};
    const key=mailAIKey(ref),mail=byId.get(key);
    if(!mail||seen.has(key))throw Error("AI cited an unapproved mail identity");
    seen.add(key);
    if(o.kind!=="coursework"&&o.kind!=="deadline"&&o.kind!=="event"&&o.kind!=="none")
      throw Error("Unknown AI mail kind");
    if(typeof o.title!=="string"||o.title.length>120||NO_CONTROL.test(o.title))
      throw Error("Invalid AI candidate title");
    if(o.kind!=="none"&&!o.title.trim())
      throw Error("AI mail title cannot be empty");
    if(typeof o.reason!=="string"||o.reason.length>160||NO_CONTROL.test(o.reason))
      throw Error("Invalid AI mail explanation");
    const task=parseCreateTask({
      title:o.kind==="none"?"No action suggested":o.title,dueDate:o.dueDate,
    });
    if(task.dueDate&&!mail.subject.includes(task.dueDate)&&
       !mail.body?.includes(task.dueDate))
      throw Error("AI invented an unsupported mail deadline");
    return {...ref,kind:o.kind,title:o.kind==="none"?"":task.title,
      dueDate:task.dueDate,reason:o.reason,...(includeTriage?{triage:parseMailTriage(o.triage)}:{}),
      ...(includeReplyDrafts?{replyDraft:parseReplyDraft(o.replyDraft,mail.body)}:{})};
  });
}
