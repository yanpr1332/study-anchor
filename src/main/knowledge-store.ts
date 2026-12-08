import type {NotionNotePlan} from "../shared/notion-import-model";
import {MAX_REVIEW_MISTAKES,parseReviewMistakeSave,REVIEW_MISTAKE_ERRORS,type ReviewMistake} from "../shared/review-mistake-model";
import {AI_REVIEW_ERRORS} from "../shared/knowledge-ai-card";
import {excerptWithTranscriptTime,parseTimedTranscript,transcriptCueHeader} from "../shared/timed-transcript";
import {parseWebExcerpt,webExcerptSourcePath,webExcerptUrl} from "../shared/web-excerpt";
import {isOwnedNoteSource,parseQuickCapture} from "../shared/quick-capture-model";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import {
  KNOWLEDGE_DB_SCHEMA_VERSION,REVIEW_CARD_CHANGED,REVIEW_CARD_EDIT_CHANGED,REVIEW_CHOICES_CONFLICT,
  parseChoiceDistractors,dueDay, nextReviewInterval, parseKnowledgeQuery, parseReviewCardInput,
  parseReviewCardEdit,parseReviewCardRebind,parseReviewRating,parseReviewSchedule,requireKnowledgeId,utcDay,
  REVIEW_SCHEDULE_ALREADY_RATED,REVIEW_SCHEDULE_CHANGED,
  type KnowledgeDocument, type KnowledgeSnapshot, type KnowledgeSearchHit, type KnowledgeSearchReport,
  type KnowledgeReviewCard, type ReviewProgress, type ReviewRating, type KnowledgePassage,
  type ReviewCardEvidenceHistory,
} from "../shared/knowledge-model";
import {extractKnowledgeText,fuzzyCandidateExpression,fuzzySubstringMatch,normalizeFuzzy}
  from "../shared/knowledge-search-text";
import {
  encodeEmbedding,embeddingCosine,fuseKnowledgeHits,parseLocalEmbeddingModel,
  passageHash,sameEmbeddingModel,MAX_EMBED_BATCH,MAX_LOCAL_EMBEDDINGS,NoOfflineVocabularyError,
  type LocalEmbeddingModel,type LocalEmbeddingProvider,
} from "./knowledge-embeddings";
import {GRAPH_EDGE_AI_ERRORS,parseGraphEdgePair} from "../shared/knowledge-ai-graph-edge";
import {suggestCrossDocumentLinks} from "./knowledge-graph-suggestions";
import {parseGraphNode,parseGraphNodeEdit,parseGraphEdge,parseGraphEdgeEdit,
  GRAPH_EDGE_EDIT_CHANGED,GRAPH_EDGE_EDIT_DUPLICATE,GRAPH_EDGE_EDIT_UNAVAILABLE,
  parseGraphMerge,parseGraphMergeConfirm,GRAPH_MERGE_CHANGED,GRAPH_MERGE_CONFLICT,GRAPH_MERGE_STALE,
  type GraphMergePreview,type GraphMergedSource,type GraphLinkSuggestion,type GraphEdgeCitation,parseGraphLinkConfirm,GRAPH_LINK_CHANGED,
  type KnowledgeGraphSnapshot,type GraphNode,type GraphEdge} from "../shared/knowledge-graph-model";

const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
const CHUNK_LENGTH = 1100;
const CHUNK_OVERLAP = 100;
const MAX_CHUNKS = 2500;

interface DocumentRow {
  id: string; title: string; format: "markdown"|"text"|"pdf"|"pptx"|"ocr-image"|"ocr-pdf";page_count:number|null;
  source_path:string;
  content_hash: string; byte_length: number; chunk_count: number;
  imported_at: string; updated_at: string; revision: number;
}
interface CardRow {
  id:string; document_id:string; title:string; source_ordinal:number;
  evidence:string; source_hash:string; source_page:number|null; needs_review:number;
  question:string;answer:string;distractors_json:string|null;interval_days:number;review_count:number;
  next_due:string;created_at:string;updated_at:string;
}
function fromDocument(row: DocumentRow):KnowledgeDocument {
  const web=webExcerptUrl(row.source_path);
  return {
    id:row.id,title:row.title,format:row.format==="text"&&!web?
      /\.srt$/i.test(row.source_path)?"srt":/\.vtt$/i.test(row.source_path)?"vtt":/\.docx$/i.test(row.source_path)?"docx":/\.(?:html?|tex|latex)$/i.test(row.source_path)?
        /\.html?$/i.test(row.source_path)?"html":"latex":"text":row.format,
    contentHash:row.content_hash,byteLength:row.byte_length,chunkCount:row.chunk_count,
    importedAt:row.imported_at,updatedAt:row.updated_at,revision:row.revision,
    pageCount:row.page_count??null,
    ...(isOwnedNoteSource(row.source_path)?{sourceKind:"local-note" as const}:
      web?{sourceKind:"web-excerpt" as const}:{}),
  };
}
function fromCard(row:CardRow):KnowledgeReviewCard {
  return {
    id:row.id,documentId:row.document_id,documentTitle:row.title,
    sourceOrdinal:row.source_ordinal,evidence:row.evidence,
    sourceHash:row.source_hash,sourcePage:row.source_page??null,
    needsReview:row.needs_review===1,
    question:row.question,answer:row.answer,
    ...(row.distractors_json===null?{}:
      {distractors:parseChoiceDistractors(JSON.parse(row.distractors_json),row.answer)}),
    intervalDays:row.interval_days,reviewCount:row.review_count,
    nextDue:row.next_due,createdAt:row.created_at,updatedAt:row.updated_at,
  };
}
function chunks(text:string):string[] {
  const units=Array.from(text);
  const out:string[]=[];
  const step=CHUNK_LENGTH-CHUNK_OVERLAP;
  for(let pos=0;pos<units.length;pos+=step) {
    out.push(units.slice(pos,pos+CHUNK_LENGTH).join(""));
    if(out.length>MAX_CHUNKS)throw new Error("Document exceeds knowledge index chunk limit");
    if(pos+CHUNK_LENGTH>=units.length)break;
  }
  return out;
}

