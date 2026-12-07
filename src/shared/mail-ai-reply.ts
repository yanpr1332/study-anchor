import type {AIAnswer} from "./ai-model";

export const MAIL_REPLY_PURPOSE_MAX = 500;
export const MAIL_REPLY_EXCERPT_MAX = 1200;
export const MAIL_REPLY_BODY_MAX = 2400;

export interface MailReplySourceChoice {
  account:string;
  uidValidity:number;
  uid:number;
  receivedAt:string;
}
export interface MailReplySourcePreview {
  sourceId:string;
  text:string;
  expiresAt:string;
}
export interface MailReplyPrepareInput {
  sourceId:string;
  start:number;
  end:number;
  purpose:string;
  allowSendOnce:true;
}
export interface MailReplySuggestion {
  body:string;
  model:string;
  usage:AIAnswer["usage"];
}
