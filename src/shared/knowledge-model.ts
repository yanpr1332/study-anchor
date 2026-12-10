export type KnowledgeFormat = "markdown" | "text" | "pdf" | "html" | "latex" | "docx" | "pptx" | "srt" | "vtt" | "ocr-image" | "ocr-pdf";
export interface KnowledgeDocument {
  id: string;
  title: string;
  format: KnowledgeFormat;
  /** Only present for notes authored inside the application, without a disk original. */
  sourceKind?: "local-note" | "web-excerpt";
  contentHash: string;
  byteLength: number;
  chunkCount: number;
  importedAt: string;
  updatedAt: string;
  revision: number;
  /** Actual PDF page or PPTX slide count; null for unpaginated sources. */
  pageCount: number | null;
}
/** No filesystem paths are accepted through the renderer's lifecycle IPC. */
export interface KnowledgeBatchImportItem {
  title:string;
  status:"added"|"updated"|"unchanged"|"failed"|"duplicate";
  documentId?:string;
  reason?:string;
}
export interface KnowledgeBatchImportResult {
  selected:number;
  items:KnowledgeBatchImportItem[];
}
export interface KnowledgeFolderPreview {
  id:string;
  entries:Array<{index:number;label:string;byteLength:number}>;
  truncated:boolean;
  unreadable:number;
  maxSelected:number;
}
export interface KnowledgeFolderSelection { id:string;indices:number[]; }
export interface KnowledgeSourceAuditEntry {
  documentId:string;
  title:string;
  revision:number;
  status:"changed"|"unchanged"|"missing"|"unreadable"|"stale"|"local-note"|"web-excerpt";
  /** SHA-256 of the exact disk material checked, used only to prevent racey refresh. */
  observedHash?:string;
  /** Formats indexed from extracted text may not prove original file identity. */
  relinkUnsupported?:true;
  /** Re-run the dedicated OS picker flow; audits do not run OCR. */
  refreshUnsupported?:true;
}
export interface KnowledgeSourceRelinkRequest {
  documentId:string;
  expectedRevision:number;
}
export type KnowledgeSourceRelinkResult="relinked"|"unchanged"|"cancelled";
export interface KnowledgeSourceRefreshRequest {
  documentId:string;
  expectedRevision:number;
  observedHash:string;
}
export interface KnowledgeSourceRefreshItem {
  documentId:string;
  title:string;
  status:"updated"|"unchanged"|"failed";
  reason?:string;
}
export interface KnowledgeSourceRefreshResult {
  items:KnowledgeSourceRefreshItem[];
}
export interface KnowledgeSnapshot extends KnowledgeDocument {
  /** An indexed local copy; the original on disk is never rewritten. */
  text: string;
  sourcePath: string;
  /** User-provided, inert HTTP(S) citation; not a fetch target. */
  sourceUrl?: string;
}
export interface KnowledgeSearchHit {
  documentId: string;
  documentTitle: string;
  documentRevision: number;
  ordinal: number;
  excerpt: string;
  pageNumber: number | null;
  matchType?: "exact" | "fuzzy" | "semantic";
}
/** Report the search that actually ran, independently of installed model status. */
export type KnowledgeSearchMode = "auto" | "lexical";
export type KnowledgeSearchReport = { hits: KnowledgeSearchHit[] } & (
  | { mode: "hybrid"; fallback?: never }
  | { mode: "lexical"; fallback: "requested" | "model-unavailable" | "no-index" |
      "query-unencodable" | "inference-failed" | "model-changed" }
);
/** Read-only status from the exact Python executable Main will use for ONNX.
 * Checks dependencies/CPU provider, NOT model accuracy or installed weights. */