export class KnowledgeStore {
  private readonly db:DatabaseSync;
  constructor(path:string) {
    if(path!==":memory:")mkdirSync(dirname(path),{recursive:true});
    this.db=new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000");
    if(path!==":memory:")this.db.exec("PRAGMA journal_mode=WAL");
    this.migrate();
  }
  private migrate():void{
    const version=(this.db.prepare("PRAGMA user_version").get() as {user_version:number}).user_version;
    if(version>KNOWLEDGE_DB_SCHEMA_VERSION)throw new Error("Knowledge database is from a newer application");
    if(version===0){this.db.exec("BEGIN IMMEDIATE");
    try{
      this.db.exec(`
        CREATE TABLE knowledge_documents(
          id TEXT PRIMARY KEY, source_path TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL, format TEXT NOT NULL CHECK(format IN ('markdown','text')),
          content TEXT NOT NULL, content_hash TEXT NOT NULL,
          byte_length INTEGER NOT NULL, chunk_count INTEGER NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1,
          imported_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE knowledge_chunks(
          id INTEGER PRIMARY KEY, document_id TEXT NOT NULL
            REFERENCES knowledge_documents(id) ON DELETE CASCADE,
          ordinal INTEGER NOT NULL, body TEXT NOT NULL,
          UNIQUE(document_id,ordinal)
        );
        CREATE INDEX knowledge_chunks_document ON knowledge_chunks(document_id,ordinal);
        CREATE VIRTUAL TABLE knowledge_fts USING fts5(
          body, content='knowledge_chunks', content_rowid='id', tokenize='trigram'
        );
        CREATE TRIGGER knowledge_chunk_insert AFTER INSERT ON knowledge_chunks BEGIN
          INSERT INTO knowledge_fts(rowid,body) VALUES (new.id,new.body);
        END;
        CREATE TRIGGER knowledge_chunk_delete AFTER DELETE ON knowledge_chunks BEGIN
          INSERT INTO knowledge_fts(knowledge_fts,rowid,body)
          VALUES('delete',old.id,old.body);
        END;
        CREATE TRIGGER knowledge_chunk_update AFTER UPDATE OF body ON knowledge_chunks BEGIN
          INSERT INTO knowledge_fts(knowledge_fts,rowid,body)
          VALUES('delete',old.id,old.body);
          INSERT INTO knowledge_fts(rowid,body) VALUES(new.id,new.body);
        END;
        CREATE TABLE knowledge_cards(
          id TEXT PRIMARY KEY, document_id TEXT NOT NULL
            REFERENCES knowledge_documents(id) ON DELETE CASCADE,
          source_ordinal INTEGER NOT NULL, evidence TEXT NOT NULL,
          source_hash TEXT NOT NULL, needs_review INTEGER NOT NULL DEFAULT 0,
          question TEXT NOT NULL, answer TEXT NOT NULL,
          interval_days INTEGER NOT NULL DEFAULT 0, review_count INTEGER NOT NULL DEFAULT 0,
          next_due TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          UNIQUE(document_id,question)
        );
        CREATE INDEX knowledge_cards_due ON knowledge_cards(next_due);
        CREATE TABLE knowledge_review_attempts(
          card_id TEXT NOT NULL REFERENCES knowledge_cards(id) ON DELETE CASCADE,
          review_day TEXT NOT NULL, rating TEXT NOT NULL
            CHECK(rating IN ('again','hard','good','easy')),
          interval_days INTEGER NOT NULL, reviewed_at TEXT NOT NULL,
          PRIMARY KEY(card_id,review_day)
        );
        PRAGMA user_version=1;
      `);
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=1){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec(`
          CREATE TABLE knowledge_pdf_sources(
            document_id TEXT PRIMARY KEY REFERENCES knowledge_documents(id) ON DELETE CASCADE,
            file_hash TEXT NOT NULL,
            page_count INTEGER NOT NULL CHECK(page_count BETWEEN 1 AND 120)
          );
          CREATE TABLE knowledge_chunk_pages(
            document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
            ordinal INTEGER NOT NULL,
            page_number INTEGER NOT NULL CHECK(page_number BETWEEN 1 AND 120),
            PRIMARY KEY(document_id,ordinal)
          );
          ALTER TABLE knowledge_cards ADD COLUMN source_page INTEGER;
          PRAGMA user_version=2;
        `);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=2){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec(`
          CREATE TABLE knowledge_graph_nodes(
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
            source_ordinal INTEGER NOT NULL,
            source_revision INTEGER NOT NULL,
            source_page INTEGER,
            source_hash TEXT NOT NULL,
            evidence TEXT NOT NULL,
            title TEXT NOT NULL,
            note TEXT NOT NULL,
            needs_review INTEGER NOT NULL DEFAULT 0 CHECK(needs_review IN (0,1)),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(document_id,source_ordinal,title)
          );
          CREATE INDEX knowledge_graph_nodes_doc ON knowledge_graph_nodes(document_id);
          CREATE TABLE knowledge_graph_edges(
            id TEXT PRIMARY KEY,
            source_id TEXT NOT NULL REFERENCES knowledge_graph_nodes(id) ON DELETE CASCADE,
            target_id TEXT NOT NULL REFERENCES knowledge_graph_nodes(id) ON DELETE CASCADE,
            relation TEXT NOT NULL CHECK(relation IN ('related','supports','contrasts')),
            note TEXT NOT NULL,
            status TEXT NOT NULL CHECK(status IN ('pending','confirmed')),
            created_at TEXT NOT NULL,
            CHECK(source_id<>target_id),
            UNIQUE(source_id,target_id,relation)
          );
          CREATE INDEX knowledge_graph_edges_target ON knowledge_graph_edges(target_id);
          PRAGMA user_version=3;
        `);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=3){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec(`
          CREATE TABLE knowledge_vector_config(
            key INTEGER PRIMARY KEY CHECK(key=1),
            model_id TEXT NOT NULL,model_revision TEXT NOT NULL,
            dimension INTEGER NOT NULL CHECK(dimension BETWEEN 2 AND 2048),
            format TEXT NOT NULL CHECK(format='float32-l2'),
            protocol TEXT NOT NULL CHECK(protocol='passage-query-v1')
          );
          CREATE TABLE knowledge_vectors(
            chunk_id INTEGER PRIMARY KEY REFERENCES knowledge_chunks(id)
              ON DELETE CASCADE,
            document_id TEXT NOT NULL REFERENCES knowledge_documents(id)
              ON DELETE CASCADE,
            document_revision INTEGER NOT NULL,
            passage_hash TEXT NOT NULL,
            model_id TEXT NOT NULL,model_revision TEXT NOT NULL,
            dimension INTEGER NOT NULL CHECK(dimension BETWEEN 2 AND 2048),
            vector BLOB NOT NULL CHECK(length(vector)=dimension*4)
          );
          CREATE INDEX knowledge_vectors_doc ON knowledge_vectors(document_id);
          PRAGMA user_version=4;
        `);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=4){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec(`
          CREATE TABLE knowledge_vector_skips(
            chunk_id INTEGER PRIMARY KEY REFERENCES knowledge_chunks(id)
              ON DELETE CASCADE,
            document_id TEXT NOT NULL REFERENCES knowledge_documents(id)
              ON DELETE CASCADE,
            document_revision INTEGER NOT NULL,
            passage_hash TEXT NOT NULL,
            model_id TEXT NOT NULL,model_revision TEXT NOT NULL,
            reason TEXT NOT NULL CHECK(reason IN ('vocabulary_miss'))
          );
          CREATE INDEX knowledge_vector_skips_doc
            ON knowledge_vector_skips(document_id);
          PRAGMA user_version=5;
        `);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=5){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec(`
          CREATE TABLE knowledge_card_evidence_history(
            id INTEGER PRIMARY KEY,
            card_id TEXT NOT NULL REFERENCES knowledge_cards(id) ON DELETE CASCADE,
            source_ordinal INTEGER NOT NULL,
            evidence TEXT NOT NULL,
            source_hash TEXT NOT NULL,
            source_page INTEGER,
            archived_at TEXT NOT NULL
          );
          CREATE INDEX knowledge_card_evidence_history_card
            ON knowledge_card_evidence_history(card_id,id);
          PRAGMA user_version=6;
        `);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=6){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec(`
          ALTER TABLE knowledge_cards ADD COLUMN distractors_json TEXT;
          PRAGMA user_version=7;
        `);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=7){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec(`
          CREATE TABLE knowledge_review_mistakes(
            id TEXT PRIMARY KEY,
            card_id TEXT NOT NULL REFERENCES knowledge_cards(id) ON DELETE CASCADE,
            question TEXT NOT NULL,
            answer TEXT NOT NULL,
            wrong_choice TEXT NOT NULL,
            evidence TEXT NOT NULL,
            source_hash TEXT NOT NULL,
            source_ordinal INTEGER NOT NULL,
            source_page INTEGER,
            created_at TEXT NOT NULL,
            UNIQUE(card_id,source_hash,source_ordinal,question,answer,evidence,wrong_choice)
          );
          CREATE INDEX knowledge_review_mistakes_recent ON knowledge_review_mistakes(created_at DESC,id);
          PRAGMA user_version=8;
        `);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=8){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec(`
          CREATE TABLE knowledge_graph_merged_sources(
            original_id TEXT PRIMARY KEY,
            node_id TEXT NOT NULL REFERENCES knowledge_graph_nodes(id) ON DELETE CASCADE,
            document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
            source_ordinal INTEGER NOT NULL,
            source_revision INTEGER NOT NULL,
            source_page INTEGER,
            source_hash TEXT NOT NULL,
            evidence TEXT NOT NULL,
            title TEXT NOT NULL,
            note TEXT NOT NULL
          );
          CREATE INDEX knowledge_graph_merged_sources_node ON knowledge_graph_merged_sources(node_id);
          PRAGMA user_version=9;
        `);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=9){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec(`
          CREATE TABLE knowledge_graph_ai_origins(
            original_id TEXT PRIMARY KEY,
            owner_node_id TEXT NOT NULL REFERENCES knowledge_graph_nodes(id) ON DELETE CASCADE,
            document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE
          );
          CREATE INDEX knowledge_graph_ai_origins_owner ON knowledge_graph_ai_origins(owner_node_id);
          PRAGMA user_version=10;
        `);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=10){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec(`
          CREATE TABLE knowledge_graph_ai_edges(
            edge_id TEXT PRIMARY KEY REFERENCES knowledge_graph_edges(id) ON DELETE CASCADE
          );
          CREATE TABLE knowledge_graph_ai_edge_sources(
            edge_id TEXT NOT NULL REFERENCES knowledge_graph_ai_edges(edge_id) ON DELETE CASCADE,
            side TEXT NOT NULL CHECK(side IN ('source','target')),
            document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
            source_ordinal INTEGER NOT NULL,
            source_revision INTEGER NOT NULL,
            source_page INTEGER,
            quote TEXT NOT NULL,
            PRIMARY KEY(edge_id,side)
          );
          PRAGMA user_version=11;
        `);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=11){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        // Previous Word records have text evidence only; leave them unverified.
        const columns=this.db.prepare("PRAGMA table_info(knowledge_documents)").all() as {name:string}[];
        if(!columns.some(column=>column.name==="original_file_hash"))
          this.db.exec("ALTER TABLE knowledge_documents ADD COLUMN original_file_hash TEXT");
        this.db.exec("PRAGMA user_version=12");
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
    if(version<=12){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        // No foreign key: a removed local copy must not be recreated on refresh.
        this.db.exec(`CREATE TABLE IF NOT EXISTS notion_note_receipts (
          source_path TEXT PRIMARY KEY, document_id TEXT NOT NULL,
          document_revision INTEGER NOT NULL, fingerprint TEXT NOT NULL
        ); PRAGMA user_version=13;`);
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
  }

  close():void{this.db.close();}
  async backupTo(path:string):Promise<number>{return backup(this.db,path);}

  listDocuments():KnowledgeDocument[]{
    return (this.db.prepare(`SELECT d.id,d.title,d.source_path,
      CASE WHEN pdf.document_id IS NULL THEN d.format WHEN lower(d.source_path) LIKE '%.pptx' THEN 'pptx'
        WHEN substr(d.content,1,9)='[OCR PDF]' THEN 'ocr-pdf'
        WHEN lower(d.source_path) LIKE '%.png' OR lower(d.source_path) LIKE '%.jpg'
          OR lower(d.source_path) LIKE '%.jpeg' THEN 'ocr-image' ELSE 'pdf' END AS format,
      d.content_hash,d.byte_length,d.chunk_count,d.imported_at,d.updated_at,d.revision,
      pdf.page_count
      FROM knowledge_documents d LEFT JOIN knowledge_pdf_sources pdf ON pdf.document_id=d.id
      ORDER BY d.updated_at DESC
    `).all() as unknown as DocumentRow[]).map(fromDocument);
  }
  getDocument(input:unknown):KnowledgeSnapshot{
    const id=requireKnowledgeId(input);
    const row=this.db.prepare(`SELECT d.id,d.title,
      CASE WHEN pdf.document_id IS NULL THEN d.format WHEN lower(d.source_path) LIKE '%.pptx' THEN 'pptx'
        WHEN substr(d.content,1,9)='[OCR PDF]' THEN 'ocr-pdf'
        WHEN lower(d.source_path) LIKE '%.png' OR lower(d.source_path) LIKE '%.jpg'
          OR lower(d.source_path) LIKE '%.jpeg' THEN 'ocr-image' ELSE 'pdf' END AS format,
      d.content_hash,d.byte_length,d.chunk_count,d.imported_at,d.updated_at,d.revision,
      d.source_path,d.content,pdf.page_count
      FROM knowledge_documents d LEFT JOIN knowledge_pdf_sources pdf ON pdf.document_id=d.id
      WHERE d.id=?`).get(id) as
      (DocumentRow & {source_path:string;content:string})|undefined;
    if(!row)throw new Error("Knowledge document was not found");
    const sourceUrl=webExcerptUrl(row.source_path);
    return {...fromDocument(row),text:row.content,sourcePath:row.source_path,...(sourceUrl?{sourceUrl}:{})};
  }

  getPassage(input:unknown,ordinalInput:unknown):KnowledgePassage{
    const id=requireKnowledgeId(input);
    if(!Number.isSafeInteger(ordinalInput) || (ordinalInput as number)<0 ||
       (ordinalInput as number)>2500)throw Error("Invalid document passage");
    const row=this.db.prepare(`
      SELECT c.document_id,c.ordinal,c.body,cp.page_number,d.title,d.revision
      FROM knowledge_chunks c
      JOIN knowledge_documents d ON d.id=c.document_id
      LEFT JOIN knowledge_chunk_pages cp
        ON cp.document_id=c.document_id AND cp.ordinal=c.ordinal
      WHERE c.document_id=? AND c.ordinal=?
    `).get(id,ordinalInput as number) as {
      document_id:string;ordinal:number;body:string;page_number:number|null;
      title:string;revision:number;
    }|undefined;
    if(!row)throw Error("Document passage was not found");
    return {documentId:row.document_id,documentTitle:row.title,
      revision:row.revision,ordinal:row.ordinal,pageNumber:row.page_number??null,
      body:row.body};
  }

  /** Main-only fingerprint; it is not part of textual citation identity. */
  docxOriginalFileHash(documentId:string):string|null{
    const row=this.db.prepare("SELECT original_file_hash FROM knowledge_documents WHERE id=?")
      .get(documentId) as {original_file_hash:string|null}|undefined;
    const hash=row?.original_file_hash;
    return hash&&/^[a-f0-9]{64}$/.test(hash)?hash:null;
  }

  /** Main-only: caller verified the native-picked file has the same format and hash. */
  relinkVerifiedSource(from:KnowledgeSnapshot,to:string,originalFileHash:string|null=null):"relinked"|"unchanged"{
    if(isOwnedNoteSource(from.sourcePath)||isOwnedNoteSource(to))
      throw Error("本机笔记没有外部源文件。");
    if(from.format==="docx"&&(!originalFileHash||this.docxOriginalFileHash(from.id)!==originalFileHash))
      throw Error("原文件指纹已变化，请重新检查。");
    if(from.sourcePath===to)return "unchanged";
    const changed=this.db.prepare(`UPDATE knowledge_documents SET source_path=?
      WHERE id=? AND source_path=? AND revision=? AND content_hash=? AND original_file_hash IS ?
      AND NOT EXISTS (SELECT 1 FROM knowledge_documents WHERE source_path=?)`)
      .run(to,from.id,from.sourcePath,from.revision,from.contentHash,originalFileHash,to);
    if(changed.changes!==1){
      if(this.db.prepare("SELECT 1 FROM knowledge_documents WHERE source_path=?").get(to))
        throw Error("该路径已被知识库中的资料使用，不会合并或覆盖资料。");
      throw Error("资料在定位期间已变化，请重新检查后再试。");
    }
    return "relinked";
  }

  /** Changes only app-owned plain-text notes, never the external source of an import. */
  editLocalNote(input:unknown,now=new Date()):{document:KnowledgeDocument;changed:boolean}{
    if(!input||typeof input!=="object"||Array.isArray(input))
      throw Error("无效的本机笔记修改请求。");
    const {id,expectedRevision,...fields}=input as Record<string,unknown>;
    if(Object.keys(fields).sort().join(",")!=="text,title"||
       typeof expectedRevision!=="number"||!Number.isSafeInteger(expectedRevision)||expectedRevision<1)
      throw Error("无效的本机笔记修改请求。");
    const note=parseQuickCapture({kind:"note",...fields});
    if(note.kind!=="note")throw Error("无效的本机笔记修改请求。");
    const previous=this.getDocument(id);
    if(!isOwnedNoteSource(previous.sourcePath)||previous.format!=="text")
      throw Error("仅可编辑应用内创建的本机笔记。");
    if(previous.revision!==expectedRevision)
      throw Error("笔记已有新版本。请复制你的草稿，再重新打开笔记。");
    return this.saveText({sourcePath:previous.sourcePath,title:note.title,format:"text",text:note.text},
      now,{id:previous.id,revision:expectedRevision});
  }

  /** Store an explicitly submitted pure-text excerpt with an inert origin citation. */
  importWebExcerpt(input:unknown,now=new Date()):{document:KnowledgeDocument;changed:boolean}{
    const {title,text,url}=parseWebExcerpt(input);
    const digest=createHash("sha256").update(JSON.stringify([title,text])).digest("hex");
    const result=this.saveText({sourcePath:webExcerptSourcePath(url,digest),title,text,format:"text"},now);
    // Do not leak the inert storage key or address via general list results.
    const {sourcePath:_,sourceUrl:__,text:___,...document}=this.getDocument(result.document.id);
    return {document,changed:result.changed};
  }

  /** Snapshots a native-picked file or a newly created application-owned note. */
  /** Explicit copy of a reviewed Notion page; preserve independently edited
   * local copies and never read an external file or overwrite an old note. */
  importNotionNote(id:string,title:string,text:string):{created:number;skipped:number}{
    const sourcePath="study-anchor-note:"+id;
    if(!isOwnedNoteSource(sourcePath))throw Error("无效的 Notion 笔记编号。");
    const safe=parseQuickCapture({kind:"note",title,text});
    if(safe.kind!=="note")throw Error("无效的 Notion 笔记。");
    const saved=this.saveText({sourcePath,title:safe.title,format:"text",text:safe.text},new Date(),undefined,true);
    return {created:saved.changed?1:0,skipped:saved.changed?0:1};
  }

  private notionNoteSource(id:string):string{
    const path="study-anchor-note:"+id;
    if(!isOwnedNoteSource(path))throw Error("无效的 Notion 笔记编号。");
    return path;
  }

  private notionNoteFingerprint(title:string,text:string):string{
    return createHash("sha256").update(JSON.stringify([title,text.replace(/\r\n/g,"\n")])).digest("hex");
  }

  planNotionNote(id:string,title:string,text:string):NotionNotePlan{
    const path=this.notionNoteSource(id);
    const input=parseQuickCapture({kind:"note",title,text});
    if(input.kind!=="note")throw Error("无效的 Notion 笔记。");
    const current=this.db.prepare("SELECT id,title,content,format,revision FROM knowledge_documents WHERE source_path=?").get(path) as
      {id:string;title:string;content:string;format:string;revision:number}|undefined;
    const receipt=this.db.prepare("SELECT document_id,document_revision,fingerprint FROM notion_note_receipts WHERE source_path=?").get(path) as
      {document_id:string;document_revision:number;fingerprint:string}|undefined;
    if(!current)return {action:receipt?"removed":"create"};
    if(!receipt||receipt.document_id!==current.id||receipt.document_revision!==current.revision||
      current.format!=="text"||receipt.fingerprint!==this.notionNoteFingerprint(current.title,current.content))
      return {action:"protected"};
    if(receipt.fingerprint===this.notionNoteFingerprint(input.title,input.text))return {action:"unchanged"};
    return {action:"update",before:{title:current.title,text:current.content,revision:current.revision}};
  }

  applyNotionNoteRefresh(id:string,title:string,text:string,reviewed:NotionNotePlan){
    const sourcePath=this.notionNoteSource(id);
    const input=parseQuickCapture({kind:"note",title,text});
    if(input.kind!=="note")throw Error("无效的 Notion 笔记。");
    const guard=()=>{
      if((reviewed.action!=="create"&&reviewed.action!=="update")||
        JSON.stringify(reviewed)!==JSON.stringify(this.planNotionNote(id,input.title,input.text)))
        throw Error("本机笔记已变化或不可安全更新，未写入。请重新预览。");
    };
    guard();
    const current=reviewed.action==="update"?this.db.prepare("SELECT id,revision FROM knowledge_documents WHERE source_path=?")
      .get(sourcePath) as {id:string;revision:number}|undefined:undefined;
    const saved=this.saveText({sourcePath,title:input.title,format:"text",text:input.text},
      new Date(),current,false,{
        guard,
        written:(documentId,revision)=>this.db.prepare(`INSERT INTO notion_note_receipts
          (source_path,document_id,document_revision,fingerprint) VALUES(?,?,?,?)
          ON CONFLICT(source_path) DO UPDATE SET document_id=excluded.document_id,
            document_revision=excluded.document_revision,fingerprint=excluded.fingerprint`)
          .run(sourcePath,documentId,revision,this.notionNoteFingerprint(input.title,input.text)),
      });
    if(!saved.changed)throw Error("笔记没有更新，请重新预览。");
    return {created:reviewed.action==="create"?1:0,updated:reviewed.action==="update"?1:0,skipped:0};
  }

  importText(source:{sourcePath:string;title:string;format:"markdown"|"text"|"html"|"latex"|"docx"|"srt"|"vtt";text:string;originalFileHash?:string},now=new Date()):
    {document:KnowledgeDocument;changed:boolean}{
    return this.saveText(source,now);
  }

  private saveText(source:{sourcePath:string;title:string;format:"markdown"|"text"|"html"|"latex"|"docx"|"srt"|"vtt";text:string;originalFileHash?:string},
    now:Date,edit?:{id:string;revision:number},insertOnly=false,
    transaction?:{guard:()=>void;written:(id:string,revision:number)=>void}):{document:KnowledgeDocument;changed:boolean}{
    if(typeof source.sourcePath!=="string" || !source.sourcePath ||
       typeof source.title!=="string" || !source.title.trim() ||
       source.title.length>255 || !["markdown","text","html","latex","docx","srt","vtt"].includes(source.format) ||
       typeof source.text!=="string" || !source.text.trim())throw Error("Invalid knowledge source");
    const originalHash=source.originalFileHash??null;
    if(originalHash!==null&&(source.format!=="docx"||!/^[a-f0-9]{64}$/.test(originalHash)))
      throw Error("Invalid original Word file fingerprint");
    const length=Buffer.byteLength(source.text,"utf8");
    if(length>MAX_DOCUMENT_BYTES)throw Error("Document exceeds 2 MiB limit");
    const text=source.text.replace(/\r\n/g,"\n");
    const hash=createHash("sha256").update(text).digest("hex");
    const previous=this.db.prepare("SELECT id,title,content_hash,revision FROM knowledge_documents WHERE source_path=?")
      .get(source.sourcePath) as {id:string;title:string;content_hash:string;revision:number}|undefined;
    if(previous&&insertOnly)return {document:this.getDocument(previous.id),changed:false};
    if(edit&&(previous?.id!==edit.id||previous.revision!==edit.revision))
      throw Error("笔记已有新版本。请复制你的草稿，再重新打开笔记。");
    // A new title changes displayed citations and requires a new note revision,
    // even when the underlying text hash remains the same.
    if(previous?.content_hash===hash&&(!edit||previous.title===source.title)){
      // An explicit reimport or confirmed refresh can pin a Word archive with
      // unchanged body text without inventing a new citation revision.
      if(originalHash!==null)
        this.db.prepare(`UPDATE knowledge_documents SET original_file_hash=?
          WHERE id=? AND source_path=? AND revision=? AND content_hash=?`)
          .run(originalHash,previous.id,source.sourcePath,previous.revision,hash);
      return {document:this.getDocument(previous.id),changed:false};
    }
    const readable=extractKnowledgeText(source.format,text);
    if(!readable)throw Error("Source contains no indexable readable text");
    const parts=source.format==="srt"||source.format==="vtt"?
      parseTimedTranscript(text,source.format).flatMap(cue=>
        chunks(cue.text).map(part=>transcriptCueHeader(cue)+"\n"+part)):chunks(readable);
    if(parts.length>MAX_CHUNKS)throw Error("Document exceeds knowledge index chunk limit");
    const id=previous?.id??randomUUID(),stamp=now.toISOString();
    // The old SQLite CHECK allows markdown/text only. Preserve source_path and
    // original text, and infer HTML/TeX/Word/subtitle display format from the native-picked extension.
    const persistedFormat=source.format==="markdown"?"markdown":"text";
    this.db.exec("BEGIN IMMEDIATE");
    try{
      transaction?.guard();
      if(previous){
        const updated=this.db.prepare(`UPDATE knowledge_documents SET title=?,format=?,content=?,
          content_hash=?,byte_length=?,chunk_count=?,revision=revision+1,updated_at=?,original_file_hash=?
          WHERE id=? AND (? IS NULL OR revision=?)`)
          .run(source.title,persistedFormat,text,hash,length,parts.length,stamp,originalHash,id,edit?.revision??null,edit?.revision??null);
        if(updated.changes!==1)throw Error("资料版本已变化，修改未保存。");
        this.db.prepare("UPDATE knowledge_cards SET needs_review=1 WHERE document_id=?").run(id);
        this.db.prepare("UPDATE knowledge_graph_nodes SET needs_review=1 WHERE document_id=?").run(id);
        this.db.prepare("DELETE FROM knowledge_chunk_pages WHERE document_id=?").run(id);
        this.db.prepare("DELETE FROM knowledge_pdf_sources WHERE document_id=?").run(id);
        this.db.prepare("DELETE FROM knowledge_chunks WHERE document_id=?").run(id);
      }else{
        this.db.prepare(`INSERT INTO knowledge_documents
          (id,source_path,title,format,content,content_hash,byte_length,chunk_count,
           revision,imported_at,updated_at,original_file_hash)
          VALUES(?,?,?,?,?,?,?,?,1,?,?,?)`).run(
            id,source.sourcePath,source.title,persistedFormat,text,hash,length,parts.length,stamp,stamp,originalHash);
      }
      const insert=this.db.prepare("INSERT INTO knowledge_chunks(document_id,ordinal,body) VALUES(?,?,?)");
      parts.forEach((part,index)=>insert.run(id,index,part));
      transaction?.written(id,(previous?.revision??0)+1);
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    return {document:this.getDocument(id),changed:true};
  }

  importPdf(source:{
    sourcePath:string;title:string;format:"pdf";pages:string[];
    fileHash:string;byteLength:number;
  },now=new Date()):{document:KnowledgeDocument;changed:boolean}{
    return this.importPaged(source,now);
  }

  /** Stores page-indexed text without original binary. Reuses existing PDF metadata storage. */
  importPaged(source:{
    sourcePath:string;title:string;format:"pdf"|"pptx"|"ocr-image"|"ocr-pdf";pages:string[];
    fileHash:string;byteLength:number;
  },now=new Date()):{document:KnowledgeDocument;changed:boolean}{
    if(!source || !["pdf","pptx","ocr-image","ocr-pdf"].includes(source.format) || typeof source.sourcePath!=="string" ||
       (source.format==="pptx"&&!/\.pptx$/i.test(source.sourcePath)) ||
       (source.format==="ocr-pdf"&&(!/\.pdf$/i.test(source.sourcePath)||source.pages?.length>12)) ||
       (source.format==="ocr-image"&&(!/\.(?:png|jpe?g)$/i.test(source.sourcePath)||
         source.pages?.length!==1||source.byteLength>8*1024*1024)) ||
       !source.sourcePath || typeof source.title!=="string" || !source.title.trim() ||
       source.title.length>255 || !/^[a-f0-9]{64}$/.test(source.fileHash) ||
       !Number.isSafeInteger(source.byteLength) || source.byteLength<1 ||
       source.byteLength>12*1024*1024 || !Array.isArray(source.pages) ||
       source.pages.length<1 || source.pages.length>120 ||
       !source.pages.every(p=>typeof p==="string" && !p.includes("\0")))
      throw Error("Invalid local paginated import");
    const indexed:{body:string;pageNumber:number}[]=[];
    let textBytes=0;
    for(let index=0;index<source.pages.length;index++){
      const page=source.pages[index].replace(/\r\n/g,"\n");
      textBytes+=Buffer.byteLength(page,"utf8");
      if(textBytes>MAX_DOCUMENT_BYTES)throw Error("Extracted page text exceeds 2 MiB");
      for(const body of chunks(page))indexed.push({body,pageNumber:index+1});
    }
    if(!indexed.length || indexed.length>MAX_CHUNKS)
      throw Error("Source has no selectable page text or exceeds index limits");
    // Store an explicit provenance marker only for the dedicated PDF OCR flow.
    const text=(source.format==="ocr-pdf"?"[OCR PDF]\n":"")+source.pages.map((p,index)=>(source.format==="pptx"?"[Slide ":source.format==="ocr-image"?"[Image ":"[Page ")+(index+1)+"]\n"+p).join("\n\n");
    const previous=this.db.prepare(`SELECT d.id,d.content_hash,d.content,pdf.file_hash
      FROM knowledge_documents d LEFT JOIN knowledge_pdf_sources pdf ON d.id=pdf.document_id
      WHERE d.source_path=?`).get(source.sourcePath) as
      {id:string;content_hash:string;content:string;file_hash:string|null}|undefined;
    if(source.format==="pdf"&&previous?.content.startsWith("[OCR PDF]\n")&&previous.file_hash!==source.fileHash)
      throw Error("该 PDF 已使用离线识字，请通过原识字入口更新，以免丢失扫描页索引。");
    const fromOcr=source.format==="ocr-image"||source.format==="ocr-pdf";
    if(previous?.file_hash===source.fileHash&&(!fromOcr||previous.content===text))
      return {document:this.getDocument(previous.id),changed:false};
    const id=previous?.id??randomUUID(),stamp=now.toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try{
      if(previous){
        this.db.prepare(`UPDATE knowledge_documents SET title=?,format='text',content=?,
          content_hash=?,byte_length=?,chunk_count=?,revision=revision+1,updated_at=?
          WHERE id=?`).run(source.title,text,source.fileHash,source.byteLength,indexed.length,stamp,id);
        this.db.prepare("UPDATE knowledge_cards SET needs_review=1 WHERE document_id=?").run(id);
        this.db.prepare("UPDATE knowledge_graph_nodes SET needs_review=1 WHERE document_id=?").run(id);
        this.db.prepare("DELETE FROM knowledge_chunk_pages WHERE document_id=?").run(id);
        this.db.prepare("DELETE FROM knowledge_chunks WHERE document_id=?").run(id);
      }else{
        this.db.prepare(`INSERT INTO knowledge_documents(
          id,source_path,title,format,content,content_hash,byte_length,chunk_count,
          revision,imported_at,updated_at
        ) VALUES(?,?,?,'text',?,?,?,?,1,?,?)`).run(
          id,source.sourcePath,source.title,text,source.fileHash,
          source.byteLength,indexed.length,stamp,stamp);
      }
      this.db.prepare(`INSERT INTO knowledge_pdf_sources(document_id,file_hash,page_count)
        VALUES(?,?,?) ON CONFLICT(document_id) DO UPDATE SET
        file_hash=excluded.file_hash,page_count=excluded.page_count`)
        .run(id,source.fileHash,source.pages.length);
      const insertChunk=this.db.prepare(
        "INSERT INTO knowledge_chunks(document_id,ordinal,body) VALUES(?,?,?)");
      const insertPage=this.db.prepare(
        "INSERT INTO knowledge_chunk_pages(document_id,ordinal,page_number) VALUES(?,?,?)");
      indexed.forEach((part,index)=>{
        insertChunk.run(id,index,part.body);
        insertPage.run(id,index,part.pageNumber);
      });
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    return {document:this.getDocument(id),changed:true};
  }

  deleteDocument(input:unknown):boolean{
    const id=requireKnowledgeId(input);
    return Number(this.db.prepare("DELETE FROM knowledge_documents WHERE id=?").run(id).changes)===1;
  }

  private parseSearchDocumentScope(input?:readonly string[]):string[]|null{
    if(input===undefined)return null;
    if(!Array.isArray(input)||input.length<1||input.length>8)
      throw Error("Choose one to eight knowledge documents for scoped search");
    const ids=input.map(id=>requireKnowledgeId(id));
    if(new Set(ids).size!==ids.length)throw Error("Duplicate knowledge document scope");
    return ids;
  }

  search(value:unknown,documentScope?:readonly string[]):KnowledgeSearchHit[]{
    const query=parseKnowledgeQuery(value),scope=this.parseSearchDocumentScope(documentScope);
    const whereScope=scope?" AND c.document_id IN ("+scope.map(()=>"?").join(",")+")":"";
    const scopeArgs=scope??[];
    type Row={document_id:string;ordinal:number;body:string;title:string;
      revision:number;page_number:number|null};
    const fromMatches=(rows:Row[],mode:"exact"|"fuzzy"):KnowledgeSearchHit[]=>
      rows.map(row=>{
        const idx=row.body.toLowerCase().indexOf(query.toLowerCase());
        const start=idx<0?0:Math.max(0,idx-100);
        return {documentId:row.document_id,documentTitle:row.title,
          documentRevision:row.revision,ordinal:row.ordinal,
          pageNumber:row.page_number??null,
          excerpt:excerptWithTranscriptTime(row.body,start),matchType:mode};
      });
    const long=Array.from(query).length>=3;
    const exactSql=long
      ?"SELECT c.document_id,c.ordinal,c.body,d.title,d.revision,cp.page_number "+
        "FROM knowledge_fts JOIN knowledge_chunks c ON c.id=knowledge_fts.rowid "+
        "JOIN knowledge_documents d ON d.id=c.document_id "+
        "LEFT JOIN knowledge_chunk_pages cp ON cp.document_id=c.document_id AND cp.ordinal=c.ordinal "+
        "WHERE knowledge_fts MATCH ?"+whereScope+" ORDER BY bm25(knowledge_fts) LIMIT 40"
      :"SELECT c.document_id,c.ordinal,c.body,d.title,d.revision,cp.page_number "+
        "FROM knowledge_chunks c JOIN knowledge_documents d ON d.id=c.document_id "+
        "LEFT JOIN knowledge_chunk_pages cp ON cp.document_id=c.document_id AND cp.ordinal=c.ordinal "+
        "WHERE (instr(lower(c.body),lower(?))>0 OR instr(lower(d.title),lower(?))>0)"+
        whereScope+" ORDER BY d.updated_at DESC,c.ordinal LIMIT 40";
    const exact=long
      ?this.db.prepare(exactSql).all('"'+query.replace(/"/g,'""')+'"',...scopeArgs)
      :this.db.prepare(exactSql).all(query,query,...scopeArgs);
    const exactRows=exact as unknown as Row[];
    const exactHits=fromMatches(exactRows,"exact");
    if(exactHits.length>=40)return exactHits;
    const fuzzyExpression=fuzzyCandidateExpression(query);
    if(!fuzzyExpression)return exactHits;
    const seen=new Set(exactRows.map(row=>row.document_id+":"+row.ordinal));
    const candidates=this.db.prepare(
      "SELECT c.document_id,c.ordinal,c.body,d.title,d.revision,cp.page_number "+
      "FROM knowledge_fts JOIN knowledge_chunks c ON c.id=knowledge_fts.rowid "+
      "JOIN knowledge_documents d ON d.id=c.document_id "+
      "LEFT JOIN knowledge_chunk_pages cp ON cp.document_id=c.document_id AND cp.ordinal=c.ordinal "+
      "WHERE knowledge_fts MATCH ?"+whereScope+
      " ORDER BY bm25(knowledge_fts) LIMIT 200"
    ).all(fuzzyExpression,...scopeArgs) as unknown as Row[];
    const length=Array.from(normalizeFuzzy(query)).length;
    const threshold=length<=5?1:2;
    const scored=candidates.filter(row=>!seen.has(row.document_id+":"+row.ordinal))
      .map(row=>({row,match:fuzzySubstringMatch(query,row.body,threshold)}))
      .filter((r):r is {row:Row;match:{distance:number;end:number}}=>r.match!==null)
      .sort((a,b)=>a.match.distance-b.match.distance||
        a.row.title.localeCompare(b.row.title)||a.row.ordinal-b.row.ordinal)
      .slice(0,40-exactHits.length);
    const fuzzyHits=scored.map(({row,match})=>{
      const rawStart=Math.max(0,match.end-length-100);
      return {documentId:row.document_id,documentTitle:row.title,
        documentRevision:row.revision,ordinal:row.ordinal,
        pageNumber:row.page_number??null,excerpt:excerptWithTranscriptTime(row.body,rawStart),
        matchType:"fuzzy" as const};
    });
    return [...exactHits,...fuzzyHits];
  }

  /** Bounded, explicitly exported LOCAL evidence catalog for manual
   * relevance labelling. No source file paths, credentials, AI keys or cloud
   * objects. The excerpts are still private and must not be uploaded. */
  localEvidenceCatalog(limit=500,offset=0):{
    total:number;items:Array<{evidenceKey:string;title:string;pageNumber:number|null;
      excerpt:string}>
  }{
    if(!Number.isSafeInteger(limit)||limit<1||limit>500)
      throw Error("Invalid local evidence export page limit");
    if(!Number.isSafeInteger(offset)||offset<0||offset>100000)
      throw Error("Invalid local evidence catalog page");
    const total=(this.db.prepare("SELECT count(*) AS n FROM knowledge_chunks")
      .get() as {n:number}).n;
    const rows=this.db.prepare(`SELECT c.document_id,c.ordinal,c.body,
      d.title,d.revision,cp.page_number
      FROM knowledge_chunks c JOIN knowledge_documents d ON d.id=c.document_id
      LEFT JOIN knowledge_chunk_pages cp ON cp.document_id=c.document_id
        AND cp.ordinal=c.ordinal
      ORDER BY d.updated_at DESC,c.document_id,c.ordinal LIMIT ? OFFSET ?`)
      .all(limit,offset) as Array<{document_id:string;ordinal:number;body:string;
        title:string;revision:number;page_number:number|null}>;
    return {total,items:rows.map(r=>({
      evidenceKey:r.document_id+":"+r.revision+":"+r.ordinal,
      title:r.title,pageNumber:r.page_number??null,
      excerpt:r.body.slice(0,240),
    }))};
  }

  /** Local model metadata is registered by trusted Main code only, AFTER
   * explicit model-install consent in a future model runner. No IPC accepts
   * arbitrary vectors, paths or remote embedding API URLs. */
  embeddingModel():LocalEmbeddingModel|null{
    const row=this.db.prepare(`SELECT model_id,model_revision,dimension,format,protocol
      FROM knowledge_vector_config WHERE key=1`).get() as {
        model_id:string;model_revision:string;dimension:number;
        format:string;protocol:string;
      }|undefined;
    return row?parseLocalEmbeddingModel({id:row.model_id,revision:row.model_revision,
      dimension:row.dimension,format:row.format,protocol:row.protocol}):null;
  }
  embeddingStatus():{
    model:LocalEmbeddingModel|null;indexed:number;skipped:number;pending:number;total:number
  }{
    const model=this.embeddingModel();
    const n=(this.db.prepare(`SELECT count(*) AS n FROM knowledge_chunks`)
      .get() as {n:number}).n;
    const indexed=(this.db.prepare(`SELECT count(*) AS n FROM knowledge_vectors v
      JOIN knowledge_chunks c ON c.id=v.chunk_id
      JOIN knowledge_documents d ON d.id=c.document_id
      WHERE d.revision=v.document_revision AND v.document_id=d.id
        AND v.model_id=? AND v.model_revision=?
        AND v.dimension=?`)
      .get(model?.id??"",model?.revision??"",model?.dimension??-1) as {n:number}).n;
    const skipped=(this.db.prepare(`SELECT count(*) AS n FROM knowledge_vector_skips s
      JOIN knowledge_chunks c ON c.id=s.chunk_id
      JOIN knowledge_documents d ON d.id=c.document_id
      WHERE d.revision=s.document_revision AND s.document_id=d.id
        AND s.model_id=? AND s.model_revision=?
        AND s.passage_hash <> ''`)
      .get(model?.id??"",model?.revision??"") as {n:number}).n;
    return {model,indexed,skipped,pending:Math.max(0,n-indexed-skipped),total:n};
  }
  configureLocalEmbeddingModel(raw:unknown):void{
    const model=parseLocalEmbeddingModel(raw),old=this.embeddingModel();
    if(old&&sameEmbeddingModel(old,model))return;
    this.db.exec("BEGIN IMMEDIATE");
    try{
      this.db.prepare("DELETE FROM knowledge_vectors").run();
      this.db.prepare("DELETE FROM knowledge_vector_skips").run();
      this.db.prepare(`INSERT INTO knowledge_vector_config(
        key,model_id,model_revision,dimension,format,protocol
      ) VALUES(1,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET
        model_id=excluded.model_id,model_revision=excluded.model_revision,
        dimension=excluded.dimension,format=excluded.format,protocol=excluded.protocol`)
        .run(model.id,model.revision,model.dimension,model.format,model.protocol);
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  clearLocalEmbeddings():void{
    this.db.exec("BEGIN IMMEDIATE");
    try{
      this.db.prepare("DELETE FROM knowledge_vectors").run();
      this.db.prepare("DELETE FROM knowledge_vector_skips").run();
      this.db.prepare("DELETE FROM knowledge_vector_config").run();
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }

  /** Incremental resume across restart: look up the first passage missing
   * an embedding for the ACTIVE pinned model. No disk-side progress cursor is
   * needed: each committed batch is already checkpointed via SQLite. */
  nextEmbeddingTarget():{documentId:string;revision:number;ordinal:number}|null{
    const model=this.embeddingModel();
    if(!model)return null;
    const row=this.db.prepare(`SELECT c.document_id,c.ordinal,d.revision
      FROM knowledge_chunks c JOIN knowledge_documents d ON d.id=c.document_id
      LEFT JOIN knowledge_vectors v ON v.chunk_id=c.id
        AND v.model_id=? AND v.model_revision=? AND v.dimension=?
        AND v.document_revision=d.revision
      LEFT JOIN knowledge_vector_skips sk ON sk.chunk_id=c.id
        AND sk.model_id=? AND sk.model_revision=?
        AND sk.document_revision=d.revision
      WHERE v.chunk_id IS NULL AND sk.chunk_id IS NULL
      ORDER BY c.document_id,c.ordinal LIMIT 1`)
      .get(model.id,model.revision,model.dimension,model.id,model.revision) as
        {document_id:string;ordinal:number;revision:number}|undefined;
    return row?{documentId:row.document_id,revision:row.revision,ordinal:row.ordinal}:null;
  }

  /** One bounded batch. The provider must already be a locally verified,
   * explicitly installed model; the app does not yet ship/download a runner.
   * Every source revision and passage hash is rechecked AFTER await before
   * committing all vectors atomically. Import/delete cascade deletes vectors. */
  async indexEmbeddingBatch(provider:LocalEmbeddingProvider,documentInput:unknown,
    revisionInput:unknown,startInput=0,isCanceled:()=>boolean=()=>false):
    Promise<{written:number;nextOrdinal:number|null}>{
    const documentId=requireKnowledgeId(documentInput);
    const model=parseLocalEmbeddingModel(provider.model),configured=this.embeddingModel();
    if(!configured||!sameEmbeddingModel(model,configured))
      throw Error("Local embedding model is not configured for this index");
    if(!Number.isSafeInteger(revisionInput)||(revisionInput as number)<1||
       !Number.isSafeInteger(startInput)||startInput<0||startInput>2500)
      throw Error("Invalid knowledge vector batch boundary");
    const revision=revisionInput as number;
    const doc=this.getDocument(documentId);
    if(doc.revision!==revision)throw Error("Knowledge source revision changed");
    const passages=this.db.prepare(`SELECT id,ordinal,body FROM knowledge_chunks
      WHERE document_id=? AND ordinal>=? ORDER BY ordinal LIMIT ?`)
      .all(documentId,startInput,MAX_EMBED_BATCH) as
        Array<{id:number;ordinal:number;body:string}>;
    if(!passages.length)return {written:0,nextOrdinal:null};
    // Providers that support explicit passage misses may skip unknown
    // vocabulary WITHOUT synthesizing random vectors. Other providers keep
    // strict all-or-nothing batch semantics.
    const vectors=provider.embedPassages
      ?await provider.embedPassages(passages.map(p=>p.body))
      :await provider.embed(passages.map(p=>p.body),"passage");
    if(!Array.isArray(vectors)||vectors.length!==passages.length)
      throw Error("Local model returned an incomplete embedding batch");
    if(isCanceled())throw Error("Local indexing was canceled");
    const encoded=vectors.map(v=>v===null?null:encodeEmbedding(v,model.dimension));
    this.db.exec("BEGIN IMMEDIATE");
    try{
      if(isCanceled())throw Error("Local indexing was canceled");
      const still=this.getDocument(documentId);
      const active=this.embeddingModel();
      if(still.revision!==revision||!active||!sameEmbeddingModel(active,model))
        throw Error("Knowledge source/model changed during local indexing");
      const available=(this.db.prepare(`SELECT count(*) AS n FROM knowledge_vectors`)
        .get() as {n:number}).n;
      const existing=this.db.prepare("SELECT 1 FROM knowledge_vectors WHERE chunk_id=?");
      let newRows=0;
      for(let i=0;i<passages.length;i++)
        if(encoded[i]!==null&&!existing.get(passages[i].id))newRows++;
      if(available+newRows>MAX_LOCAL_EMBEDDINGS)
        throw Error("Local vector index limit reached");
      const current=this.db.prepare(`SELECT id,body FROM knowledge_chunks
        WHERE document_id=? AND ordinal=?`);
      const put=this.db.prepare(`INSERT INTO knowledge_vectors(
        chunk_id,document_id,document_revision,passage_hash,
        model_id,model_revision,dimension,vector
      ) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(chunk_id) DO UPDATE SET
        document_revision=excluded.document_revision,passage_hash=excluded.passage_hash,
        model_id=excluded.model_id,model_revision=excluded.model_revision,
        dimension=excluded.dimension,vector=excluded.vector`);
      const skip=this.db.prepare(`INSERT INTO knowledge_vector_skips(
        chunk_id,document_id,document_revision,passage_hash,
        model_id,model_revision,reason
      ) VALUES(?,?,?,?,?,?,'vocabulary_miss')
      ON CONFLICT(chunk_id) DO UPDATE SET
        document_revision=excluded.document_revision,
        passage_hash=excluded.passage_hash,model_id=excluded.model_id,
        model_revision=excluded.model_revision,reason=excluded.reason`);
      const eraseSkip=this.db.prepare("DELETE FROM knowledge_vector_skips WHERE chunk_id=?");
      const eraseVector=this.db.prepare("DELETE FROM knowledge_vectors WHERE chunk_id=?");
      passages.forEach((part,i)=>{
        const check=current.get(documentId,part.ordinal) as {id:number;body:string}|undefined;
        if(!check||check.id!==part.id||check.body!==part.body)
          throw Error("Knowledge passage changed during embedding");
        const hash=passageHash(part.body);
        if(encoded[i]===null){
          eraseVector.run(part.id);
          skip.run(part.id,documentId,revision,hash,model.id,model.revision);
        }else{
          eraseSkip.run(part.id);
          put.run(part.id,documentId,revision,hash,
            model.id,model.revision,model.dimension,encoded[i]);
        }
      });
      if(isCanceled())throw Error("Local indexing was canceled");
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    return {written:encoded.filter(v=>v!==null).length,
      nextOrdinal:passages.length===MAX_EMBED_BATCH
        ?passages[passages.length-1].ordinal+1:null};
  }

  /** A search never accepts model vectors from the Renderer. If no trusted
   * local model is attached, or it fails, exact/fuzzy remains unchanged. */
  async searchWithEmbeddings(input:unknown,provider:LocalEmbeddingProvider|null,
    documentScope?:readonly string[]):Promise<KnowledgeSearchHit[]>{
    return (await this.searchWithEmbeddingReport(input,provider,documentScope)).hits;
  }

  async searchWithEmbeddingReport(input:unknown,provider:LocalEmbeddingProvider|null,
    documentScope?:readonly string[]):Promise<KnowledgeSearchReport>{
    const query=parseKnowledgeQuery(input),scope=this.parseSearchDocumentScope(documentScope);
    const lexical=this.search(query,scope??undefined);
    const fallback=(reason:NonNullable<KnowledgeSearchReport["fallback"]>):KnowledgeSearchReport=>
      ({hits:lexical,mode:"lexical",fallback:reason});
    if(!provider)return fallback("model-unavailable");
    let model:LocalEmbeddingModel;
    try{model=parseLocalEmbeddingModel(provider.model);}
    catch{return fallback("model-unavailable");}
    const configured=this.embeddingModel();
    if(!configured||!sameEmbeddingModel(configured,model))return fallback("model-unavailable");
    // Do not start an inference for a newly installed model with no indexed passages.
    if(!this.db.prepare("SELECT 1 FROM knowledge_vectors LIMIT 1").get())return fallback("no-index");
    let queryVector:Buffer;
    try{
      const batch=await provider.embed([query],"query");
      if(!Array.isArray(batch)||batch.length!==1)return fallback("inference-failed");
      queryVector=encodeEmbedding(batch[0],model.dimension);
    }catch(error){return fallback(error instanceof NoOfflineVocabularyError
      ?"query-unencodable":"inference-failed");}
    const active=this.embeddingModel();
    if(!active||!sameEmbeddingModel(active,model))return fallback("model-changed");
    type VectorRow={document_id:string;ordinal:number;body:string;title:string;
      revision:number;page_number:number|null;passage_hash:string;vector:Buffer};
    const whereScope=scope?" AND c.document_id IN ("+scope.map(()=>"?").join(",")+")":"";
    const scopeArgs=scope??[];
    const records=this.db.prepare(
      "SELECT c.document_id,c.ordinal,c.body,d.title,d.revision,cp.page_number,v.passage_hash,v.vector "+
      "FROM knowledge_vectors v JOIN knowledge_chunks c ON v.chunk_id=c.id "+
      "JOIN knowledge_documents d ON c.document_id=d.id "+
      "LEFT JOIN knowledge_chunk_pages cp ON cp.document_id=c.document_id AND cp.ordinal=c.ordinal "+
      "WHERE d.revision=v.document_revision AND v.document_id=d.id "+
      "AND v.model_id=? AND v.model_revision=? AND v.dimension=?"+whereScope+
      " ORDER BY c.document_id,c.ordinal LIMIT ?"
    ).all(model.id,model.revision,model.dimension,...scopeArgs,MAX_LOCAL_EMBEDDINGS) as unknown as VectorRow[];
    if(records.length===0)return fallback("no-index");
    const semantic:Array<{hit:KnowledgeSearchHit;score:number}>=[];
    for(const row of records){
      if(passageHash(row.body)!==row.passage_hash)continue;
      let score:number;
      try{score=embeddingCosine(queryVector,row.vector);}catch{continue;}
      if(score<0.2)continue;
      semantic.push({score,hit:{
        documentId:row.document_id,documentTitle:row.title,
        documentRevision:row.revision,ordinal:row.ordinal,
        pageNumber:row.page_number??null,excerpt:row.body.slice(0,500),
        matchType:"semantic",
      }});
    }
    semantic.sort((a,b)=>b.score-a.score||
      a.hit.documentId.localeCompare(b.hit.documentId)||a.hit.ordinal-b.hit.ordinal);
    return {mode:"hybrid",hits:fuseKnowledgeHits(lexical,semantic.slice(0,40).map(x=>x.hit))};
  }

  documentShareText(id:unknown):Pick<KnowledgeSnapshot,"title"|"text">|undefined{
    return this.db.prepare("SELECT title,content AS text FROM knowledge_documents WHERE id=?")
      .get(requireKnowledgeId(id)) as Pick<KnowledgeSnapshot,"title"|"text">|undefined;
  }

  graphNodeShareText(id:unknown):Pick<GraphNode,"title"|"note"|"evidence">|undefined{
    return this.db.prepare("SELECT title,note,evidence FROM knowledge_graph_nodes WHERE id=?")
      .get(requireKnowledgeId(id)) as Pick<GraphNode,"title"|"note"|"evidence">|undefined;
  }

  /** All graph records are local. Evidence is copied from the current trusted FTS passage. */
  graph():KnowledgeGraphSnapshot{
    const aiIds=new Set((this.db.prepare("SELECT original_id FROM knowledge_graph_ai_origins").all() as
      Array<{original_id:string}>).map(row=>row.original_id));
    const archived=new Map<string,GraphMergedSource[]>();
    for(const x of this.db.prepare(`SELECT m.*,d.title AS document_title,d.revision AS current_revision,
      d.content_hash AS current_hash
      FROM knowledge_graph_merged_sources m JOIN knowledge_documents d ON d.id=m.document_id
      ORDER BY m.original_id`).all() as unknown as Array<{
      original_id:string;node_id:string;document_id:string;document_title:string;source_ordinal:number;
      source_revision:number;source_page:number|null;source_hash:string;current_revision:number;current_hash:string;
      evidence:string;title:string;note:string;
    }>){
      const citations=archived.get(x.node_id)??[];
      citations.push({id:x.original_id,documentId:x.document_id,documentTitle:x.document_title,title:x.title,note:x.note,
        sourceOrdinal:x.source_ordinal,sourceRevision:x.source_revision,sourcePage:x.source_page,sourceHash:x.source_hash,
        evidence:x.evidence,needsReview:x.source_revision!==x.current_revision||x.source_hash!==x.current_hash,
        ...(aiIds.has(x.original_id)?{fromAI:true as const}:{})});
      archived.set(x.node_id,citations);
    }
    const nodes=(this.db.prepare(`SELECT n.*,d.title AS document_title
      FROM knowledge_graph_nodes n JOIN knowledge_documents d ON d.id=n.document_id
      ORDER BY n.created_at,n.id`).all() as unknown as Array<{
        id:string;document_id:string;document_title:string;source_ordinal:number;
        source_revision:number;source_page:number|null;source_hash:string;
        evidence:string;title:string;note:string;needs_review:number;
        created_at:string;updated_at:string;
      }>).map(n=>({
        id:n.id,documentId:n.document_id,documentTitle:n.document_title,
        sourceOrdinal:n.source_ordinal,sourceRevision:n.source_revision,
        sourcePage:n.source_page??null,sourceHash:n.source_hash,
        evidence:n.evidence,title:n.title,note:n.note,needsReview:n.needs_review===1,
        createdAt:n.created_at,updatedAt:n.updated_at,
        ...(archived.has(n.id)?{mergedSources:archived.get(n.id)}:{}),
        ...(aiIds.has(n.id)?{fromAI:true as const}:{}),
      } satisfies GraphNode));
    const edgeCitations=new Map((this.db.prepare("SELECT edge_id FROM knowledge_graph_ai_edges").all() as
      Array<{edge_id:string}>).map(e=>[e.edge_id,[] as GraphEdgeCitation[]]));
    for(const row of this.db.prepare(`SELECT v.*,d.title AS document_title,d.revision AS current_revision
      FROM knowledge_graph_ai_edge_sources v JOIN knowledge_documents d ON d.id=v.document_id
      ORDER BY v.side`).all() as unknown as Array<{
      edge_id:string;side:GraphEdgeCitation["side"];document_id:string;document_title:string;
      source_ordinal:number;source_revision:number;source_page:number|null;quote:string;current_revision:number;
    }>){
      edgeCitations.get(row.edge_id)?.push({side:row.side,documentId:row.document_id,documentTitle:row.document_title,
        sourceRevision:row.source_revision,sourceOrdinal:row.source_ordinal,sourcePage:row.source_page,
        quote:row.quote,needsReview:row.current_revision!==row.source_revision});
    }
    const edges=(this.db.prepare(`SELECT * FROM knowledge_graph_edges ORDER BY created_at,id`)
      .all() as unknown as Array<{
        id:string;source_id:string;target_id:string;relation:GraphEdge["relation"];
        note:string;status:GraphEdge["status"];created_at:string;
      }>).map(e=>({
        id:e.id,sourceId:e.source_id,targetId:e.target_id,
        relation:e.relation,note:e.note,status:e.status,createdAt:e.created_at,
        ...(edgeCitations.has(e.id)?{aiCitations:edgeCitations.get(e.id)}:{}),
      } satisfies GraphEdge));
    return {nodes,edges};
  }
  createGraphNode(raw:unknown,now=new Date()):GraphNode{
    return this.insertGraphNode(raw,now);
  }
  createGraphNodeFromAI(raw:unknown,quote:string,now=new Date()):GraphNode{
    if(typeof quote!=="string"||!quote.trim()||quote.length>200)throw Error("Invalid AI graph evidence");
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const node=this.insertGraphNode(raw,now,quote);
      this.db.prepare("INSERT INTO knowledge_graph_ai_origins(original_id,owner_node_id,document_id) VALUES(?,?,?)")
        .run(node.id,node.id,node.documentId);
      this.db.exec("COMMIT");
      return {...node,fromAI:true};
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  private insertGraphNode(raw:unknown,now:Date,verifiedQuote?:string):GraphNode{
    const input=parseGraphNode(raw);
    const source=this.getDocument(input.documentId);
    if(source.revision!==input.expectedRevision)
      throw Error("The source changed since preview; review the current passage again");
    const passage=this.getPassage(input.documentId,input.sourceOrdinal);
    if(verifiedQuote!==undefined&&!passage.body.includes(verifiedQuote))throw Error("原文不再包含已核对的引文。");
    const existing=this.db.prepare(`SELECT id FROM knowledge_graph_nodes
      WHERE document_id=? AND source_ordinal=? AND title=?`)
      .get(source.id,input.sourceOrdinal,input.title) as {id:string}|undefined;
    if(existing){
      if(verifiedQuote!==undefined)throw Error("该片段已有同名节点，请修改草稿名称或保留原节点。");
      const node=this.graph().nodes.find(n=>n.id===existing.id);
      if(!node)throw Error("Graph node was not found");
      return node;
    }
    const count=this.db.prepare("SELECT count(*) AS n FROM knowledge_graph_nodes").get() as {n:number};
    if(count.n>=200)throw Error("Graph node limit (200) reached");
    const id=randomUUID(),stamp=now.toISOString();
    this.db.prepare(`INSERT INTO knowledge_graph_nodes(
      id,document_id,source_ordinal,source_revision,source_page,source_hash,
      evidence,title,note,needs_review,created_at,updated_at
    ) VALUES(?,?,?,?,?,?,?,?,?,0,?,?)`).run(
      id,source.id,input.sourceOrdinal,source.revision,passage.pageNumber,
      source.contentHash,verifiedQuote??passage.body.slice(0,600),input.title,input.note,stamp,stamp);
    return this.graph().nodes.find(n=>n.id===id)!;
  }
  editGraphNode(raw:unknown,now=new Date()):GraphNode{
    const input=parseGraphNodeEdit(raw);
    const changed=this.db.prepare(`UPDATE knowledge_graph_nodes SET title=?,note=?,updated_at=?
      WHERE id=?`).run(input.title,input.note,now.toISOString(),input.id);
    if(Number(changed.changes)!==1)throw Error("Graph node was not found");
    return this.graph().nodes.find(n=>n.id===input.id)!;
  }
  previewGraphMerge(raw:unknown):GraphMergePreview{
    const {keepId,mergeId}=parseGraphMerge(raw),{nodes,edges}=this.graph();
    const keep=nodes.find(n=>n.id===keepId),absorbed=nodes.find(n=>n.id===mergeId);
    if(!keep||!absorbed)throw Error(GRAPH_MERGE_CHANGED);
    if(keep.needsReview||absorbed.needsReview)throw Error(GRAPH_MERGE_STALE);
    const used=new Set<string>(),moves:GraphMergePreview["moves"]=[];
    const label=(id:string)=>nodes.find(n=>n.id===id)?.title??"未知节点";
    for(const edge of edges){
      const sourceId=edge.sourceId===mergeId?keepId:edge.sourceId;
      const targetId=edge.targetId===mergeId?keepId:edge.targetId;
      const key=sourceId+":"+targetId+":"+edge.relation;
      if(sourceId===targetId||used.has(key))throw Error(GRAPH_MERGE_CONFLICT);
      used.add(key);
      if(sourceId!==edge.sourceId||targetId!==edge.targetId){
        const otherId=sourceId===keepId?targetId:sourceId;
        moves.push({before:edge,after:{...edge,sourceId,targetId},otherTitle:label(otherId)});
      }
    }
    // Fingerprint the exact local preview, not an authority to change other inputs.
    const fingerprint=createHash("sha256").update(JSON.stringify({keep,absorbed,moves})).digest("hex");
    return {keep,absorbed,moves,fingerprint};
  }
  confirmGraphMerge(raw:unknown,now=new Date()):GraphNode{
    const {keepId,mergeId,fingerprint}=parseGraphMergeConfirm(raw);
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const plan=this.previewGraphMerge({keepId,mergeId});
      if(plan.fingerprint!==fingerprint)throw Error(GRAPH_MERGE_CHANGED);
      const {n}=this.db.prepare("SELECT count(*) AS n FROM knowledge_graph_merged_sources").get() as {n:number};
      if(n>=400)throw Error("合并证据已达到本机上限（400 条）。");
      // Move prior citations as well, before deleting the now-absorbed row.
      this.db.prepare("UPDATE knowledge_graph_merged_sources SET node_id=? WHERE node_id=?").run(keepId,mergeId);
      this.db.prepare("UPDATE knowledge_graph_ai_origins SET owner_node_id=? WHERE owner_node_id=?").run(keepId,mergeId);
      this.db.prepare(`INSERT INTO knowledge_graph_merged_sources(
        original_id,node_id,document_id,source_ordinal,source_revision,source_page,source_hash,evidence,title,note)
        SELECT id,?,document_id,source_ordinal,source_revision,source_page,source_hash,evidence,title,note
        FROM knowledge_graph_nodes WHERE id=?`).run(keepId,mergeId);
      const rewire=this.db.prepare("UPDATE knowledge_graph_edges SET source_id=?,target_id=? WHERE id=?");
      for(const {after} of plan.moves)rewire.run(after.sourceId,after.targetId,after.id);
      this.db.prepare("DELETE FROM knowledge_graph_nodes WHERE id=?").run(mergeId);
      this.db.prepare("UPDATE knowledge_graph_nodes SET updated_at=? WHERE id=?").run(now.toISOString(),keepId);
      const result=this.graph().nodes.find(n=>n.id===keepId)!;
      this.db.exec("COMMIT");
      return result;
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }

  deleteGraphNode(id:unknown):boolean{
    return Number(this.db.prepare("DELETE FROM knowledge_graph_nodes WHERE id=?")
      .run(requireKnowledgeId(id)).changes)===1;
  }
  previewGraphLinks(id:unknown):GraphLinkSuggestion[]{
    return suggestCrossDocumentLinks(this.graph(),requireKnowledgeId(id));
  }
  confirmGraphLink(raw:unknown):GraphEdge{
    const {fingerprint,...edge}=parseGraphLinkConfirm(raw);
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const candidate=this.previewGraphLinks(edge.sourceId).find(p=>p.target.id===edge.targetId);
      if(!candidate||candidate.fingerprint!==fingerprint)throw Error(GRAPH_LINK_CHANGED);
      const saved=this.createGraphEdge(edge);
      this.db.exec("COMMIT");
      return saved;
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }

  readGraphAIEndpoints(raw:unknown):readonly [GraphNode,GraphNode]{
    const {sourceId,targetId}=parseGraphEdgePair(raw),{nodes,edges}=this.graph();
    const source=nodes.find(n=>n.id===sourceId),target=nodes.find(n=>n.id===targetId);
    if(!source||!target||source.needsReview||target.needsReview)throw Error(GRAPH_EDGE_AI_ERRORS.changed);
    for(const node of [source,target]){
      const current=this.getPassage(node.documentId,node.sourceOrdinal);
      if(current.revision!==node.sourceRevision||current.pageNumber!==node.sourcePage||
        !current.body.includes(node.evidence))throw Error(GRAPH_EDGE_AI_ERRORS.changed);
    }
    if(edges.some(e=>(e.sourceId===sourceId&&e.targetId===targetId)||
      (e.sourceId===targetId&&e.targetId===sourceId)))throw Error(GRAPH_EDGE_AI_ERRORS.changed);
    return [source,target];
  }
  createGraphEdgeFromAI(raw:unknown,quotes:readonly [string,string],now=new Date()):GraphEdge{
    const {sourceId,targetId,relation,note}=parseGraphEdge(raw);
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const nodes=this.readGraphAIEndpoints({sourceId,targetId});
      if(quotes.length!==2||!quotes.every((q,i)=>typeof q==="string"&&q.trim()&&q.length<=200&&nodes[i].evidence.includes(q)))
        throw Error(GRAPH_EDGE_AI_ERRORS.invalid);
      const edge=this.createGraphEdge({sourceId,targetId,relation,note},now);
      this.db.prepare("INSERT INTO knowledge_graph_ai_edges(edge_id) VALUES(?)").run(edge.id);
      const insert=this.db.prepare(`INSERT INTO knowledge_graph_ai_edge_sources(edge_id,side,document_id,
        source_ordinal,source_revision,source_page,quote) VALUES(?,?,?,?,?,?,?)`);
      nodes.forEach((n,i)=>insert.run(edge.id,i===0?"source":"target",n.documentId,n.sourceOrdinal,n.sourceRevision,n.sourcePage,quotes[i]));
      const saved=this.graph().edges.find(e=>e.id===edge.id)!;
      this.db.exec("COMMIT");
      return saved;
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }

  createGraphEdge(raw:unknown,now=new Date()):GraphEdge{
    const input=parseGraphEdge(raw);
    const allowed=this.db.prepare(`SELECT id,needs_review FROM knowledge_graph_nodes
      WHERE id IN (?,?)`).all(input.sourceId,input.targetId) as
      unknown as Array<{id:string;needs_review:number}>;
    if(allowed.length!==2)throw Error("Graph relation requires two existing nodes");
    if(allowed.some(n=>n.needs_review===1))
      throw Error("Review stale source nodes before creating new relations");
    const existing=this.db.prepare(`SELECT id FROM knowledge_graph_edges
      WHERE source_id=? AND target_id=? AND relation=?`)
      .get(input.sourceId,input.targetId,input.relation) as {id:string}|undefined;
    if(existing)return this.graph().edges.find(e=>e.id===existing.id)!;
    const count=this.db.prepare("SELECT count(*) AS n FROM knowledge_graph_edges").get() as {n:number};
    if(count.n>=400)throw Error("Graph relation limit (400) reached");
    const id=randomUUID();
    this.db.prepare(`INSERT INTO knowledge_graph_edges(
      id,source_id,target_id,relation,note,status,created_at
    ) VALUES(?,?,?,?,?,'confirmed',?)`)
      .run(id,input.sourceId,input.targetId,input.relation,input.note,now.toISOString());
    return this.graph().edges.find(e=>e.id===id)!;
  }
  /** Change the human annotation only; never replace evidence or merge edges implicitly. */
  editGraphEdge(raw:unknown):GraphEdge{
    const input=parseGraphEdgeEdit(raw);
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const {nodes,edges}=this.graph(),edge=edges.find(e=>e.id===input.id);
      if(!edge||edge.relation!==input.expectedRelation||edge.note!==input.expectedNote)
        throw Error(GRAPH_EDGE_EDIT_CHANGED);
      if(edge.status!=="confirmed"||![edge.sourceId,edge.targetId].every(id=>
        nodes.some(n=>n.id===id&&!n.needsReview)))throw Error(GRAPH_EDGE_EDIT_UNAVAILABLE);
      if(edges.some(e=>e.id!==edge.id&&e.sourceId===edge.sourceId&&e.targetId===edge.targetId&&
        e.relation===input.relation))throw Error(GRAPH_EDGE_EDIT_DUPLICATE);
      if(edge.relation!==input.relation||edge.note!==input.note)
        this.db.prepare("UPDATE knowledge_graph_edges SET relation=?,note=? WHERE id=?")
          .run(input.relation,input.note,edge.id);
      this.db.exec("COMMIT");
      return {...edge,relation:input.relation,note:input.note};
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  deleteGraphEdge(id:unknown):boolean{
    return Number(this.db.prepare("DELETE FROM knowledge_graph_edges WHERE id=?")
      .run(requireKnowledgeId(id)).changes)===1;
  }

  private readonly cardSelect=`SELECT c.*,d.title FROM knowledge_cards c
    JOIN knowledge_documents d ON d.id=c.document_id`;
  listCards():KnowledgeReviewCard[]{
    return (this.db.prepare(this.cardSelect+" ORDER BY c.next_due,c.created_at")
      .all() as unknown as CardRow[]).map(fromCard);
  }
  private card(id:string):KnowledgeReviewCard|null{
    const row=this.db.prepare(this.cardSelect+" WHERE c.id=?")
      .get(id) as unknown as CardRow|undefined;
    return row?fromCard(row):null;
  }

  requireDueReviewCard(cardId:string,expectedUpdatedAt:string,now=new Date()):KnowledgeReviewCard {
    const card=this.card(requireKnowledgeId(cardId));
    if(!card||card.updatedAt!==expectedUpdatedAt||card.nextDue>utcDay(now))
      throw Error("复习卡已改变、不再到期或已删除，请刷新后重试。");
    if(card.needsReview)throw Error("请先核对更新后的原文证据。");
    return card;
  }

  createCard(input:unknown,now=new Date(),reviewedEvidence?:{revision:number;quote:string}):KnowledgeReviewCard{
    const data=parseReviewCardInput(input);
    const doc=this.getDocument(data.documentId);
    const part=this.db.prepare(`SELECT c.body,cp.page_number FROM knowledge_chunks c
      LEFT JOIN knowledge_chunk_pages cp ON cp.document_id=c.document_id AND cp.ordinal=c.ordinal
      WHERE c.document_id=? AND c.ordinal=?`)
      .get(data.documentId,data.sourceOrdinal) as {body:string;page_number:number|null}|undefined;
    if(!part)throw Error("The cited document passage is no longer indexed");
    if(reviewedEvidence&&(doc.revision!==reviewedEvidence.revision||!reviewedEvidence.quote.trim()||
      reviewedEvidence.quote.length>200||!part.body.includes(reviewedEvidence.quote)))
      throw Error(AI_REVIEW_ERRORS.sourceChanged);
    const existing=this.db.prepare("SELECT id FROM knowledge_cards WHERE document_id=? AND question=?")
      .get(data.documentId,data.question) as {id:string}|undefined;
    if(existing){
      const card=this.card(existing.id)!;
      if(((reviewedEvidence||card.distractors||data.distractors)&&
        (card.answer!==data.answer||card.sourceOrdinal!==data.sourceOrdinal||
          JSON.stringify(card.distractors)!==JSON.stringify(data.distractors)))||
        (reviewedEvidence&&(card.needsReview||card.evidence!==reviewedEvidence.quote||
          card.sourceHash!==doc.contentHash)))
        throw Error(REVIEW_CHOICES_CONFLICT);
      return card;
    }
    const id=randomUUID(),stamp=now.toISOString();
    this.db.prepare(`INSERT INTO knowledge_cards(
      id,document_id,source_ordinal,evidence,source_hash,source_page,needs_review,question,answer,
      interval_days,review_count,next_due,created_at,updated_at,distractors_json)
      VALUES(?,?,?,?,?,?,0,?,?,0,0,?,?,?,?)`).run(
        id,data.documentId,data.sourceOrdinal,reviewedEvidence?.quote??part.body.slice(0,500),
        doc.contentHash,part.page_number??null,data.question,data.answer,utcDay(now),stamp,stamp,
        data.distractors?JSON.stringify(data.distractors):null);
    return this.card(id)!;
  }
  /** Optimistic concurrency: editing the user's wording never alters ratings,
   * due date, original citation or the source review warning. */
  editCard(raw:unknown,now=new Date()):KnowledgeReviewCard{
    const v=parseReviewCardEdit(raw);
    const original=this.card(v.id);
    if(!original||original.updatedAt!==v.expectedUpdatedAt)throw Error(REVIEW_CARD_EDIT_CHANGED);
    const distractors=v.distractors===undefined?original.distractors:v.distractors;
    const choices=distractors?JSON.stringify(parseChoiceDistractors(distractors,v.answer)):null;
    const changed=this.db.prepare(
      "UPDATE knowledge_cards SET question=?,answer=?,distractors_json=?,updated_at=? WHERE id=? AND updated_at=?")
      .run(v.question,v.answer,choices,now.toISOString(),v.id,v.expectedUpdatedAt);
    if(Number(changed.changes)!==1)throw Error(REVIEW_CARD_EDIT_CHANGED);
    return this.card(v.id)!;
  }

  /** The selected passage must have been shown to the user at exactly the
   * revision they confirm. Old citation evidence is archived locally and
   * review attempts + spaced repetition schedule are deliberately unchanged.
   * Main must not silently auto-confirm changed documents. */
  rebindCardEvidence(raw:unknown,now=new Date()):KnowledgeReviewCard{
    const v=parseReviewCardRebind(raw);
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const existing=this.card(v.id);
      if(!existing||existing.updatedAt!==v.expectedUpdatedAt)
        throw Error("Review card changed or no longer exists; reload before confirming");
      const source=this.db.prepare(
        "SELECT revision,content_hash FROM knowledge_documents WHERE id=?")
        .get(existing.documentId) as {revision:number;content_hash:string}|undefined;
      if(!source||source.revision!==v.expectedDocumentRevision)
        throw Error("Source document changed after preview; review the latest version");
      const passage=this.db.prepare(`
        SELECT c.body,cp.page_number FROM knowledge_chunks c
        LEFT JOIN knowledge_chunk_pages cp ON cp.document_id=c.document_id
          AND cp.ordinal=c.ordinal
        WHERE c.document_id=? AND c.ordinal=?
      `).get(existing.documentId,v.sourceOrdinal) as
        {body:string;page_number:number|null}|undefined;
      if(!passage)
        throw Error("Selected source passage no longer exists");
      this.db.prepare(`
        INSERT INTO knowledge_card_evidence_history(
          card_id,source_ordinal,evidence,source_hash,source_page,archived_at
        ) VALUES(?,?,?,?,?,?)
      `).run(existing.id,existing.sourceOrdinal,existing.evidence,
        existing.sourceHash,existing.sourcePage,now.toISOString());
      const result=this.db.prepare(`
        UPDATE knowledge_cards SET source_ordinal=?,evidence=?,source_hash=?,
          source_page=?,needs_review=0,updated_at=?
        WHERE id=? AND updated_at=?
      `).run(v.sourceOrdinal,passage.body.slice(0,500),source.content_hash,
        passage.page_number??null,now.toISOString(),v.id,v.expectedUpdatedAt);
      if(Number(result.changes)!==1)
        throw Error("Review card changed during source confirmation");
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    return this.card(v.id)!;
  }
  /** Read-only, bounded provenance review; old excerpts remain local and
   * are deleted together with their owning review card or document. */
  cardEvidenceHistory(value:unknown):ReviewCardEvidenceHistory[]{
    const id=requireKnowledgeId(value);
    if(!this.card(id))throw Error("Review card was not found");
    const records=this.db.prepare(`
      SELECT source_ordinal,evidence,source_hash,source_page,archived_at
      FROM knowledge_card_evidence_history WHERE card_id=?
      ORDER BY id DESC LIMIT 30
    `).all(id) as Array<{source_ordinal:number;evidence:string;
      source_hash:string;source_page:number|null;archived_at:string}>;
    return records.map(r=>({sourceOrdinal:r.source_ordinal,evidence:r.evidence,
      sourceHash:r.source_hash,sourcePage:r.source_page??null,archivedAt:r.archived_at}));
  }

  private readonly mistakeSelect=`SELECT m.id,m.card_id AS cardId,d.title AS documentTitle,
      m.question,m.wrong_choice AS wrongChoice,m.answer AS correctAnswer,m.evidence,
      m.source_ordinal AS sourceOrdinal,m.source_page AS sourcePage,m.created_at AS createdAt,
      (c.needs_review=0 AND c.distractors_json IS NOT NULL AND c.question=m.question
        AND c.answer=m.answer AND c.evidence=m.evidence AND c.source_hash=m.source_hash
        AND c.source_ordinal=m.source_ordinal AND c.source_page IS m.source_page) AS canGenerate
    FROM knowledge_review_mistakes m JOIN knowledge_cards c ON c.id=m.card_id
      JOIN knowledge_documents d ON d.id=c.document_id`;
  private mistake(id:string):ReviewMistake|null{
    const row=this.db.prepare(this.mistakeSelect+" WHERE m.id=?").get(id) as
      (Omit<ReviewMistake,"canGenerate">&{canGenerate:number})|undefined;
    return row?{...row,canGenerate:row.canGenerate===1}:null;
  }
  listReviewMistakes():ReviewMistake[]{
    const rows=this.db.prepare(this.mistakeSelect+" ORDER BY m.created_at DESC,m.id LIMIT ?")
      .all(MAX_REVIEW_MISTAKES) as unknown as Array<Omit<ReviewMistake,"canGenerate">&{canGenerate:number}>;
    return rows.map(row=>({...row,canGenerate:row.canGenerate===1}));
  }
  saveReviewMistake(raw:unknown,now=new Date()):ReviewMistake{
    const input=parseReviewMistakeSave(raw),card=this.card(input.cardId);
    if(!card||card.needsReview||input.expectedUpdatedAt!==card.updatedAt)
      throw Error(REVIEW_MISTAKE_ERRORS.stale);
    if(!card.distractors?.includes(input.wrongChoice)||card.answer===input.wrongChoice)
      throw Error(REVIEW_MISTAKE_ERRORS.invalid);
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const existing=this.db.prepare(`SELECT id FROM knowledge_review_mistakes WHERE
        card_id=? AND source_hash=? AND source_ordinal=? AND question=? AND answer=?
        AND evidence=? AND wrong_choice=?`).get(card.id,card.sourceHash,card.sourceOrdinal,
          card.question,card.answer,card.evidence,input.wrongChoice) as {id:string}|undefined;
      let id=existing?.id;
      if(!id){
        const count=this.db.prepare("SELECT COUNT(*) AS total FROM knowledge_review_mistakes")
          .get() as {total:number};
        if(count.total>=MAX_REVIEW_MISTAKES)throw Error(REVIEW_MISTAKE_ERRORS.full);
        id=randomUUID();
        this.db.prepare(`INSERT INTO knowledge_review_mistakes(
          id,card_id,question,answer,wrong_choice,evidence,source_hash,source_ordinal,source_page,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,card.id,card.question,card.answer,input.wrongChoice,
            card.evidence,card.sourceHash,card.sourceOrdinal,card.sourcePage,now.toISOString());
      }
      const saved=this.mistake(id);
      if(!saved)throw Error(REVIEW_MISTAKE_ERRORS.unavailable);
      this.db.exec("COMMIT");return saved;
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  removeReviewMistake(id:unknown):boolean{
    return Number(this.db.prepare("DELETE FROM knowledge_review_mistakes WHERE id=?")
      .run(requireKnowledgeId(id)).changes)===1;
  }

  requireReviewMistakeSource(id:unknown):{record:ReviewMistake;passage:KnowledgePassage}{
    const record=this.mistake(requireKnowledgeId(id)),card=record?this.card(record.cardId):null;
    if(!record?.canGenerate||!card)throw Error(REVIEW_MISTAKE_ERRORS.unavailable);
    const passage=this.getPassage(card.documentId,card.sourceOrdinal);
    if(!passage.body.includes(record.evidence)||passage.pageNumber!==record.sourcePage)
      throw Error(REVIEW_MISTAKE_ERRORS.unavailable);
    return {record,passage};
  }

  removeCard(value:unknown):boolean{
    return Number(this.db.prepare("DELETE FROM knowledge_cards WHERE id=?")
      .run(requireKnowledgeId(value)).changes)===1;
  }
  reviewCard(input:unknown,ratingValue:unknown,now=new Date(),expectedUpdatedAt?:string):KnowledgeReviewCard{
    const id=requireKnowledgeId(input),rating=parseReviewRating(ratingValue);
    const existing=this.card(id);
    if(!existing)throw Error("Review card was not found");
    if(existing.needsReview)
      throw Error("Source evidence must be reviewed before grading this card");
    const today=utcDay(now);
    const previous=this.db.prepare(`SELECT rating FROM knowledge_review_attempts
      WHERE card_id=? AND review_day=?`).get(id,today);
    if(previous)return this.card(id)!; // one review/card/day; retries are idempotent.
    if(expectedUpdatedAt!==undefined&&existing.updatedAt!==expectedUpdatedAt)
      throw Error(REVIEW_CARD_CHANGED);
    if(existing.nextDue>today)throw Error("This card is not due yet");
    const next=nextReviewInterval(existing.intervalDays,rating);
    this.db.exec("BEGIN IMMEDIATE");
    try{
      this.db.prepare(`INSERT INTO knowledge_review_attempts(
        card_id,review_day,rating,interval_days,reviewed_at
      ) VALUES(?,?,?,?,?)`).run(id,today,rating,next,now.toISOString());
      this.db.prepare(`UPDATE knowledge_cards SET interval_days=?,
        review_count=review_count+1,next_due=?,updated_at=? WHERE id=?`)
        .run(next,dueDay(now,next),now.toISOString(),id);
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    return this.card(id)!;
  }
  /** A personal date override, not a review attempt or an interval change. */
  rescheduleCard(input:unknown,now=new Date()):KnowledgeReviewCard{
    const {id,expectedUpdatedAt,date}=parseReviewSchedule(input,now);
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const existing=this.card(id);
      if(!existing||existing.updatedAt!==expectedUpdatedAt)throw Error(REVIEW_SCHEDULE_CHANGED);
      if(date!==existing.nextDue){
        const today=utcDay(now);
        if(date===today&&this.db.prepare(`SELECT 1 FROM knowledge_review_attempts
          WHERE card_id=? AND review_day=?`).get(id,today))throw Error(REVIEW_SCHEDULE_ALREADY_RATED);
        const stamp=new Date(Math.max(now.getTime(),Date.parse(existing.updatedAt)+1)).toISOString();
        this.db.prepare("UPDATE knowledge_cards SET next_due=?,updated_at=? WHERE id=?")
          .run(date,stamp,id);
      }
      const result=this.card(id)!;
      this.db.exec("COMMIT");
      return result;
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  progress(now=new Date()):ReviewProgress{
    const today=utcDay(now);
    const row=this.db.prepare(`SELECT
      (SELECT COUNT(*) FROM knowledge_cards WHERE next_due<=?) AS due,
      (SELECT COUNT(*) FROM knowledge_cards) AS total,
      (SELECT COUNT(*) FROM knowledge_review_attempts WHERE review_day=?) AS reviewed
    `).get(today,today) as {due:number;total:number;reviewed:number};
    return {due:Number(row.due),total:Number(row.total),reviewedToday:Number(row.reviewed)};
  }
}
