import { randomUUID } from "node:crypto";
import {
  parseCampusMailCredentials, parseMailAttachmentId, parseMailSendRequest,
  MAIL_ATTACHMENT_MAX_COUNT, MAIL_ATTACHMENT_TOTAL_BYTES, type MailAttachment,
  type CampusMailCredentials, type MailDraft,
  type MailRecord, type MailIncomingAttachment, type MailSendPreview, type MailSyncState, type MailFolderChoice, type MailFolderHeader, type MailInboxAIStatus,
  type MailDraftSaveInput, type MailSavedDraft, type MailConfirmResult,
  type MailSubmission, type MailReconcileChoice, type MailTransportOutcome,
} from "../../shared/mail-model";
import {deriveForward,deriveReplyAll} from "./mail-derived-draft";
import { ImapInboxReader } from "./mail-imap";
import { SmtpSender,createMailMessageId,isOwnMailMessageId } from "./mail-smtp";
import { CampusMailVault } from "./mail-vault";
import { CampusMailStore, mailTriageBinding } from "./mail-store";
import { CampusMailDraftVault } from "./mail-drafts";
import type {EncryptionProvider} from "./canvas-credentials";
import {parseMailTriage} from "../../shared/mail-ai";
import {parseMailTriageMutation,parseMailTriageSource,type MailTriageNote,type MailTriageSource} from "../../shared/mail-triage-note";
import {MAIL_FOLDER_AI_SCOPE_TTL,parseMailFolderAISelection} from "../../shared/mail-folder-ai";
import {MailSubmissionLedger,submissionFingerprint} from "./mail-submission-ledger";
import { MAIL_INCOMING_EXTENSIONS, saveIncomingMailFile, validIncomingMailDestination } from "./mail-incoming-save";
import {recoverMailAttachment, stageMailAttachment, type StagedMailAttachment} from "./mail-attachments";

const POLL_MINUTES = 10;
const SEND_CONFIRM_WINDOW_MS = 2 * 60 * 1000;

/**
 * Mail authorization, periodic read-only synchronization and explicit send
 * confirmation are separate. SMTP is never called by a scheduled sync.
 */
export class CampusMailService {
  private pending: Promise<MailSyncState> | null = null;
  private sendIntent: {
    id: string; owner: number; revision: number; generation: number; from: string; draft: MailDraft;
    expires: number; attachments: StagedMailAttachment[];
  } | null = null;
  private staged: {owner: number; account: string; files: StagedMailAttachment[]} | null = null;
  private revision = 0;
  private sending = false;
  private interval: ReturnType<typeof setInterval>|null = null;
  private generation = 0;
  private aiScopeRevision = 0;
  private folderChoices = new Map<string, string>();
  private folderScopeRevision=0;
  private folderSnapshot:{
    owner:number;account:string;generation:number;expires:number;rows:Map<string,MailFolderHeader>;
  }|null=null;
  private folderReadRunning = false;
  private attachmentReadRunning = false;
  private incomingSaveReview: {
    owner:number; expires:number; generation:number; record:MailRecord;
    choices:Map<string,{index:number;meta:MailIncomingAttachment;proof:string}>;
  }|null=null;
  private state: MailSyncState = {
    connected:false,email:null,running:false,lastAttempt:null,
    lastSuccess:null,lastError:null,messageCount:0,
  };

  constructor(
    private readonly vault: CampusMailVault,
    private readonly store: CampusMailStore,
    private readonly reader: Pick<ImapInboxReader,"readRecent"> & Partial<Pick<ImapInboxReader,"readBody"|"readReplyHeaders"|"listFolders"|"readAttachmentMetadata"|"readSelectedAttachment">> = new ImapInboxReader(),
    private readonly sender: Pick<SmtpSender,"send"> = new SmtpSender(),
    private readonly notify: () => void = () => {},
    private readonly drafts: CampusMailDraftVault | null = null,
    private readonly submissions: Pick<MailSubmissionLedger,"begin"|"settle"|"list"|"reconcile"> | null = null,
    private readonly triageCrypto: EncryptionProvider|null=null,
  ) {}

