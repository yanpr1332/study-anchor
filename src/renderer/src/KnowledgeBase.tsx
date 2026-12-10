import { useEffect, useRef, useState, type FormEvent } from "react";
import KnowledgeGraph from "./KnowledgeGraph";
import SafeKnowledgePreview from "./SafeKnowledgePreview";
import TranscriptCorrectionEditor from "./TranscriptCorrectionEditor";
import TranscriptMediaPlayer from "./TranscriptMediaPlayer";
import LocalTranscription from "./LocalTranscription";
import LocalOcr,{OcrOriginalPreview} from "./LocalOcr";
import WebExcerptCapture from "./WebExcerptCapture";
import KnowledgeAIFlashcard from "./KnowledgeAIFlashcard";
import KnowledgeAIHelper from "./KnowledgeAIHelper";
import LocalEvaluationLab from "./LocalEvaluationLab";
import ReviewChoiceEditor from "./ReviewChoiceEditor";
import {CHOICE_OPTION_MAX} from "../../shared/knowledge-model";
import ReviewMistakeBook from "./ReviewMistakeBook";
import ReviewCardPractice from "./ReviewCardPractice";
import ReviewCardSchedule from "./ReviewCardSchedule";
import ReviewCardMaintenance from "./ReviewCardMaintenance";
import KnowledgeSourceLifecycle from "./KnowledgeSourceLifecycle";
import RecoveryCenter from "./RecoveryCenter";
import "./KnowledgeSearch.css";
import type {GlobalSearchHit} from "../../shared/global-search-model";
import {focusSearchTarget} from "./GlobalSearch";
import {localDateKey} from "./calendar";
import {QUICK_NOTE_MAX_BODY,type LocalNoteEdit} from "../../shared/quick-capture-model";
import {DEFAULT_REVIEW_TASK_TITLE} from "../../shared/review-task-model";
import type {
  KnowledgeDocument, KnowledgeSnapshot, KnowledgeSearchHit, KnowledgeSearchMode, KnowledgeSearchReport,
  KnowledgeReviewCard, ReviewProgress, ReviewRating, ReviewScheduleInput, KnowledgePassage, KnowledgeEmbeddingStatus, KnowledgeNeuralRuntimeStatus, KnowledgeEvaluationReport,
} from "../../shared/knowledge-model";

function detail(error:unknown):string{
  return error instanceof Error?error.message:"本地知识库操作未完成";
}
const emptyProgress:ReviewProgress={due:0,total:0,reviewedToday:0};
const day=()=>new Date().toISOString().slice(0,10);

function searchMethod(report:KnowledgeSearchReport):string{
  if(report.mode==="hybrid")return "本次使用了精确、容错和本机语义检索。";
  switch(report.fallback){
    case "requested":return "本次仅使用精确和容错检索（按你的选择）。";
    case "model-unavailable":return "本次使用了精确和容错检索；本机语义模型未启用或无法加载。";
    case "no-index":return "本次使用了精确和容错检索；目前没有可用的语义索引片段。";
    case "query-unencodable":return "本机模型无法编码这条查询；已返回精确和容错结果。";
    case "inference-failed":return "本机语义检索未成功；已返回精确和容错结果。";
    case "model-changed":return "查询时模型已变更；已返回精确和容错结果，可重新搜索。";
  }
}

export function KnowledgeSearchResults({query,report,busy,onOpen}:{
  query:string;report:KnowledgeSearchReport;busy:boolean;onOpen:(hit:KnowledgeSearchHit)=>void;
}){
  return <section className="panel kb-results" aria-label="本地搜索结果">
    <div className="eyebrow">TRACEABLE EXCERPTS</div>
    <h2>「{query}」 · {report.hits.length} 条结果</h2>
    <p className="privacy-note" role="status">{searchMethod(report)}</p>
    {report.hits.length===0
      ?<p className="empty-state">没有找到匹配的原文片段。试试更短的关键词或原文中的术语。</p>
      :<ul className="kb-result-list">{report.hits.map(hit=><li
        key={`${hit.documentId}:${hit.ordinal}`}>
        <button className="kb-source-link" disabled={busy}
          onClick={()=>onOpen(hit)}>{hit.documentTitle} · {
            hit.matchType==="semantic"?"本地语义":hit.matchType==="fuzzy"?"容错匹配":"精确匹配"
          } · {hit.pageNumber?`来源第 ${hit.pageNumber} 页 · `:""}原文片段 #{hit.ordinal+1} · v{hit.documentRevision}</button>
        <p>{hit.excerpt}</p>
      </li>)}</ul>}
  </section>;
}

