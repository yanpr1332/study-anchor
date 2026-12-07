import { describe, expect, it } from "vitest";
import { mailEnvelopeRecipients, normalizeAddress, parseCampusMailCredentials, parseMailDraft, parseMailDraftSave, replyAddress } from "./mail-model";

describe("campus mail input boundaries", () => {
  it("validates campus identity without exposing secrets", () => {
    expect(parseCampusMailCredentials({
      email: "Student@sjtu.edu.cn", username: "student", password: "secret-code",
    })).toEqual({email: "student@sjtu.edu.cn", username: "student", password: "secret-code"});
    expect(() => parseCampusMailCredentials({
      email: "student@example.com", username: "student", password: "secret",
    })).toThrow("SJTU");
  });

  it("blocks header injection and recipient abuse", () => {
    expect(normalizeAddress("person@example.com")).toBe("person@example.com");
    expect(() => normalizeAddress("hello@example.com\r\nBcc: attacker@example.org")).toThrow();
    expect(() => parseMailDraft({
      to:["ok@example.com"], subject:"Hello\r\nBcc: evil@example.com", body:"Text",
    })).toThrow();
    expect(() => parseMailDraft({
      to: ["a@example.com","a@example.com"], subject:"Hi", body:"Text",
    })).toThrow("Duplicate");
  });

  it("normalizes and limits the exact To, Cc and Bcc groups across the entire envelope",()=>{
    const draft={to:["ONE@example.com"],cc:["Two@example.com"],bcc:["Three@example.com"],subject:"Review",body:"Body"};
    const next=parseMailDraft(draft);
    expect(next).toMatchObject({to:["one@example.com"],cc:["two@example.com"],bcc:["three@example.com"]});
    expect(mailEnvelopeRecipients(next)).toEqual(["one@example.com","two@example.com","three@example.com"]);
    for(const malformed of [
      {...draft,cc:["One@EXAMPLE.COM"]},
      {...draft,bcc:["\r\nInjected@example.com"]},
      {...draft,bcc:["four@example.com","five@example.com","six@example.com","seven@example.com"]},
      {...draft,to:[]},
      {...draft,bcc:Array(1)},
      {...draft,envelope:["sneaky@example.com"]},
    ])expect(()=>parseMailDraft(malformed)).toThrow();
    expect(parseMailDraftSave({...draft,to:[]})).toMatchObject({to:[],bcc:["three@example.com"]});
    expect(parseMailDraft({...draft,cc:[],bcc:[]})).not.toHaveProperty("bcc");
  });

  it("allows incomplete encrypted drafts but guards reply recipients and message header injection", () => {
    expect(parseMailDraftSave({to:[],subject:"",body:"idea"})).toEqual({
      to:[],subject:"",body:"idea",
    });
    expect(replyAddress('Alice Example <alice@example.com>')).toBe("alice@example.com");
    expect(() => replyAddress('Alice <a@example.com>, Bob <b@example.com>')).toThrow();
    expect(parseMailDraft({
      to:["a@example.com"],subject:"Re: Hi",body:"Reply",
      replyMessageId:"<safe-message@school.example>",
    }).replyMessageId).toBe("<safe-message@school.example>");
    expect(() => parseMailDraft({
      to:["a@example.com"],subject:"Re: Hi",body:"Reply",
      replyMessageId:"<safe@example.com>\\r\\nBcc:other@example.com",
    })).toThrow();
  });

  it("validates a bounded confirmed-send draft", () => {
    expect(parseMailDraft({to:["a@example.com"],subject:" Hi ",body:"Hello"}))
      .toEqual({to:["a@example.com"],subject:"Hi",body:"Hello"});
    expect(() => parseMailDraft({to:[],subject:"Hi",body:"Hello"})).toThrow();
    expect(() => parseMailDraft({to:["a@example.com"],subject:"Hi",body:""})).toThrow();
  });
});