  snapshot(): MailSyncState {
    return {...this.state,running:this.pending !== null};
  }

  async initialize(): Promise<void> {
    const saved = await this.vault.load();
    this.state = {...this.state,connected:saved!==null,email:saved?.email ?? null,
      messageCount:saved ? this.store.count(saved.email) : 0};
    this.notify();
  }

  start(isWindowOpen:()=>boolean): void {
    if (this.interval) return;
    this.interval=setInterval(() => {
      if (isWindowOpen() && this.state.connected) void this.sync();
    },POLL_MINUTES*60*1000);
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval=null;
  }

  /** Cancel outstanding read-only sync writes and clear pending send approval. */
  cancel(): void {
    this.generation++;
    this.folderChoices.clear();
    this.folderSnapshot=null;
    this.incomingSaveReview=null;
    this.pending=null;
    this.invalidateCompose();
  }

  async connect(input: unknown): Promise<MailSyncState> {
    const credentials = parseCampusMailCredentials(input);
    // Replacing credentials must invalidate a concurrent compose approval even for the same email.
    this.cancel();
    // First verify real IMAP access; wrong credentials are never persisted.
    const remote = await this.reader.readRecent(credentials);
    await this.vault.save(credentials);
    this.store.merge(credentials.email,remote.uidValidity,remote.messages);
    this.generation++;
    this.folderChoices.clear();
    this.folderSnapshot=null;
    this.invalidateCompose();
    this.state={connected:true,email:credentials.email,running:false,
      lastAttempt:new Date().toISOString(),lastSuccess:new Date().toISOString(),
      lastError:null,messageCount:this.store.count(credentials.email)};
    this.notify();
    return this.snapshot();
  }

  sync(): Promise<MailSyncState> {
    if (this.pending) return this.pending;
    const generation=this.generation;
    const work=this.execute(generation).finally(() => {
      if (this.pending===work) this.pending=null;
      this.notify();
    });
    this.pending=work;
    this.notify();
    return work;
  }

  private async execute(generation:number):Promise<MailSyncState>{
    const attempt=new Date().toISOString();
    this.state={...this.state,lastAttempt:attempt,running:true,lastError:null};
    try {
      const credentials=await this.vault.load();
      if (!credentials) {
        if (generation===this.generation) {
          this.state={connected:false,email:null,running:false,lastAttempt:attempt,
            lastSuccess:null,lastError:null,messageCount:0};
        }
        return this.snapshot();
      }
      const result=await this.reader.readRecent(credentials);
      if (generation!==this.generation) return this.snapshot();
      this.store.merge(credentials.email,result.uidValidity,result.messages);
      this.state={connected:true,email:credentials.email,running:false,
        lastAttempt:attempt,lastSuccess:new Date().toISOString(),
        lastError:null,messageCount:this.store.count(credentials.email)};
      return this.snapshot();
    } catch {
      if (generation===this.generation) {
        this.state={...this.state,running:false,lastAttempt:attempt,
          lastError:"邮箱同步失败。请检查连接、邮箱授权及密码。已有邮件列表保持不变。"};
      }
      return this.snapshot();
    }
  }

  /** Folder metadata is only fetched after an explicit request and never merged into storage. */
  private async readFolderScope<T>(work: (credentials: CampusMailCredentials) => Promise<T>): Promise<T> {
    if (this.folderReadRunning) throw Error("正在读取邮件文件夹，请稍后重试。");
    const generation = this.generation;
    this.folderReadRunning = true;
    try {
      const credentials = await this.vault.load();
      if (!credentials || !this.state.connected || credentials.email !== this.state.email ||
          generation !== this.generation) throw Error();
      const result = await work(credentials);
      if (generation !== this.generation) throw Error();
      return result;
    } catch {
      throw Error("无法读取邮件文件夹。请检查授权和网络，或重新加载文件夹列表。");
    } finally { this.folderReadRunning = false; }
  }

