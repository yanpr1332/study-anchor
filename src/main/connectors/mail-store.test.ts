import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CampusMailStore } from "./mail-store";

const account="student@sjtu.edu.cn";
const directories:string[]=[];
afterEach(()=>{for(const dir of directories.splice(0))rmSync(dir,{recursive:true,force:true});});

describe("local mail metadata SQLite",()=>{
  it("deduplicates and persists only header data across restarts",()=>{
    const dir=mkdtempSync(join(tmpdir(),"ate-mail-test-"));
    directories.push(dir);
    const path=join(dir,"mail.sqlite");
    const db=new CampusMailStore(path);
    const header={uid:7,uidValidity:42,from:"Teacher",subject:"Exam",date:null,messageId:null};
    db.merge(account,42,[header]);
    db.merge(account,42,[header]);
    expect(db.list(account)).toHaveLength(1);
    db.close();
    const reopened=new CampusMailStore(path);
    expect(reopened.list(account)[0]).toMatchObject({account,uid:7,subject:"Exam"});
    reopened.clear(account);
    expect(reopened.list(account)).toHaveLength(0);
    reopened.close();
  });

  it("migrates older caches and keeps bounded relationship metadata scoped and erasable",()=>{
    const dir=mkdtempSync(join(tmpdir(),"ate-mail-migrate-"));
    directories.push(dir);
    const path=join(dir,"mail.sqlite");
    const legacy=new DatabaseSync(path);
    legacy.exec(`CREATE TABLE mail_headers (
      account TEXT NOT NULL, uid_validity INTEGER NOT NULL, uid INTEGER NOT NULL,
      sender TEXT NOT NULL, subject TEXT NOT NULL, sent_at TEXT, message_id TEXT,
      received_at TEXT NOT NULL, PRIMARY KEY(account, uid_validity, uid)
    );
    INSERT INTO mail_headers VALUES ('student@sjtu.edu.cn',42,7,'Teacher','Exam',NULL,'<a@local>','fixture');`);
    legacy.close();

    const db=new CampusMailStore(path);
    expect(db.list(account)[0]).toMatchObject({subject:"Exam"});
    expect(db.list(account)[0]).not.toHaveProperty("threadReferences");
    const hdr={uid:8,uidValidity:42,from:"Teacher",subject:"Re: Exam",date:null,messageId:"<b@local>",
      threadReferences:["<a@local>","invalid"]};
    db.merge(account,42,[hdr]);
    expect(db.list("other@sjtu.edu.cn")).toEqual([]);
    db.close();

    const reopened=new CampusMailStore(path);
    try {
      expect(reopened.list(account)[0].threadReferences).toEqual(["<a@local>"]);
      reopened.merge(account,43,[]);
      expect(reopened.list(account)).toEqual([]);
    } finally { reopened.close(); }
  });

  it("drops stale UID references if IMAP UIDVALIDITY changes (including empty inbox)",()=>{
    const db=new CampusMailStore(":memory:");
    db.merge(account,2,[{uid:1,uidValidity:2,from:"A",subject:"Old",date:null,messageId:null}]);
    db.merge(account,3,[]);
    expect(db.list(account)).toEqual([]);
    db.close();
  });

  it("keeps independent accounts isolated",()=>{
    const db=new CampusMailStore(":memory:");
    const hdr={uid:5,uidValidity:3,from:"A",subject:"One",date:null,messageId:null};
    db.merge(account,3,[hdr]);
    db.merge("second@sjtu.edu.cn",3,[{...hdr,subject:"Two"}]);
    expect(db.list(account)[0].subject).toBe("One");
    db.clear(account);
    expect(db.list("second@sjtu.edu.cn")).toHaveLength(1);
    db.close();
  });
  it("persists exclusions across reopen and cache deletion without changing another inbox",()=>{
    const dir=mkdtempSync(join(tmpdir(),"ate-mail-policy-"));
    directories.push(dir);
    const path=join(dir,"mail.sqlite");
    const db=new CampusMailStore(path);
    expect(db.inboxAIAllowed(account)).toBe(true);
    db.setInboxAIAllowed(account,false);
    db.clear(account);
    db.close();
    const reopened=new CampusMailStore(path);
    try {
      expect(reopened.inboxAIAllowed(account)).toBe(false);
      expect(reopened.inboxAIAllowed("second@sjtu.edu.cn")).toBe(true);
      reopened.setInboxAIAllowed(account,true);
      expect(reopened.inboxAIAllowed(account)).toBe(true);
    } finally {reopened.close();}
  });
});