export default function KnowledgeBase({searchHit,refreshSignal=0,onTasksChanged}:{
  searchHit?:Extract<GlobalSearchHit,{kind:"knowledge"}>;
  refreshSignal?:number;
  onTasksChanged?:()=>Promise<void>;
}={}){
  const [documents,setDocuments]=useState<KnowledgeDocument[]>([]);
  const [documentsLoaded,setDocumentsLoaded]=useState(false);
  const [selected,setSelected]=useState<KnowledgeSnapshot|null>(null);
  const [noteDraft,setNoteDraft]=useState<LocalNoteEdit|null>(null);
  const searchLoad=useRef(0);
  const [passage,setPassage]=useState<KnowledgePassage|null>(null);
  const [query,setQuery]=useState("");
  const [searchMode,setSearchMode]=useState<KnowledgeSearchMode>("auto");
  const [searchRun,setSearchRun]=useState<{query:string;report:KnowledgeSearchReport}|null>(null);
  const [embeddingStatus,setEmbeddingStatus]=useState<KnowledgeEmbeddingStatus|null>(null);
  const [neuralKind,setNeuralKind]=useState<"e5"|"bge">("e5");
  const [neuralRuntime,setNeuralRuntime]=useState<KnowledgeNeuralRuntimeStatus|null>(null);
  const [evaluation,setEvaluation]=useState<KnowledgeEvaluationReport|null>(null);
  const [cards,setCards]=useState<KnowledgeReviewCard[]>([]);
  const [progress,setProgress]=useState<ReviewProgress>(emptyProgress);
  const [sourceOrdinal,setSourceOrdinal]=useState<number|null>(null);
  const [question,setQuestion]=useState("");
  const [answer,setAnswer]=useState("");
  const [distractors,setDistractors]=useState<string[]|null>(null);
  const [reviewTask,setReviewTask]=useState<{
    cardId:string;expectedUpdatedAt:string;title:string;dueDate:string;
  }|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [activeTab,setActiveTab]=useState<"library"|"review"|"graph"|"mistakes">("library");
  const [readingMode,setReadingMode]=useState<"preview"|"source">("preview");

  async function reload():Promise<void>{
    const [docs,items,summary,embeddings]=await Promise.all([
      window.desktop.knowledge.documents(),window.desktop.knowledge.cards(),
      window.desktop.knowledge.progress(),window.desktop.knowledge.embeddingStatus(),
    ]);
    setDocuments(docs);setDocumentsLoaded(true);setCards(items);setProgress(summary);setEmbeddingStatus(embeddings);
  }

  useEffect(()=>{
    let active=true;
    void window.desktop.knowledge.documents().then(docs=>{
      if(active){setDocuments(docs);setDocumentsLoaded(true);}
    }).catch(reason=>{if(active)setError(detail(reason));});
    void Promise.all([window.desktop.knowledge.cards(),window.desktop.knowledge.progress()])
      .then(([items,summary])=>{if(active){setCards(items);setProgress(summary);}})
      .catch(reason=>{if(active)setError(detail(reason));});
    void window.desktop.knowledge.embeddingStatus().then(embeddings=>{
      if(active)setEmbeddingStatus(embeddings);
    }).catch(()=>{/* Missing optional model status never blocks baseline search. */});
    return ()=>{active=false;};
  },[refreshSignal]);

  useEffect(()=>{
    if(!embeddingStatus?.running)return;
    let active=true;
    const timer=window.setInterval(()=>{
      void window.desktop.knowledge.embeddingStatus().then(value=>{
        if(active)setEmbeddingStatus(value);
      }).catch(()=>{});
    },1200);
    return ()=>{active=false;window.clearInterval(timer);};
  },[embeddingStatus?.running]);

  async function perform(fn:()=>Promise<void>):Promise<void>{
    if(busy)return;
    searchLoad.current++;
    setBusy(true);setError("");setNotice("");
    try{await fn();}catch(reason){setError(detail(reason));}
    finally{setBusy(false);}
  }

  function chooseSource(doc:KnowledgeSnapshot,part:KnowledgePassage):void{
    setNoteDraft(null);setSelected(doc);setPassage(part);setSourceOrdinal(part.ordinal);
    setReadingMode("preview");
    setQuestion("");setAnswer("");setDistractors(null);
  }

  async function openDocument(id:string,ordinal:number|null=null):Promise<void>{
    await perform(async()=>{
      const [doc,part]=await Promise.all([
        window.desktop.knowledge.get(id),
        window.desktop.knowledge.passage(id,ordinal??0),
      ]);
      chooseSource(doc,part);
    });
  }

  useEffect(()=>{
    if(!searchHit)return;
    const request=++searchLoad.current;
    let active=true;
    setActiveTab("library");
    setNoteDraft(null);setError("");
    setSelected(null);setPassage(null);setSourceOrdinal(null);
    void Promise.all([
      window.desktop.knowledge.get(searchHit.id),
      window.desktop.knowledge.passage(searchHit.id,searchHit.ordinal??0),
    ]).then(([doc,part])=>{
      if(!active||request!==searchLoad.current)return;
      if(doc.revision!==searchHit.revision||part.revision!==doc.revision)
        throw Error("资料版本已变化，请重新搜索。");
      chooseSource(doc,part);
    }).catch(()=>{
      if(active&&request===searchLoad.current)setError("无法打开该搜索结果；资料可能已经更新或移除，请重新搜索。");
    });
    return ()=>{active=false;};
  },[searchHit]);

  async function saveLocalNote(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!noteDraft||selected?.sourceKind!=="local-note"||selected.id!==noteDraft.id||
       selected.revision!==noteDraft.expectedRevision)return;
    await perform(async()=>{
      const result=await window.desktop.knowledge.editLocalNote(noteDraft);
      setNoteDraft(null);
      setNotice(result.changed?"本机笔记已更新。旧版复习卡和图谱证据保留，待重新核对。":"笔记未变化。");
      if(!result.changed)return;
      setSelected(null);setPassage(null);setSourceOrdinal(null);
      setSearchRun(null);setEvaluation(null);
      const [doc,part]=await Promise.all([
        window.desktop.knowledge.get(result.document.id),
        window.desktop.knowledge.passage(result.document.id,0),
      ]);
      if(doc.revision===part.revision)chooseSource(doc,part);
      await reload();
    });
  }

  function exportSelectedText(){
    if(!selected)return;
    const {id,revision}=selected;
    void perform(async()=>{
      const result=await window.desktop.knowledge.exportText({id,expectedRevision:revision});
      if(result.saved)setNotice("已导出当前文本快照。原资料未修改。");
    });
  }

  async function importFile():Promise<void>{
    await perform(async()=>{
      const imported=await window.desktop.knowledge.importFile();
      if(!imported)return; // Native file picker cancelled.
      const [doc,part]=await Promise.all([
        window.desktop.knowledge.get(imported.document.id),
        window.desktop.knowledge.passage(imported.document.id,0),
      ]);
      chooseSource(doc,part);
      await reload();
      setSearchRun(null);
      setNotice(imported.changed
        ?"资料已建立本机全文索引；原文件未被修改或上传，阅读预览不会执行文档代码。"
        :"文件内容未变化，已有索引保持不变。");
    });
  }

  async function find(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    const term=query.trim();
    if(!term||busy||!documents.length)return;
    await perform(async()=>{
      setSearchRun(null);
      const report=await window.desktop.knowledge.search(term,searchMode);
      setSearchRun({query:term,report});
    });
  }

  async function openHit(hit:KnowledgeSearchHit):Promise<void>{
    await openDocument(hit.documentId,hit.ordinal);
    setActiveTab("library");
  }

  async function addCard(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(!selected || sourceOrdinal===null)return;
    await perform(async()=>{
      await window.desktop.knowledge.createCard({
        documentId:selected.id,sourceOrdinal,question,answer,...(distractors?{distractors}:{}),
      });
      setQuestion("");setAnswer("");setDistractors(null);
      await reload();
      setNotice(distractors?"单选题已保存，附有这段原文证据。":"复习卡已保存，包含该段原文证据。答案由你编写，不由 AI 猜测。");
    });
  }

  async function confirmReviewTask(event:FormEvent<HTMLFormElement>):Promise<void>{
    event.preventDefault();
    if(!reviewTask)return;
    await perform(async()=>{
      const result=await window.desktop.knowledge.confirmReviewTask(reviewTask);
      setReviewTask(null);
      setNotice(result.created?"已加入个人待办。可在「学习规划」生成并确认时间安排。":"本轮复习已加入过个人待办，没有重复创建。");
      await onTasksChanged?.();
    });
  }

  async function deleteDocument():Promise<void>{
    if(!selected)return;
    const prompt=selected.sourceKind==="local-note"
      ?`永久删除本机笔记「${selected.title}」、关联复习卡和图谱记录？笔记没有独立原件。`
      :`删除本地知识库中的「${selected.title}」、复习卡及对应知识图谱节点/关系？原始磁盘文件不会删除。`;
    if(!window.confirm(prompt))return;
    await perform(async()=>{
      await window.desktop.knowledge.delete(selected.id);
      setSelected(null);setPassage(null);setSourceOrdinal(null);setSearchRun(null);
      await reload();setNotice(selected.sourceKind==="local-note"?"本机笔记和关联记录已删除。":"索引和相关复习卡已删除；原始文件仍在原路径。");
    });
  }

  async function grade(card:KnowledgeReviewCard,rating:ReviewRating):Promise<void>{
    await perform(async()=>{
      try{await window.desktop.knowledge.reviewCard(card.id,rating,card.updatedAt);}
      catch(reason){await reload().catch(()=>{});throw reason;}
      await reload();
      setNotice("已按你的自评更新下次复习日期；这是离线规则调度，不是 AI/FSRS。");
    });
  }

  async function reschedule(input:ReviewScheduleInput):Promise<void>{
    await perform(async()=>{
      let saved:KnowledgeReviewCard;
      try{saved=await window.desktop.knowledge.rescheduleCard(input);}
      catch(reason){await reload().catch(()=>{});throw reason;}
      if(reviewTask?.cardId===saved.id)setReviewTask(null);
      await reload();
      setNotice(`下次复习：${saved.nextDue}（UTC）。掌握度与评价记录未变。`);
    });
  }

  async function removeCard(card:KnowledgeReviewCard):Promise<void>{
    if(!window.confirm(`删除复习卡「${card.question}」？`))return;
    await perform(async()=>{
      await window.desktop.knowledge.removeCard(card.id);
      await reload();
    });
  }

  async function backup(includeOriginals=false):Promise<void>{
    if(!window.confirm(includeOriginals
      ?"创建本机数据库备份，并加入你接下来选择的知识库原件？最多 20 份，每份 32 MiB，总计 128 MiB。备份未单独加密，不会上传。"
      :"创建一次本机 SQLite 备份？备份包含个人任务、邮件头缓存与知识库，默认未单独加密。请勿把备份上传到公开位置。"))return;
    await perform(async()=>{
      const result=await window.desktop.backup.create(includeOriginals);
      if(!result)return;
      setNotice(`已在本机创建 ${result.databases.length} 份 SQLite 数据库备份并检查完整性。目录：${result.folder}。${result.originals?`已加入 ${result.originals} 份所选原件。`:"未包含磁盘原件。"}备份未单独加密，也不包含登录凭据。`);
    });
  }

  async function importOfflineModel():Promise<void>{
    if(!window.confirm(
      "仅导入你自行获得、已确认来源及许可的本机 UTF-8 .vec 词向量文件（最大 32 MiB）。"+
      "Study Anchor 不会联网下载模型，也不会上传个人资料；模型文件会复制到本机数据目录。"+
      "这是静态词向量模型，不是 E5/BGE Transformer，检索质量取决于词表覆盖率。继续？"))return;
    await perform(async()=>{
      const status=await window.desktop.knowledge.importOfflineModel(true);
      if(!status)return;
      setEmbeddingStatus(status);setEvaluation(null);
      setNotice("离线词向量模型已校验并导入。点击「构建本机语义索引」才会处理已导入的资料。");
    });
  }
  async function checkNeuralRuntime():Promise<void>{
    await perform(async()=>{
      const result=await window.desktop.knowledge.checkNeuralRuntime();
      setNeuralRuntime(result);
      setNotice(result.ready?"本地 Python + ONNX CPU 依赖检查通过；仍需实际模型导入与人工检索评测。":
        "本地运行环境尚未就绪：请查看下方具体原因和安装说明。");
    });
  }

  async function importNeuralModel():Promise<void>{
    if(!window.confirm(
      "你需要自行获得并核对 E5/BGE 第三方模型的许可、来源和完整 ONNX 文件。"+
      "此设备必须已配置离线 Python 环境（numpy、onnxruntime、transformers）。"+
      "软件只复制校验过的 ONNX 权重和 tokenizer 数据，在本机 CPU 推理，绝不上传文档或在线下载权重。"+
      "只有真实推理进程通过模型与维度预检才会替换当前语义索引。继续？"
    ))return;
    await perform(async()=>{
      const result=await window.desktop.knowledge.importNeuralModel(true,neuralKind);
      if(!result)return;
      setEmbeddingStatus(result);setEvaluation(null);
      setNotice("ONNX 神经模型已通过真实 CPU 启动与维度预检。需要重新构建语义索引。");
    });
  }
  async function startOfflineIndex():Promise<void>{
    await perform(async()=>{
      const status=await window.desktop.knowledge.startOfflineIndex();
      setEmbeddingStatus(status);setEvaluation(null);
      setNotice("已开始在本机逐批生成词向量；可取消，已写入的完整批次会保留。");
    });
  }
  async function cancelOfflineIndex():Promise<void>{
    await perform(async()=>{
      setEmbeddingStatus(await window.desktop.knowledge.cancelOfflineIndex());
      setNotice("已请求取消后续索引；再次开始可从尚未索引的资料继续。");
    });
  }
  async function removeOfflineModel():Promise<void>{
    if(!window.confirm(
      "删除本机已安装的词向量模型副本及全部派生向量？原文、复习卡和知识图谱不会删除。"+
      "模型来源文件及历史磁盘备份不会被自动擦除。"))return;
    await perform(async()=>{
      setEmbeddingStatus(await window.desktop.knowledge.removeOfflineModel(
        "REMOVE_LOCAL_MODEL_AND_VECTORS"));
      setSearchRun(null);setEvaluation(null);
      setNotice("本机模型副本及当前向量索引已清除，原始知识库资料仍完整保留。");
    });
  }

  async function exportEvidenceCatalog():Promise<void>{
    if(!window.confirm(
      "导出的本机 JSON 包含最多 500 个知识库原文片段的标题、引用 ID、PDF 页码和最多 240 字摘要。"+
      "内容可能涉及你的私人学习资料，请妥善保管、不要上传公共仓库或聊天。"+
      "文件只会保存到你在系统对话框中选择的位置，已存在文件不会被自动覆盖。继续？"))return;
    await perform(async()=>{
      const saved=await window.desktop.knowledge.exportEvidenceCatalog(true);
      if(saved)setNotice("已将 "+saved.exported+"/"+saved.total+
        " 条证据引用保存至本机："+saved.path+
        (saved.truncated?"。超出上限的片段未导出。":"。")+
        " 请人工填写标注查询与相关证据，不能直接把目录文件当成评测标签。");
    });
  }
  async function evaluateOfflineModel():Promise<void>{
    if(!window.confirm(
      "只选择你自己创建的本机 JSON 检索相关性标注文件（最多 100 条查询、128 KiB）。"+
      "本轮会在此设备上分别运行原始检索与混合检索，不会上传原文、查询或标签。"+
      "模型需要先完成至少一部分索引，耗时随标注集和设备性能变化。继续？"))return;
    await perform(async()=>{
      const result=await window.desktop.knowledge.evaluateOfflineModel(true);
      if(result){setEvaluation(result);
        setNotice("本机评测已完成；显示的分数仅适用于所选标注集和当前模型版本，不代表通用多语准确率。");
      }
    });
  }
  const pct=(value:number)=>Math.round(value*1000)/10+"%";

  const dueCards=cards.filter(card=>card.nextDue<=day());
  const currentSource=passage?.body??null;

  return <section className="kb-page">
    <div className="page-heading">
      <div><div className="eyebrow">OFFLINE KNOWLEDGE</div><h1>个人知识库</h1>
        <p>原文可追溯的本地索引 · 安全阅读 · 离线容错检索 · 自编复习卡</p></div>
      <span className="count-chip">{documents.length} 份本机资料</span>
    </div>
    <div className="connector-warning" role="note">
      <strong>本地优先：</strong>支持明确选择的 UTF-8 Markdown、HTML、LaTeX、TXT、SRT 和 VTT（2 MiB），以及有可选文字的 PDF、DOCX 和 PPTX。预览仅支持安全标签和常用 MathML 公式，
      不执行 HTML 脚本、远程资源或 TeX 命令。完整 TeX 编译和复杂宏包尚未实现。
      配置本机引擎后可从 WAV 生成机器转写草稿。离线阅读和搜索不会上传资料；
      只有你在下方逐段核对并明确确认时，才会进行可计费的单次 AI 解释。
    </div>
    {error&&<div className="error-banner" role="alert"><span>{error}</span>
      <button onClick={()=>setError("")}>关闭</button></div>}
    {notice&&<div className="connector-notice" role="status">{notice}</div>}
    <div className="kb-toolbar">
      <div className="filter-tabs">
        <button className={activeTab==="library"?"chip selected":"chip"}
          onClick={()=>setActiveTab("library")}>资料与搜索</button>
        <button className={activeTab==="graph"?"chip selected":"chip"}
          onClick={()=>setActiveTab("graph")}>知识图谱</button>
        <button className={activeTab==="review"?"chip selected":"chip"}
          onClick={()=>setActiveTab("review")}>今日复习 ({progress.due})</button>
        <button className={activeTab==="mistakes"?"chip selected":"chip"}
          onClick={()=>setActiveTab("mistakes")}>错题本</button>
      </div>
      <div className="button-row">
        <button className="secondary-button" disabled={busy} onClick={()=>void backup()}>
          备份本地数据库
        </button>
        <button className="secondary-button" disabled={busy} onClick={()=>void backup(true)}>备份数据库并选原件</button>
        <button className="primary-button" disabled={busy} onClick={()=>void importFile()}>
          {busy?"处理中…":"选择并导入资料"}
        </button>
      </div>
    </div>

    <RecoveryCenter onTasksChanged={onTasksChanged}/>
    <LocalTranscription disabled={busy} perform={perform}
      onSaved={()=>setNotice("已另存 SRT 转写草稿。可以导入校对并用配套录音核对时间。")}/>
    <WebExcerptCapture disabled={busy} perform={perform} onImported={async(result)=>{
      const [doc,part]=await Promise.all([window.desktop.knowledge.get(result.document.id),
        window.desktop.knowledge.passage(result.document.id,0)]);
      if(doc.revision===part.revision)chooseSource(doc,part);
      setActiveTab("library");setSearchRun(null);await reload();
      setNotice(result.changed?"网页摘录已加入本机索引。应用没有访问原网页。":"相同的网页摘录已在知识库。");
    }}/>
    <LocalOcr disabled={busy} perform={perform} onImported={async(result)=>{
      const [doc,part]=await Promise.all([window.desktop.knowledge.get(result.document.id),
        window.desktop.knowledge.passage(result.document.id,0)]);
      if(doc.revision===part.revision)chooseSource(doc,part);
      setActiveTab("library");setSearchRun(null);
      await reload();
      setNotice(result.changed?"识字结果已加入本机索引。原件未修改，请核对文字。":"原件与识字结果未变，保留当前索引。");
    }}/>

    {activeTab==="library"&&<>
      <form className="kb-search" onSubmit={event=>void find(event)}>
        <label htmlFor="kb-search-input">搜索本机资料</label>
        <div className="kb-search-row">
          <input id="kb-search-input" type="search" maxLength={120} required value={query}
            onChange={event=>setQuery(event.target.value)}
            aria-describedby="kb-search-hint"
            placeholder="例如 DNA polymerase / 实验报告" />
          <button className="primary-button" disabled={busy||!documents.length||!query.trim()} type="submit">
            本地搜索
          </button>
        </div>
        <p className="privacy-note kb-search-hint" id="kb-search-hint">
          {!documentsLoaded ? "本地资料列表尚未就绪。"
            : documents.length ? "导入即能搜索，支持少量拼写偏差。不需要网络、模型或 API Key。"
              : "请先导入一份资料，即可直接搜索；不需要安装模型。"}
        </p>
        <label className="kb-search-mode"><input type="checkbox" disabled={busy}
          checked={searchMode==="lexical"} onChange={e=>setSearchMode(e.target.checked?"lexical":"auto")}/>
          仅搜关键词（不运行语义模型）
        </label>
      </form>
      {searchRun&&<KnowledgeSearchResults query={searchRun.query} report={searchRun.report}
        busy={busy} onOpen={hit=>void openHit(hit)}/>}
      <details className="panel kb-optional-model">
        <summary>增强语义搜索（可选）</summary>
        <div className="kb-optional-model-body">
          <h3>本机语义索引</h3>
          <p className="privacy-note" role="status">
            {!embeddingStatus ? "还未取得语义模型状态；不影响关键词搜索。"
              : embeddingStatus.installed ? "已安装 "+(
                embeddingStatus.engine==="onnx-e5"?"multilingual-e5-small 神经 ONNX":
                embeddingStatus.engine==="onnx-bge"?"bge-small-zh-v1.5 神经 ONNX":
                "静态词向量")+" · 已索引 "+embeddingStatus.indexed+
                " / 不在词表内 "+(embeddingStatus.skipped??0)+
                " / 待处理 "+(embeddingStatus.pending??0)+
                " / 总片段 "+embeddingStatus.total+"。搜索保留精确、容错及有效语义证据。"
              : "未启用语义模型：当前只使用精确及容错搜索，不会自动下载任何模型。"}
            {embeddingStatus?.running?" · 正在构建索引，可随时取消。":""}
            {embeddingStatus?.error?" · "+embeddingStatus.error:""}
          </p>
          <ol className="kb-model-steps">
            <li>
              <strong>检查本机运行环境</strong>
              <p>使用 E5 或 BGE 需要 Python 3.11–3.13 和 ONNX CPU 依赖。</p>
              <button type="button" className="secondary-button" disabled={busy}
                onClick={()=>void checkNeuralRuntime()}>检查 Python / ONNX CPU 环境</button>
              {neuralRuntime&&<p className="privacy-note" role="status">
                神经运行环境：{neuralRuntime.ready?"依赖就绪":"尚不可用"} ·
                Python {neuralRuntime.pythonVersion??"未检测到"} ·
                {neuralRuntime.source==="managed"?"Study Anchor 独立虚拟环境":
                  neuralRuntime.source==="custom"?"用户指定 Python":"系统 Python"}。
                {neuralRuntime.reason==="missing-packages"
                  ?"缺少或无法导入："+neuralRuntime.missing.join("、")+"。":""}
                {neuralRuntime.reason==="missing-python"?"找不到 Python 可执行文件。":""}
                {neuralRuntime.reason==="invalid-config"?"STUDY_ANCHOR_PYTHON_PATH 必须是存在的绝对路径。":""}
                {neuralRuntime.reason==="unsupported-python"?"请使用 Python 3.11–3.13。":""}
                {neuralRuntime.reason==="cpu-provider-unavailable"?"ONNX Runtime 不支持 CPUExecutionProvider。":""}
                {neuralRuntime.reason==="runtime-unavailable"?"ONNX Runtime CPU 初始化失败。":""}
                {neuralRuntime.reason==="timeout"?"运行环境检查超时。":""}
                {neuralRuntime.reason==="invalid-response"?"运行环境检查返回格式异常，未启用模型。":""}
              </p>}
              {neuralRuntime&&!neuralRuntime.ready&&<p className="privacy-note">
                仍可立即使用关键词搜索。开发版可在项目目录手动运行
                <code> npm run setup:neural:runtime -- --online </code>（下载第三方 Python 依赖）；
                或用 <code>--wheelhouse</code> 与已审核的本地目录离线安装。桌面安装包不附带 Python 或模型；
                已有隔离环境的用户可通过 <code>STUDY_ANCHOR_PYTHON_PATH</code> 配置后重启应用并重新检查。
              </p>}
            </li>
            <li>
              <strong>选择并校验本机模型</strong>
              <p>请先核对来源和许可。所选目录需含 ONNX 权重、config.json，以及 tokenizer.json 或 vocab.txt。应用不会替你下载权重。</p>
              <div className="button-row">
                <label>模型类型
                  <select value={neuralKind} disabled={busy||embeddingStatus?.running}
                    onChange={e=>setNeuralKind(e.target.value==="bge"?"bge":"e5")}>
                    <option value="e5">multilingual-e5-small（中英混合，384维）</option>
                    <option value="bge">bge-small-zh-v1.5（中文优先，512维）</option>
                  </select>
                </label>
                <button type="button" className="secondary-button"
                  disabled={busy||embeddingStatus?.running||!neuralRuntime?.ready}
                  onClick={()=>void importNeuralModel()}>选择并验证本机 ONNX 文件夹</button>
              </div>
            </li>
            <li>
              <strong>构建索引，再搜索</strong>
              <p>已索引的片段可参与混合检索。关键词搜索不必等索引构建完成。</p>
              <div className="button-row">
                <button type="button" className="secondary-button"
                  disabled={busy||!embeddingStatus?.installed||embeddingStatus.running||!embeddingStatus.pending}
                  onClick={()=>void startOfflineIndex()}>构建／继续本地索引</button>
                {embeddingStatus?.running&&<button type="button" className="secondary-button"
                  disabled={busy} onClick={()=>void cancelOfflineIndex()}>取消索引</button>}
              </div>
            </li>
          </ol>
          <details className="kb-model-advanced">
            <summary>其他模型与评测工具</summary>
            <p className="privacy-note">
              也可导入本地 .vec 文件作为静态词向量，不依赖 Python。
              权重逐个 SHA-256 校验；检索和索引在此设备运行，原文、查询、标签不会上传。
            </p>
            <div className="button-row">
              <button type="button" className="secondary-button" disabled={busy||embeddingStatus?.running}
                onClick={()=>void importOfflineModel()}>导入本机 .vec 词向量</button>
              {embeddingStatus?.installed&&<>
                <button type="button" className="secondary-button" disabled={busy}
                  onClick={()=>void exportEvidenceCatalog()}>导出证据目录（供手动标注）</button>
                <button type="button" className="secondary-button"
                  disabled={busy||embeddingStatus.running||!embeddingStatus.indexed}
                  onClick={()=>void evaluateOfflineModel()}>用本地标注集评测检索</button>
                <button type="button" className="secondary-button" disabled={busy}
                  onClick={()=>void removeOfflineModel()}>卸载本机模型与向量</button>
              </>}
            </div>
          </details>
          {evaluation&&<div className="kb-evaluation" role="status">
            <strong>本机标注检索评测 · {evaluation.cases} 条查询</strong>
            <p>模型版本：{evaluation.modelRevision.slice(0,12)} ·
              索引 {evaluation.indexed} · 跳过 {evaluation.skipped} · 待处理 {evaluation.pending}</p>
            <table>
              <thead><tr><th>指标</th><th>精确＋容错</th><th>混合检索</th></tr></thead>
              <tbody>
                <tr><td>Precision@5</td><td>{pct(evaluation.baseline.precisionAt5)}</td>
                  <td>{pct(evaluation.hybrid.precisionAt5)}</td></tr>
                <tr><td>Recall@10</td><td>{pct(evaluation.baseline.recallAt10)}</td>
                  <td>{pct(evaluation.hybrid.recallAt10)}</td></tr>
                <tr><td>MRR@10</td><td>{evaluation.baseline.mrrAt10.toFixed(3)}</td>
                  <td>{evaluation.hybrid.mrrAt10.toFixed(3)}</td></tr>
                <tr><td>P50 查询延迟</td><td>{evaluation.latencyMs.lexicalP50} ms</td>
                  <td>{evaluation.latencyMs.hybridP50} ms</td></tr>
                <tr><td>P95 查询延迟</td><td>{evaluation.latencyMs.lexicalP95} ms</td>
                  <td>{evaluation.latencyMs.hybridP95} ms</td></tr>
              </tbody>
            </table>
            <p className="privacy-note">
              含语义候选的查询：{evaluation.semanticCases}/{evaluation.cases}。
              仅比较此标注集的证据命中，不能推断模型对所有中文/英文问题的准确率。
            </p>
          </div>}
        </div>
      </details>
      <KnowledgeSourceLifecycle documents={documents} onChanged={async()=>{
        setSelected(null);setPassage(null);setSourceOrdinal(null);
        setSearchRun(null);setEvaluation(null);await reload();
      }}/>
      <LocalEvaluationLab/>
      <div className="kb-layout">
        <section className="panel kb-library">
          <div className="eyebrow">LOCAL DOCUMENTS</div><h2>已导入资料</h2>
          {documents.length?
          <ul className="kb-document-list">{documents.map(doc=><li key={doc.id}>
            <button className={selected?.id===doc.id?"kb-doc-active":"kb-doc"}
              onClick={()=>void openDocument(doc.id)} disabled={busy}>{doc.title}</button>
            <small>{doc.sourceKind==="local-note"?"本机笔记":doc.sourceKind==="web-excerpt"?"网页摘录":doc.format==="pdf"?"PDF":doc.format==="pptx"?"PowerPoint PPTX":doc.format==="ocr-image"?"图片 OCR":doc.format==="ocr-pdf"?"PDF OCR":doc.format==="docx"?"Word DOCX":doc.format==="srt"||doc.format==="vtt"?doc.format.toUpperCase()+" 字幕":doc.format==="markdown"?"Markdown":doc.format==="html"?"HTML":doc.format==="latex"?"LaTeX":"TXT"}
              {doc.pageCount?` · ${doc.pageCount} 页`:""} · {Math.ceil(doc.byteLength/1024)} KiB · 第 {doc.revision} 版 · {doc.chunkCount} 段</small>
          </li>)}</ul>:
          <p className="empty-state">还没有资料。点击「选择并导入资料」开始建立私有本地知识库。</p>}
          <p className="privacy-note">再次导入同一路径会按内容哈希更新索引。导入不会编辑或删除原始文件。</p>
        </section>
        <section className="panel kb-reader"
          data-global-search-target={Boolean(searchHit&&selected?.id===searchHit.id)||undefined}
          tabIndex={searchHit&&selected?.id===searchHit.id?-1:undefined}
          ref={searchHit&&selected?.id===searchHit.id?focusSearchTarget:undefined}>
          <div className="eyebrow">SOURCE PREVIEW</div>
          {!selected?<p className="empty-state">选择一份资料或搜索结果查看原文证据。</p>:<>
            <div className="panel-heading"><h2>{selected.title}</h2>
              <button className="secondary-button" disabled={busy}
                onClick={()=>void deleteDocument()}>从知识库移除</button></div>
            <p className="privacy-note">{selected.sourceKind==="local-note"?"本机笔记，无外部源文件":
              selected.sourceKind==="web-excerpt"?"本机网页摘录，来源由你提供":"本机来源："+selected.sourcePath}
              {" · 文本快照版本 "+selected.revision}</p>
            {selected.sourceUrl&&<label className="kb-card-form">来源网页地址
              <input type="text" readOnly value={selected.sourceUrl} onFocus={event=>event.target.select()}/>
            </label>}
            {(selected.format==="markdown"||selected.format==="text")&&<button className="small-button"
              disabled={busy} type="button" onClick={exportSelectedText}>
              另存 {selected.format==="markdown"?"Markdown":"TXT"} 快照
            </button>}
            {selected.sourceKind==="local-note"&&(noteDraft?.id===selected.id&&
              noteDraft.expectedRevision===selected.revision?
              <form className="kb-card-form" aria-label="编辑本机笔记" onSubmit={event=>void saveLocalNote(event)}>
                <label>标题<input required maxLength={120} value={noteDraft.title} disabled={busy}
                  onChange={event=>setNoteDraft({...noteDraft,title:event.target.value})}/></label>
                <label>正文<textarea required rows={8} maxLength={QUICK_NOTE_MAX_BODY}
                  value={noteDraft.text} disabled={busy}
                  onChange={event=>setNoteDraft({...noteDraft,text:event.target.value})}/></label>
                <div className="button-row">
                  <button type="submit" className="primary-button"
                    disabled={busy||!noteDraft.title.trim()||!noteDraft.text.trim()}>保存笔记</button>
                  <button type="button" className="secondary-button" disabled={busy}
                    onClick={()=>setNoteDraft(null)}>取消</button>
                </div>
              </form>:
              <button type="button" className="small-button" disabled={busy}
                onClick={()=>setNoteDraft({id:selected.id,expectedRevision:selected.revision,
                  title:selected.title,text:selected.text})}>编辑本机笔记</button>)}
            {passage?.pageNumber&&selected.format!=="ocr-image"&&<p className="kb-page-citation">
              当前定位：{selected.format==="pptx"?"幻灯片":"PDF"} 第 {passage.pageNumber} 页 · 片段 #{passage.ordinal+1} · 第 {passage.revision} 版
            </p>}
            <div className="kb-reading-switch" role="group" aria-label="文档阅读模式">
              <button className={readingMode==="preview"?"chip selected":"chip"}
                type="button" onClick={()=>setReadingMode("preview")}>阅读预览</button>
              <button className={readingMode==="source"?"chip selected":"chip"}
                type="button" onClick={()=>setReadingMode("source")}>{selected.format==="docx"||selected.format==="pptx"||selected.format==="ocr-image"||selected.format==="ocr-pdf"?"提取正文":"原始源码"}</button>
            </div>
            {readingMode==="source"?
              <pre className="kb-source-preview">{selected.text}</pre>:
              <SafeKnowledgePreview format={selected.format} text={selected.text}/>}
            {passage&&<details className="kb-passage-evidence">
              <summary>已定位原文证据 · 片段 #{passage.ordinal+1}
                {passage.pageNumber?(selected.format==="ocr-image"?" · 来源图片":" · 来源第 "+passage.pageNumber+" 页"):""} · v{passage.revision}</summary>
              <pre>{currentSource}</pre>
            </details>}
            {(selected.format==="srt"||selected.format==="vtt")&&<>
              <p className="privacy-note">字幕按源文件时间码建立索引。导入不会自动打开或播放音视频。</p>
              <TranscriptCorrectionEditor key={selected.id+":"+selected.revision+":"+selected.contentHash}
                snapshot={selected} disabled={busy} perform={perform}
                onSaved={()=>setNotice("已另存字幕校正副本。原文件和索引未改动；可将副本另行导入。")}/>
              <TranscriptMediaPlayer key={"media:"+selected.id+":"+selected.revision+":"+selected.contentHash}
                snapshot={selected} passage={passage} disabled={busy}/>
            </>}
            {(selected.format==="ocr-image"||(selected.format==="ocr-pdf"&&passage?.pageNumber))&&<OcrOriginalPreview
              key={selected.id+":"+selected.revision+":"+selected.contentHash+":"+(passage?.pageNumber??0)}
              id={selected.id} pageNumber={selected.format==="ocr-pdf"?passage?.pageNumber??undefined:undefined}
              disabled={busy} perform={perform}/>}
            {selected.format==="pptx"&&<p className="privacy-note">仅显示本机提取的幻灯片文字，不包含演讲者备注、图片或排版。</p>}
            {selected.format==="docx"&&<p className="privacy-note">仅显示本机提取的 Word 正文，不包含批注、图片或原文排版。</p>}
            <p className="privacy-note">阅读预览仅解析受限的 Markdown、HTML、LaTeX 结构；
              忽略 HTML 属性和远程资源，未实现的 TeX 命令可能以文本显示。源码与复习卡引用均来自本机快照。</p>
            {passage&&<KnowledgeAIHelper
              key={selected.id+":"+selected.revision+":"+passage.ordinal} passage={passage}/>}
            {passage&&<KnowledgeAIFlashcard
              key={"card:"+selected.id+":"+selected.revision+":"+passage.ordinal}
              passage={passage} onCreated={reload}/>}
            <form className="kb-card-form" onSubmit={event=>void addCard(event)}>
              <h3>以这段原文创建复习卡</h3>
              <label>问题<input value={question} required maxLength={500}
                onChange={event=>setQuestion(event.target.value)}
                placeholder="例如：DNA polymerase 的作用是什么？" /></label>
              <ReviewChoiceEditor value={distractors} onChange={setDistractors} disabled={busy}/>
              <label>{distractors?"正确选项":"参考答案"}<textarea value={answer} required rows={3}
                maxLength={distractors?CHOICE_OPTION_MAX:2000}
                onChange={event=>setAnswer(event.target.value)}
                placeholder="自行填写有原文支持的答案" /></label>
              <button className="primary-button" disabled={busy} type="submit">保存复习卡</button>
            </form>
          </>}
        </section>
      </div>
    </>}

    {activeTab==="graph"&&<KnowledgeGraph onOpenSource={async(id,ordinal)=>{
      setActiveTab("library");await openDocument(id,ordinal);
    }}/>} 

    {activeTab==="mistakes"&&<ReviewMistakeBook onCreated={reload}/>}
    {activeTab==="review"&&<div className="kb-review-layout">
      <div className="kb-progress">
        <span>今日待复习 <strong>{progress.due}</strong></span>
        <span>累计复习卡 <strong>{progress.total}</strong></span>
        <span>今日已评价 <strong>{progress.reviewedToday}</strong></span>
      </div>
      {dueCards.length?dueCards.map(card=><section className="panel kb-review-card" key={card.id}>
        <div className="eyebrow">SOURCE-BASED REVIEW · {card.documentTitle}</div>
        {card.needsReview&&<p className="retention-warning">
          资料已有新版本：这张卡保留了旧版证据，请核对后再学习。
        </p>}
        <h2>{card.question}</h2>
        <ReviewCardPractice key={card.updatedAt+":"+card.needsReview} card={card} busy={busy}
          onRate={rating=>void grade(card,rating)} onSaveMistake={async wrongChoice=>{
            await window.desktop.knowledge.saveReviewMistake({cardId:card.id,expectedUpdatedAt:card.updatedAt,wrongChoice});
          }}/>
        <ReviewCardSchedule key={card.updatedAt} card={card} today={day()} busy={busy}
          onChange={reschedule}/>
        {reviewTask?.cardId===card.id&&!card.needsReview?<form className="task-time-form"
          aria-label="审核复习待办" onSubmit={event=>void confirmReviewTask(event)}>
          <p>这张卡在 {card.nextDue}（UTC）到期。只将下列名称和个人日期加入待办，不复制问题、答案或原文，也不会直接占用日历。</p>
          <label>待办名称<input required maxLength={120} disabled={busy} value={reviewTask.title}
            onChange={event=>setReviewTask({...reviewTask,title:event.target.value})}/></label>
          <label>个人待办日期<input type="date" required min={localDateKey(new Date())} disabled={busy}
            value={reviewTask.dueDate} onChange={event=>setReviewTask({...reviewTask,dueDate:event.target.value})}/></label>
          <div className="button-row">
            <button type="submit" className="primary-button" disabled={busy}>确认加入个人待办</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={()=>setReviewTask(null)}>取消</button>
          </div>
        </form>:<button type="button" className="secondary-button" disabled={busy||card.needsReview}
          onClick={()=>setReviewTask({cardId:card.id,expectedUpdatedAt:card.updatedAt,
            title:DEFAULT_REVIEW_TASK_TITLE,dueDate:localDateKey(new Date())})}>预览复习待办</button>}
        <ReviewCardMaintenance card={card} onChanged={reload}/>
        <button className="text-button" disabled={busy} onClick={()=>void removeCard(card)}>删除这张卡</button>
      </section>):
      <section className="panel"><p className="empty-state">今天没有待复习卡片，可以导入资料并创建新卡。</p></section>}
      {cards.length>dueCards.length&&<section className="panel">
        <div className="eyebrow">LATER REVIEWS</div><h2>之后的复习</h2>
        <ul className="kb-review-list">{cards.filter(card=>card.nextDue>day()).map(card=>
          <li key={card.id}>
            <span>{card.question}</span>
            <ReviewCardSchedule key={card.updatedAt} card={card} today={day()} busy={busy}
              onChange={reschedule}/>
            {card.needsReview&&<p className="retention-warning">来源已变化：需核对后才能复习评分。</p>}
            <ReviewCardMaintenance card={card} onChanged={reload}/>
          </li>)}</ul>
      </section>}
    </div>}
  </section>;
}
