import {describe,expect,it} from "vitest";
import type {MailRecord} from "../../shared/mail-model";
import {deriveForward,deriveReplyAll} from "./mail-derived-draft";

const record:MailRecord={
  account:"student@sjtu.edu.cn",uid:7,uidValidity:9,from:"teacher@example.org",
  subject:"课程安排",messageId:"<source@example.org>",date:null,receivedAt:"2026-01-01T00:00:00Z",
};

describe("derived mail drafts",()=>{
  it("uses one Reply-To, preserves visible To/Cc, and removes self and duplicates",()=>{
    expect(deriveReplyAll(record,{
      from:record.from,replyTo:'"Course, Staff" <reply@example.org>',
      to:"Student <STUDENT@sjtu.edu.cn>, peer@example.org",
      cc:"PEER@example.org, mentor@example.org, reply@example.org",
    })).toEqual({
      to:["reply@example.org","peer@example.org"],cc:["mentor@example.org"],
      subject:"Re: 课程安排",body:"",replyMessageId:record.messageId,
    });
  });
  it("omits malformed reply threading and does not duplicate prefixes",()=>{
    expect(deriveReplyAll({...record,subject:"re: Plan",messageId:"broken"},{from:record.from}))
      .toEqual({to:[record.from],subject:"re: Plan",body:""});
  });
  it("never silently truncates an over-limit recipient list",()=>{
    expect(()=>deriveReplyAll(record,{from:record.from,
      to:"a@example.org,b@example.org,c@example.org,d@example.org",cc:"e@example.org"}))
      .toThrow("无法安全识别");
  });
  it.each(["Group: a@example.org;", "A (comment) <a@example.org>", "x@example.org\nBcc: b@example.org",
    "a@example.org b@example.org", "a@example.org <b@example.org>", "a@example.org,"])(
    "rejects ambiguous address syntax",to=>{
      expect(()=>deriveReplyAll(record,{from:record.from,to})).toThrow("无法安全识别");
    });
  it("allows a text-only forwarded extract without any recipients or threading data",()=>{
    expect(deriveForward(record,"Lecture\r\nnotes")).toEqual({
      to:[],subject:"Fwd: 课程安排",body:"\n\n--- 转发原文（纯文本摘录） ---\n> Lecture\n> notes",
    });
  });
});