  async discoverFolders(): Promise<MailFolderChoice[]> {
    this.clearFolderSnapshot();
    return this.readFolderScope(async credentials => {
      if (!this.reader.listFolders) throw Error();
      const generation = this.generation;
      const discovered = await this.reader.listFolders(credentials);
      if (generation !== this.generation) throw Error();
      const next = new Map<string, string>();
      const result = discovered.map(folder => {
        const id = randomUUID();
        next.set(id, folder.wireName);
        return { id, label: folder.label };
      });
      this.folderChoices = next;
      return result;
    });
  }

  async previewFolder(id: unknown,owner?:number): Promise<MailFolderHeader[]> {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw Error("无效的邮件文件夹。");
    this.clearFolderSnapshot();
    const scopeRevision=this.folderScopeRevision;
    return this.readFolderScope(async credentials => {
      const name = this.folderChoices.get(id);
      if (!name||/^inbox$/i.test(name)) throw Error();
      const generation=this.generation;
      const remote = await this.reader.readRecent(credentials, name);
      if(generation!==this.generation||scopeRevision!==this.folderScopeRevision)throw Error();
      const rows=new Map<string,MailFolderHeader>();
      const headers=remote.messages.slice(0,50).map(({from,subject,date})=>{
        const header={from,subject,date};
        if(owner===undefined)return header;
        const analysisId=randomUUID();
        rows.set(analysisId,header);
        return {...header,analysisId};
      });
      if(owner!==undefined&&rows.size)this.folderSnapshot={
        owner,account:credentials.email,generation,expires:Date.now()+MAIL_FOLDER_AI_SCOPE_TTL,rows,
      };
      return headers;
    });
  }

  clearFolderSnapshot():void{
    this.folderScopeRevision++;
    this.folderSnapshot=null;
  }

  folderAnalysis(owner:number,raw:unknown):{headers:MailFolderHeader[];verify:()=>Promise<void>}{
    const ids=parseMailFolderAISelection(raw),snapshot=this.folderSnapshot;
    const assertCurrent=()=>{
      if(!snapshot||this.folderSnapshot!==snapshot||snapshot.owner!==owner||
        !this.state.connected||snapshot.account!==this.state.email||snapshot.generation!==this.generation)
        throw Error("邮件文件夹快照已清除或邮箱已切换，请重新选择。");
      if(snapshot.expires<=Date.now()){
        this.folderSnapshot=null;
        throw Error("邮件文件夹快照已过期，请重新选择。");
      }
      return snapshot;
    };
    const current=assertCurrent();
    const headers=ids.map(id=>{
      const row=current.rows.get(id);
      if(!row)throw Error("所选邮件不属于当前文件夹快照。");
      return {...row};
    });
    return {headers,verify:async()=>{
      assertCurrent();
      const saved=await this.vault.load();
      if(saved?.email!==current.account)throw Error("当前邮箱授权已变化。");
      assertCurrent();
    }};
  }

  /** Bind every on-demand read to the cached original and current mailbox generation. */
  private async readSelected<T extends {envelope:import("../../shared/mail-model").MailEnvelope}>(
    record:MailRecord,read:(credentials:CampusMailCredentials,uid:number,validity:number)=>Promise<T>,
  ):Promise<{response:T;source:MailRecord}>{
    if (!record || typeof record !== "object" ||
        typeof record.account !== "string" || !Number.isSafeInteger(record.uid) ||
        !Number.isSafeInteger(record.uidValidity)) throw Error("Invalid mail body selection");
    const generation=this.generation;
    const credentials=await this.vault.load();
    if(!credentials||credentials.email!==record.account||generation!==this.generation)
      throw Error("Mailbox is not authorized for message access");
    const source=this.store.list(credentials.email).find(x=>
      x.uidValidity===record.uidValidity&&x.uid===record.uid);
    if(!source||source.subject!==record.subject||source.from!==record.from||
       source.messageId!==record.messageId||source.date!==record.date||source.receivedAt!==record.receivedAt)
      throw Error("Selected mail header changed before access");
    const response=await read(credentials,source.uid,source.uidValidity);
    if(generation!==this.generation)
      throw Error("Mailbox authorization changed during body access");
    const envelope=response.envelope;
    if(envelope.uid!==source.uid||envelope.uidValidity!==source.uidValidity||
       envelope.subject!==source.subject||envelope.from!==source.from||
       envelope.messageId!==source.messageId||envelope.date!==source.date)
      throw Error("IMAP body identity does not match selected mail");
    return {response,source};
  }