export interface KnowledgeNeuralRuntimeStatus {
  ready:boolean;
  source:"managed"|"custom"|"system";
  reason:"ready"|"missing-python"|"invalid-config"|"unsupported-python"|
    "missing-packages"|"cpu-provider-unavailable"|"runtime-unavailable"|
    "timeout"|"invalid-response";
  pythonVersion:string|null;
  missing:("numpy"|"onnxruntime"|"transformers")[];
}
export interface KnowledgeEmbeddingStatus {
  model: {
    id:string;revision:string;dimension:number;
    format:"float32-l2";protocol:"passage-query-v1";
  }|null;
  indexed:number;
  total:number;
  /** Persisted, revision-pinned passages with no dictionary vocabulary. */
  skipped?:number;
  /** Not yet indexed or explicitly classified as unencodable. */
  pending?:number;
  /** Index worker state; unavailable in older builds. */
  installed?:boolean;
  running?:boolean;
  engine?:"static-word-vectors"|"onnx-e5"|"onnx-bge"|null;
  error?:string|null;
}
export interface KnowledgeRetrievalScores {
  precisionAt5:number;
  recallAt10:number;
  mrrAt10:number;
}
/** A bounded, local-only page of evidence to support human relevance labelling. */
export interface KnowledgeEvidenceCatalogPage {
  total:number;
  items:Array<{evidenceKey:string;title:string;pageNumber:number|null;excerpt:string}>;
}
export interface KnowledgeLabelsSaveResult {path:string;cases:number;}
export interface KnowledgeLocalLabels {
  schema:1;
  cases:Array<{id:string;query:string;relevant:string[]}>;
}
export interface KnowledgeEvidenceExportResult {
  path:string;
  exported:number;
  total:number;
  truncated:boolean;
}
export interface KnowledgeEvaluationReport {
  cases:number;
  modelId:string;
  modelRevision:string;
  indexed:number;skipped:number;pending:number;
  semanticCases:number;
  baseline:KnowledgeRetrievalScores;
  hybrid:KnowledgeRetrievalScores;
  latencyMs:{
    lexicalP50:number;lexicalP95:number;
    hybridP50:number;hybridP95:number;
  };
}
export interface KnowledgePassage {
  documentId: string;
  documentTitle: string;
  revision: number;
  ordinal: number;
  pageNumber: number | null;
  body: string;
}
export const KNOWLEDGE_DB_SCHEMA_VERSION=13;
export const CHOICE_OPTION_MAX=300;
export const CHOICE_DISTRACTOR_COUNT=3;
export const REVIEW_CHOICES_INVALID="请填写三个互不重复、也不同于正确答案的选项；每项最多 300 字。";
export const REVIEW_CHOICES_CONFLICT="这份资料已有同名复习卡，请在复习页编辑原卡的题型或选项。";
export const REVIEW_CARD_EDIT_CHANGED="卡片已改变或删除，请重新打开编辑。";
export const REVIEW_CARD_CHANGED="卡片已更新，请重新核对题目和答案后再评分。";
export type ReviewRating = "again" | "hard" | "good" | "easy";
export interface KnowledgeReviewCard {
  id: string;
  documentId: string;
  documentTitle: string;
  sourceOrdinal: number;
  evidence: string;
  sourceHash: string;
  sourcePage: number | null;
  needsReview: boolean;
  question: string;
  answer: string;
  distractors?:string[];
  intervalDays: number;
  reviewCount: number;
  nextDue: string;
  createdAt: string;
  updatedAt: string;
}
export interface ReviewCardInput { documentId: string; sourceOrdinal: number; question: string; answer: string; distractors?:string[]; }
/** User-authored text may change without resetting scheduling or rating history. */
export interface ReviewCardEditInput {
  id:string;question:string;answer:string;expectedUpdatedAt:string;distractors?:string[]|null;
}
/** Deliberately acknowledge replacement of old evidence with a newly seen revision. */
export interface ReviewCardRebindInput {
  id:string;sourceOrdinal:number;expectedDocumentRevision:number;
  expectedUpdatedAt:string;confirmation:"CONFIRM_CURRENT_SOURCE_EVIDENCE";
}
export interface ReviewCardEvidenceHistory {
  sourceOrdinal:number;evidence:string;sourceHash:string;
  sourcePage:number|null;archivedAt:string;
}
export type ReviewScheduleInput = {
  id:string;expectedUpdatedAt:string;
} & ({action:"set";date:string}|{action:"tomorrow"});
export const REVIEW_SCHEDULE_CHANGED="复习卡已更新或删除，请重新打开日期设置。";
export const REVIEW_SCHEDULE_INVALID_DATE="请选择有效的复习日期（UTC），不能早于今天。";
export const REVIEW_SCHEDULE_ALREADY_RATED="今天已经评价过这张卡，请选择明天或更晚的日期。";

export interface ReviewProgress { due: number; total: number; reviewedToday: number; }

export function requireKnowledgeId(value: unknown): string {
  if (typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("Invalid knowledge identifier");
  }
  return value;
}

export function parseKnowledgeQuery(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 120 ||
      /[\x00-\x1f\x7f]/.test(value)) throw new Error("Search must contain 1–120 characters");
  return value.trim();
}

function requireCardText(value: unknown, maxLength: number): string {
  if (typeof value !== "string" || !value.trim() ||
      value.length > maxLength || /\x00/.test(value)) {
    throw new Error("Invalid review question or answer");
  }
  return value.trim();
}

/** The existing answer is the only correct option; user-authored distractors
 * are not generated from unrelated cards. Main validates again before saving. */
export function parseChoiceDistractors(value:unknown,answer:string):string[]{
  const eligible=(item:unknown):item is string=>typeof item==="string"&&
    item.length<=CHOICE_OPTION_MAX&&!!item.trim()&&!/[\x00-\x1f\x7f]/u.test(item);
  if(!eligible(answer)||!Array.isArray(value)||value.length!==CHOICE_DISTRACTOR_COUNT||
    !Array.from(value).every(eligible))throw Error(REVIEW_CHOICES_INVALID);
  const options=value.map((option:string)=>option.trim());
  const normalized=[answer,...options].map(option=>option.normalize("NFKC").toLowerCase()
    .replace(/\s+/gu," ").trim());
  if(new Set(normalized).size!==normalized.length)throw Error(REVIEW_CHOICES_INVALID);
  return options;
}

