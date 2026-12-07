import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {normalizeAddress,mailEnvelopeRecipients,type MailDraft,type MailReconcileChoice,type MailSubmission,
  type MailTransportOutcome} from "../../shared/mail-model";
import type {EncryptionProvider} from "./canvas-credentials";
import type {SmtpAttachment} from "./mail-attachments";
import {isOwnMailMessageId} from "./mail-smtp";

type Stored = MailSubmission & {account:string;fingerprint:string};
const limit=200;
const bytesLimit=512*1024;
const crashWaitMs=3*60_000;
const blocked=(status:Stored["status"])=>status==="pending"||status==="uncertain"||status==="observed_by_user";
const abandoned=(row:Stored)=>row.status==="pending"&&Date.now()-Date.parse(row.attemptedAt)>=crashWaitMs;
const sha=(value:string|Uint8Array)=>createHash("sha256").update(value).digest("hex");

export function submissionFingerprint(draft:MailDraft,attachments:readonly SmtpAttachment[]):string{
  const files=attachments.map(a=>JSON.stringify([a.name,sha(a.content)])).sort();
  // Use the exact envelope set, not group labels: moving To to Bcc cannot
  // bypass a pending submission. Legacy To-only digests are unchanged.
  return sha(JSON.stringify([mailEnvelopeRecipients(draft).sort(),draft.subject,draft.body.replace(/\r\n?/g,"\n"),
    draft.replyMessageId??null,files]));
}

function validate(row:unknown):row is Stored{
  if(!row||typeof row!=="object"||Array.isArray(row)||Object.keys(row).sort().join(",")!=="account,attemptedAt,code,fingerprint,messageId,status")
    return false;
  const r=row as Stored;
  return typeof r.account==="string"&&normalizeAddress(r.account)===r.account&&isOwnMailMessageId(r.messageId)&&
    typeof r.fingerprint==="string"&&/^[0-9a-f]{64}$/.test(r.fingerprint)&&
    typeof r.attemptedAt==="string"&&Number.isFinite(Date.parse(r.attemptedAt))&&
    (r.status==="accepted"?r.code===250:r.status==="rejected"?
      Number.isInteger(r.code)&&r.code!==null&&r.code>=400&&r.code<=599:
      ["not_submitted","pending","uncertain","observed_by_user","retry_allowed"].includes(r.status)&&r.code===null);
}
function visible(row:Stored):MailSubmission{
  return {messageId:row.messageId,attemptedAt:row.attemptedAt,status:abandoned(row)?"uncertain":row.status,code:row.code};
}

export class MailSubmissionLedger {
  private readonly db:DatabaseSync;
  constructor(path:string,private readonly crypto:EncryptionProvider){
    this.db=new DatabaseSync(path);
    try{
      this.db.exec("PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS submission_receipts (id INTEGER PRIMARY KEY CHECK (id=1), revision INTEGER NOT NULL, sealed BLOB NOT NULL) STRICT;");
    }catch(error){this.db.close();throw error;}
  }

  close(){this.db.close();}

  private async read():Promise<{revision:number;rows:Stored[]}>{
    if(!await this.crypto.isAsyncEncryptionAvailable())throw Error("系统加密不可用，不能安全记录或发送邮件。");
    const old=this.db.prepare("SELECT revision,sealed FROM submission_receipts WHERE id=1").get() as
      {revision:number;sealed:Uint8Array}|undefined;
    if(!old)return {revision:0,rows:[]};
    try{
      if(old.sealed.length>bytesLimit)throw Error("Oversize ledger");
      const data:unknown=JSON.parse((await this.crypto.decryptStringAsync(Buffer.from(old.sealed))).result);
      if(!Array.isArray(data)||data.length>limit||!Array.from(data).every(validate)||
        new Set(data.map(row=>row.messageId)).size!==data.length)throw Error("Malformed ledger");
      return {revision:old.revision,rows:data};
    }catch{throw Error("无法读取加密发送记录；暂不发送，以免重复。现有记录未覆盖。");}
  }

  /** Optimistic compare-and-swap prevents concurrent app processes losing an
   * unresolved receipt. FULL synchronous SQLite persists the intent before I/O. */
  private async update<T>(mutate:(rows:Stored[])=>T):Promise<T>{
    for(let retry=0;retry<5;retry++){
      const {revision,rows}=await this.read();
      const result=mutate(rows);
      const sealed=await this.crypto.encryptStringAsync(JSON.stringify(rows));
      if(sealed.length>bytesLimit)throw Error("加密发送记录已达容量上限。");
      const committed=revision===0
        ?this.db.prepare("INSERT OR IGNORE INTO submission_receipts VALUES (1,1,?)").run(sealed)
        :this.db.prepare("UPDATE submission_receipts SET revision=revision+1,sealed=? WHERE id=1 AND revision=?").run(sealed,revision);
      if(Number(committed.changes)===1)return result;
    }
    throw Error("发送记录正在被其他窗口更新。请重新核对后再试。");
  }

  async begin(account:string,fingerprint:string,messageId:string):Promise<MailSubmission>{
    account=normalizeAddress(account);
    return this.update(rows=>{
      if(rows.some(row=>row.account===account&&row.fingerprint===fingerprint&&blocked(row.status)))
        throw Error("相同邮件先前提交状态未解决或已核实存在。请先查看本机发送记录，不要重复发送。");
      if(rows.length===limit){
        let removable=rows.length-1;
        while(removable>=0&&blocked(rows[removable].status))removable--;
        if(removable<0)throw Error("待核对发送记录已达上限，请先核对旧记录。");
        rows.splice(removable,1);
      }
      const row:Stored={account,fingerprint,messageId,attemptedAt:new Date().toISOString(),status:"pending",code:null};
      if(!validate(row))throw Error("Invalid mail submission reservation");
      rows.unshift(row);
      return visible(row);
    });
  }

  async list(account:string):Promise<MailSubmission[]>{
    const {rows}=await this.read();
    return rows.filter(row=>row.account===account).map(visible);
  }

  async settle(account:string,id:string,result:MailTransportOutcome):Promise<MailSubmission>{
    return this.update(rows=>{
      const row=rows.find(item=>item.account===account&&item.messageId===id&&item.status==="pending");
      if(!row)throw Error("发送记录已变化。");
      row.status=result.status;row.code=result.code;
      if(!validate(row))throw Error("Invalid SMTP result");
      return visible(row);
    });
  }

  async reconcile(account:string,id:string,choice:MailReconcileChoice):Promise<void>{
    await this.update(rows=>{
      const row=rows.find(item=>item.account===account&&item.messageId===id&&(item.status==="uncertain"||abandoned(item)));
      if(!row)throw Error("这条记录不是待核对状态，或仍在等待发送结果。");
      if(choice!=="observed_by_user"&&choice!=="retry_allowed")throw Error("无效的人工核对结果。");
      row.status=choice;
    });
  }
}