  private async readSelectedText(record:MailRecord):Promise<{body:string;source:MailRecord}>{
    if(!this.reader.readBody)throw Error("Read-only mail body access is unavailable");
    const {response,source}=await this.readSelected(record,this.reader.readBody.bind(this.reader));
    if(typeof response.body!=="string"||!response.body.trim()||response.body.length>2400)
      throw Error("Invalid approved plain-text mail body");
    return {body:response.body,source};
  }

  async readApprovedBody(record:MailRecord):Promise<string>{
    return (await this.readSelectedText(record)).body;
  }

  async previewIncomingAttachments(
    record: MailRecord, approve: (subject: string) => Promise<boolean>, owner?:number,
  ): Promise<MailIncomingAttachment[] | null> {
    if (this.attachmentReadRunning) throw Error("已有附件清单请求正在处理。");
    if (!this.reader.readAttachmentMetadata) throw Error("当前无法读取附件清单。");
    this.attachmentReadRunning = true;
    this.incomingSaveReview = null;
    try {
      const generation = this.generation;
      const credentials = await this.vault.load();
      if (!record || !credentials || credentials.email !== record.account ||
          !Number.isSafeInteger(record.uid) || !Number.isSafeInteger(record.uidValidity) ||
          this.generation !== generation) throw Error("邮箱连接已变化，请重新选择邮件。");
      const check = () => this.currentAttachmentSource(record,generation);
      const source = check();
      if (!await approve(source.subject)) return null;
      check();
      const metadata = await this.reader.readAttachmentMetadata(credentials,source.uid,source.uidValidity);
      check();
      const choices=new Map<string,{index:number;meta:MailIncomingAttachment;proof:string}>();
      const visible=metadata.map(({name,mediaType,encodedBytes,saveProof},index)=>{
        const meta={name,mediaType,encodedBytes};
        if(owner===undefined||!this.reader.readSelectedAttachment||!saveProof||
          !Object.hasOwn(MAIL_INCOMING_EXTENSIONS,mediaType))return meta;
        const saveId=randomUUID();
        choices.set(saveId,{index,meta,proof:saveProof});
        return {...meta,saveId};
      });
      if(owner!==undefined&&choices.size)this.incomingSaveReview={
        owner,expires:Date.now()+120_000,generation,record:{...source},choices,
      };
      return visible;
    } finally { this.attachmentReadRunning = false; }
  }

  private currentAttachmentSource(record:MailRecord,generation:number):MailRecord {
    if(this.generation!==generation)throw Error("邮箱连接已变化，请重新选择邮件。");
    const source=this.store.list(record.account).find(item=>item.uid===record.uid&&item.uidValidity===record.uidValidity);
    if(!source||source.receivedAt!==record.receivedAt||source.messageId!==record.messageId||
      source.subject!==record.subject||source.from!==record.from||source.date!==record.date)
      throw Error("所选邮件已变化，请重新选择。");
    return source;
  }