export function parseReviewCardInput(value: unknown): ReviewCardInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid review card request");
  }
  const data = value as Record<string, unknown>;
  const keys=Object.keys(data).sort().join(",");
  if ((keys!=="answer,documentId,question,sourceOrdinal"&&
       keys!=="answer,distractors,documentId,question,sourceOrdinal")||
      !Number.isSafeInteger(data.sourceOrdinal) || (data.sourceOrdinal as number) < 0) {
    throw new Error("Invalid review card request");
  }
  const answer=requireCardText(data.answer,2000);
  return {
    documentId: requireKnowledgeId(data.documentId),
    sourceOrdinal: data.sourceOrdinal as number,
    question: requireCardText(data.question, 500),
    answer,
    ...(Object.hasOwn(data,"distractors")?
      {distractors:parseChoiceDistractors(data.distractors,answer)}:{}),
  };
}

function requireCardRevision(value:unknown):string{
  if(typeof value!=="string"||value.length>40||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)||
    Number.isNaN(Date.parse(value)))throw Error("Invalid review card edit revision");
  return value;
}
export function parseReviewCardEdit(raw:unknown):ReviewCardEditInput{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))
    throw Error("Invalid review card edit");
  const v=raw as Record<string,unknown>;
  const keys=Object.keys(v).sort().join(",");
  if(keys!=="answer,expectedUpdatedAt,id,question"&&keys!=="answer,distractors,expectedUpdatedAt,id,question")
    throw Error("Invalid review card edit");
  const answer=requireCardText(v.answer,2000);
  return {id:requireKnowledgeId(v.id),question:requireCardText(v.question,500),answer,
    expectedUpdatedAt:requireCardRevision(v.expectedUpdatedAt),
    ...(Object.hasOwn(v,"distractors")?
      {distractors:v.distractors===null?null:parseChoiceDistractors(v.distractors,answer)}:{})};
}
export function parseReviewCardRebind(raw:unknown):ReviewCardRebindInput{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))
    throw Error("Invalid review card evidence confirmation");
  const v=raw as Record<string,unknown>;
  if(Object.keys(v).sort().join(",")!==
    "confirmation,expectedDocumentRevision,expectedUpdatedAt,id,sourceOrdinal"||
    v.confirmation!=="CONFIRM_CURRENT_SOURCE_EVIDENCE"||
    !Number.isSafeInteger(v.sourceOrdinal)||(v.sourceOrdinal as number)<0||
    (v.sourceOrdinal as number)>2500||
    !Number.isSafeInteger(v.expectedDocumentRevision)||
    (v.expectedDocumentRevision as number)<1)
    throw Error("Invalid review card evidence confirmation");
  return {id:requireKnowledgeId(v.id),
    sourceOrdinal:v.sourceOrdinal as number,
    expectedDocumentRevision:v.expectedDocumentRevision as number,
    expectedUpdatedAt:requireCardRevision(v.expectedUpdatedAt),
    confirmation:"CONFIRM_CURRENT_SOURCE_EVIDENCE"};
}

export function parseReviewSchedule(raw:unknown,now:Date):{
  id:string;expectedUpdatedAt:string;date:string;
}{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))
    throw Error("Invalid review schedule request");
  const data=raw as Record<string,unknown>,keys=Object.keys(data).sort().join(",");
  let date:string;
  if(data.action==="tomorrow"&&keys==="action,expectedUpdatedAt,id")date=dueDay(now,1);
  else if(data.action==="set"&&keys==="action,date,expectedUpdatedAt,id"){
    if(typeof data.date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(data.date))
      throw Error(REVIEW_SCHEDULE_INVALID_DATE);
    date=data.date;
    const parsed=new Date(date+"T00:00:00.000Z");
    if(!Number.isFinite(parsed.getTime())||utcDay(parsed)!==date||date<utcDay(now))
      throw Error(REVIEW_SCHEDULE_INVALID_DATE);
  }else throw Error("Invalid review schedule request");
  return {id:requireKnowledgeId(data.id),expectedUpdatedAt:requireCardRevision(data.expectedUpdatedAt),date};
}

export function parseReviewRating(value: unknown): ReviewRating {
  if (value !== "again" && value !== "hard" && value !== "good" && value !== "easy") {
    throw new Error("Invalid review rating");
  }
  return value;
}

/** Deterministic day-based Alpha scheduler; NOT an FSRS implementation. */
export function nextReviewInterval(previous: number, rating: ReviewRating): number {
  if (rating === "again") return 1;
  if (previous < 1) return rating === "hard" ? 2 : rating === "good" ? 4 : 7;
  const factor = rating === "hard" ? 1.5 : rating === "good" ? 2.2 : 3;
  return Math.min(365, Math.max(1, Math.ceil(previous * factor)));
}

export function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}
export function dueDay(now: Date, days: number): string {
  const today = new Date(`${utcDay(now)}T00:00:00.000Z`);
  today.setUTCDate(today.getUTCDate() + days);
  return utcDay(today);
}

/** Paths are local userData snapshots, never exported remotely. */
export interface BackupResult {
  folder: string;
  createdAt: string;
  databases: string[];
  encryption: "none";
  originals?:number;
}
