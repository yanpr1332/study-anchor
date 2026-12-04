import {createHash} from "node:crypto";
import type {MailRecord} from "../shared/mail-model";

const hash=(parts:readonly (string|number)[])=>createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/** No dedup across unrelated sources or malformed IDs. */
export function acceptedMailFingerprint({messageId,from,subject}:MailRecord):string|null{
  if(!messageId||messageId.length>255)return null;
  const match=messageId.trim().match(/^<([^<>@\s]+)@([A-Za-z0-9.-]+)>$/);
  if(!match)return null;
  return hash([match[1],match[2].toLowerCase(),from.trim(),subject.trim()]);
}

export function mailAccountKey(account:string):string{
  return hash(["mail-calendar-account",account]);
}

export interface MailCalendarIdentity {accountKey:string;uidKey:string;stableKey:string|null;}
export function mailCalendarIdentity(record:MailRecord):MailCalendarIdentity{
  return {accountKey:mailAccountKey(record.account),
    uidKey:hash(["mail-calendar-uid",record.uidValidity,record.uid]),
    stableKey:acceptedMailFingerprint(record)};
}