  async saveReviewedIncomingAttachment(id:unknown,owner:number,
    choose:(metadata:MailIncomingAttachment,extension:string,subject:string)=>Promise<string|null>,
    ownerCurrent:()=>boolean):Promise<boolean>{
    const review=this.incomingSaveReview;
    const choice=typeof id==="string"?review?.choices.get(id):undefined;
    if(!review||!choice||review.owner!==owner||this.attachmentReadRunning||!this.reader.readSelectedAttachment)
      throw Error("附件保存授权无效，请重新查看清单。");
    this.attachmentReadRunning=true;
    review.choices.delete(id as string);
    try{
      const verify=()=>{
        if(this.incomingSaveReview!==review||Date.now()>=review.expires||!ownerCurrent())
          throw Error("附件保存授权已失效，请重新查看清单。");
        return this.currentAttachmentSource(review.record,review.generation);
      };
      const source=verify();
      const credentials=await this.vault.load();
      if(!credentials||credentials.email!==source.account)throw Error("连接邮箱已变化。");
      const extension=MAIL_INCOMING_EXTENSIONS[choice.meta.mediaType];
      verify();
      const destination=await choose({...choice.meta},extension,source.subject);
      if(destination===null)return false;
      verify();
      if(!validIncomingMailDestination(destination,extension))throw Error("请选择对应格式的本地新文件。");
      const bytes=await this.reader.readSelectedAttachment(credentials,source.uid,source.uidValidity,
        choice.index,choice.meta,choice.proof,verify);
      verify();
      await saveIncomingMailFile(destination,extension,bytes,verify);
      return true;
    }finally{this.attachmentReadRunning=false;}
  }

  /** Called only after the native, per-message consent dialog. Does not send or save. */
  async deriveDraft(mode:"reply-all"|"forward",record:MailRecord):Promise<MailDraft>{
    if(mode==="forward"){
      const {body,source}=await this.readSelectedText(record);
      return deriveForward(source,body);
    }
    if(!this.reader.readReplyHeaders)throw Error("Read-only message address access is unavailable");
    const {response,source}=await this.readSelected(record,this.reader.readReplyHeaders.bind(this.reader));
    return deriveReplyAll(source,response.headers);
  }

  inboxAIStatus(): MailInboxAIStatus | null {
    const account = this.state.connected ? this.state.email : null;
    return account ? {account, enabled:this.store.inboxAIAllowed(account)} : null;
  }

  setInboxAI(input: unknown): MailInboxAIStatus {
    const value = input as Partial<MailInboxAIStatus> | null;
    const account = this.inboxAIStatus()?.account;
    if (!account || !value || typeof value !== "object" || Array.isArray(value) ||
        Object.keys(value).length !== 2 || value.account !== account || typeof value.enabled !== "boolean")
      throw Error("邮箱连接已变化或 AI 范围设置无效，请刷新后重试。");
    this.store.setInboxAIAllowed(account, value.enabled);
    this.aiScopeRevision++;
    return {account, enabled:value.enabled};
  }

  private requireAIInbox(account?: string) {
    const policy = this.inboxAIStatus();
    if (!policy?.enabled || (account !== undefined && account !== policy.account))
      throw Error("当前收件箱不允许参与 AI 分析。");
    return policy.account;
  }

  async listAIInbox(): Promise<MailRecord[]> {
    const account = this.requireAIInbox(), generation = this.generation, revision = this.aiScopeRevision;
    const saved = await this.vault.load();
    if (saved?.email !== account || generation !== this.generation || revision !== this.aiScopeRevision)
      throw Error("邮箱或收件箱 AI 范围已变化，请重新选择。");
    this.requireAIInbox(account);
    return this.store.list(account);
  }

  async readAIInboxBody(record: MailRecord): Promise<string> {
    const account = this.requireAIInbox(record.account), revision = this.aiScopeRevision;
    const text = await this.readApprovedBody(record);
    if (revision !== this.aiScopeRevision) throw Error("收件箱 AI 范围已变化，请重新选择。");
    this.requireAIInbox(account);
    return text;
  }

  async list(): Promise<MailRecord[]> {
    const saved=await this.vault.load();
    return saved ? this.store.list(saved.email) : [];
  }

