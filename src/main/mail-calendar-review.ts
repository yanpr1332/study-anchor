import {classifyMailSubject} from "../shared/mail-candidates";
import {MAIL_CALENDAR_ERRORS,parseMailCalendarRequest,type MailCalendarAcceptance} from "../shared/mail-calendar-candidate";
import type {MailRecord} from "../shared/mail-model";
import {mailCalendarIdentity,type MailCalendarIdentity} from "./mail-candidate-identity";
import type {FixedCalendarStore} from "./fixed-calendar-store";

/** No write or cloud activity unless the explicit confirmation invokes this route. */
export async function confirmMailCalendarCandidate(raw:unknown,authority:{
  list:()=>Promise<MailRecord[]>;
  account:()=>string|null;
  hasTaskDecision:(record:MailRecord)=>boolean;
  alreadyAccepted:(source:MailCalendarIdentity)=>string|null;
  create:FixedCalendarStore["acceptMailCalendarCandidate"];
}):Promise<MailCalendarAcceptance>{
  const input=parseMailCalendarRequest(raw);
  const selected=(await authority.list()).find(record=>record.account===input.account&&
    record.uidValidity===input.uidValidity&&record.uid===input.uid&&record.receivedAt===input.receivedAt);
  if(!selected||authority.account()!==selected.account||classifyMailSubject(selected.subject)!=="event")
    throw Error(MAIL_CALENDAR_ERRORS.unavailable);
  const source=mailCalendarIdentity(selected);
  const existing=authority.alreadyAccepted(source);
  if(existing)return {eventId:existing,created:false};
  if(authority.hasTaskDecision(selected))throw Error(MAIL_CALENDAR_ERRORS.decided);
  return authority.create(source,input.draft);
}