  private async triageGuard(source:MailTriageSource):Promise<()=>void>{
    const generation=this.generation;
    const saved=await this.vault.load();
    const verify=()=>{
      if(generation!==this.generation||saved?.email!==source.account||
        !this.state.connected||this.state.email!==source.account)
        throw Error("邮箱已断开或切换，请重新打开邮件。");
    };
    verify();
    return verify;
  }

  async readTriage(raw:unknown):Promise<MailTriageNote|null>{
    const source=parseMailTriageSource(raw),verify=await this.triageGuard(source);
    const stored=this.store.readTriage(source);
    if(!stored)return null;
    let triage:MailTriageNote["triage"]=null;
    try{
      if(this.triageCrypto&&await this.triageCrypto.isAsyncEncryptionAvailable()){
        const decrypted=await this.triageCrypto.decryptStringAsync(Buffer.from(stored.ciphertext));
        const item=JSON.parse(decrypted.result);
        if(item?.binding===mailTriageBinding(source)&&item?.revision===stored.revision)
          triage=parseMailTriage(item.triage);
      }
    }catch{/* Unreadable local data is not silently replaced; user can delete it. */}
    verify();
    if(this.store.readTriage(source)?.revision!==stored.revision)
      throw Error("本机整理已经修改，请重新打开。");
    return {revision:stored.revision,triage};
  }

  async writeTriage(raw:unknown):Promise<MailTriageNote|null>{
    const {source,revision,triage}=parseMailTriageMutation(raw),verify=await this.triageGuard(source);
    if(!triage){
      this.store.writeTriage(source,revision,null);
      return null;
    }
    if(!this.triageCrypto||!await this.triageCrypto.isAsyncEncryptionAvailable())
      throw Error("系统加密不可用，未保存邮件整理结果。");
    verify();
    const next=randomUUID();
    let ciphertext:Buffer;
    try{
      ciphertext=await this.triageCrypto.encryptStringAsync(JSON.stringify({
        binding:mailTriageBinding(source),revision:next,triage,
      }));
    }catch{throw Error("无法使用系统加密，未保存邮件整理结果。");}
    verify();
    this.store.writeTriage(source,revision,{revision:next,ciphertext});
    return {revision:next,triage};
  }

  async disconnect():Promise<void> {
    const saved=await this.vault.load();
    this.generation++;
    this.folderChoices.clear();
    this.folderSnapshot=null;
    this.incomingSaveReview=null;
    this.pending=null;
    this.invalidateCompose();
    await this.vault.clear();
    // Draft bodies are separate from mail headers and must be purged explicitly.
    try { await this.drafts?.clear(); }
    finally { if (saved) this.store.clear(saved.email); }
    this.state={connected:false,email:null,running:false,
      lastAttempt:null,lastSuccess:null,lastError:null,messageCount:0};
    this.notify();
  }

  /** Drafts are encrypted locally and never synced or sent automatically. */
  async listSavedDrafts(): Promise<MailSavedDraft[]> {
    const generation = this.generation;
    const credentials = await this.vault.load();
    if (!credentials || generation !== this.generation) return [];
    const saved = await this.drafts?.list(credentials.email) ?? [];
    if (generation !== this.generation) throw Error("Mailbox authorization changed");
    return saved;
  }

  async saveDraft(input: unknown): Promise<MailSavedDraft> {
    const generation = this.generation;
    const credentials = await this.vault.load();
    if (!credentials || generation !== this.generation)
      throw Error("Connect your mailbox before saving a draft");
    if (!this.drafts) throw Error("Encrypted draft storage is unavailable");
    const saved = await this.drafts.save(credentials.email, input as MailDraftSaveInput);
    if (generation !== this.generation) throw Error("Mailbox authorization changed");
    return saved;
  }

  async deleteDraft(id: unknown): Promise<void> {
    const generation = this.generation;
    const credentials = await this.vault.load();
    if (!credentials || generation !== this.generation)
      throw Error("Connect your mailbox before deleting a draft");
    if (!this.drafts) throw Error("Encrypted draft storage is unavailable");
    await this.drafts.remove(credentials.email, id);
    if (generation !== this.generation) throw Error("Mailbox authorization changed");
  }

  private invalidateCompose(): void {
    this.revision++;
    this.sendIntent = null;
    this.staged = null;
  }

  cancelCompose(owner: number, keepFiles = false): void {
    // Also invalidates a picker or confirmation that is still awaiting user interaction.
    this.revision++;
    if (this.sendIntent?.owner === owner) this.sendIntent = null;
    if (!keepFiles && this.staged?.owner === owner) this.staged = null;
  }

  /** The picker is provided by Main. Never accept paths or bytes from the renderer. */
  async pickAttachment(owner: number, pick: () => Promise<string | null>): Promise<MailAttachment[]> {
    const generation = this.generation;
    const account = this.state.email;
    if (!account || !this.state.connected) throw new Error("请先连接邮箱。");
    const revision = ++this.revision;
    this.sendIntent = null;
    const current = this.staged?.owner === owner && this.staged.account === account ? this.staged.files : [];
    if (current.length >= MAIL_ATTACHMENT_MAX_COUNT) throw new Error("最多附上 5 个文件。");
    const check = () => {
      if (revision !== this.revision || generation !== this.generation || account !== this.state.email) {
        throw new Error("草稿或邮箱已有变化，请重新选择附件。");
      }
    };
    const path = await pick();
    check();
    if (!path) return current.map(({summary}) => ({...summary}));
    const selected = await stageMailAttachment(path);
    check();
    if (current.some(file => file.path === path ||
        (file.summary.name === selected.summary.name && file.sha256 === selected.sha256))) {
      throw new Error("此文件已添加。");
    }
    const files = [...current, selected];
    if (files.reduce((sum, {summary}) => sum + summary.bytes, 0) > MAIL_ATTACHMENT_TOTAL_BYTES) {
      throw new Error("附件合计不能超过 10 MiB。");
    }
    this.staged = {owner, account, files};
    return files.map(({summary}) => ({...summary}));
  }

  removeAttachment(owner: number, input: unknown): MailAttachment[] {
    const id = parseMailAttachmentId(input);
    if (this.staged?.owner !== owner || !this.staged.files.some(file => file.summary.id === id)) {
      throw new Error("此附件不属于当前草稿。");
    }
    this.cancelCompose(owner, true);
    this.staged.files = this.staged.files.filter(file => file.summary.id !== id);
    return this.staged.files.map(({summary}) => ({...summary}));
  }

  /** Snapshot the draft and its exact ordered selection; no file paths or hashes leave Main. */
  async prepareSend(input: unknown, owner = 0): Promise<MailSendPreview> {
    const revision = ++this.revision;
    this.sendIntent = null;
    if (this.sending) throw new Error("请先完成或取消正在处理的发送。");
    const generation = this.generation;
    const {draft, attachmentIds} = parseMailSendRequest(input);
    const saved = await this.vault.load();
    if (!saved || saved.email !== this.state.email || generation !== this.generation || revision !== this.revision) {
      throw new Error("邮箱或草稿已变化，请重新预览。");
    }
    const files = this.staged?.owner === owner && this.staged.account === saved.email ? this.staged.files : [];
    if (files.length !== attachmentIds.length || files.some((file, i) => file.summary.id !== attachmentIds[i])) {
      throw new Error("附件选择已变化，请重新核对。");
    }
    const intent = {id: randomUUID(), owner, revision, generation, from: saved.email, draft,
      expires: Date.now() + SEND_CONFIRM_WINDOW_MS, attachments: [...files]};
    this.sendIntent = intent;
    return this.preview(intent);
  }

  private preview(intent: NonNullable<CampusMailService["sendIntent"]>): MailSendPreview {
    return {...intent.draft, to:[...intent.draft.to],
      ...(intent.draft.cc?{cc:[...intent.draft.cc]}:{}),
      ...(intent.draft.bcc?{bcc:[...intent.draft.bcc]}:{}), from: intent.from, confirmationId: intent.id,
      expiresAt: new Date(intent.expires).toISOString(),
      attachments: intent.attachments.map(({summary}) => ({...summary}))};
  }

  async listSubmissions():Promise<MailSubmission[]>{
    const generation=this.generation;
    const saved=await this.vault.load();
    if(!saved||saved.email!==this.state.email)return [];
    if(!this.submissions)throw Error("本机加密发送记录不可用。");
    const entries=await this.submissions.list(saved.email);
    if(generation!==this.generation||saved.email!==this.state.email)throw Error("邮箱授权已变化。");
    return entries;
  }

  async reconcileSubmission(id:unknown,choice:unknown,
    approve:(entry:MailSubmission,choice:MailReconcileChoice)=>Promise<boolean>):Promise<boolean>{
    if(!this.submissions||!isOwnMailMessageId(id)||(choice!=="observed_by_user"&&choice!=="retry_allowed"))
      throw Error("无效的发送核对请求。");
    if(this.sending)throw Error("本次发送尚未结束，请稍等。");
    const generation=this.generation,account=this.state.email;
    const entry=(await this.listSubmissions()).find(item=>item.messageId===id&&item.status==="uncertain");
    if(!account||!entry||generation!==this.generation||account!==this.state.email)
      throw Error("此记录已变化或不属于当前邮箱。");
    if(!await approve(entry,choice))return false;
    if(generation!==this.generation||account!==this.state.email||this.sending)
      throw Error("邮箱或发送记录已变化，请重新核对。");
    await this.submissions.reconcile(account,id,choice);
    return true;
  }

  async confirmSend(id: unknown, owner: number, approve: (preview: MailSendPreview) => Promise<boolean>):
    Promise<MailConfirmResult> {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid email send confirmation");
    const intent = this.sendIntent;
    if (intent?.owner === owner) this.sendIntent = null; // one use, even on rejection or SMTP errors.
    if (this.sending || !intent || intent.id !== id || intent.owner !== owner || intent.expires < Date.now()) {
      throw new Error("Mail confirmation expired. Preview and confirm the draft again");
    }
    this.sending = true;
    try {
      if (!await approve(this.preview(intent))) return {kind:"canceled"};
      const check = () => {
        if (intent.generation !== this.generation || intent.revision !== this.revision ||
            intent.from !== this.state.email || intent.expires < Date.now()) {
          throw new Error("邮箱、草稿或确认已变化，请重新预览。");
        }
      };
      check();
      const credentials = await this.vault.load();
      if (!credentials || credentials.email !== intent.from) throw new Error("Mailbox changed; compose the message again");
      const attachments = await Promise.all(intent.attachments.map(recoverMailAttachment));
      check();
      if(!this.submissions)throw Error("本机加密发送记录不可用；未尝试发送。");
      const messageId=createMailMessageId();
      const reserved=await this.submissions.begin(credentials.email,submissionFingerprint(intent.draft,attachments),messageId);
      let result:MailTransportOutcome;
      try{check();}
      catch(error){
        await this.submissions.settle(credentials.email,messageId,{status:"not_submitted",code:null});
        throw error;
      }
      try{result=await this.sender.send(credentials,intent.draft,attachments,messageId,check);}
      catch{result={status:"uncertain",code:null};}
      if(result.status==="accepted"&&this.staged?.owner===owner&&this.revision===intent.revision)this.staged=null;
      try{
        return {kind:"result",entry:await this.submissions.settle(credentials.email,messageId,result),recorded:true};
      }catch{
        // Do not report failure after a known successful DATA reply. The
        // persisted pending record still prevents duplicate submission.
        return {kind:"result",entry:{...reserved,...result},recorded:false};
      }
    } finally {
      this.sending = false;
    }
  }
}
