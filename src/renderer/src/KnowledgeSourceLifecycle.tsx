import {useEffect,useState} from "react";
import type {KnowledgeDocument,KnowledgeBatchImportResult,KnowledgeFolderPreview,
  KnowledgeSourceAuditEntry,KnowledgeSourceRefreshResult} from "../../shared/knowledge-model";
import {canRelinkKnowledgeSource,prepareKnowledgeRefresh} from "./knowledge-source-lifecycle-ui";

interface Props {documents:KnowledgeDocument[];onChanged:()=>Promise<void>;}
function detail(error:unknown):string{
  return error instanceof Error?error.message:"本机资料操作未完成";
}
const auditLabel:Record<KnowledgeSourceAuditEntry["status"],string>={
  changed:"原文已更改，尚未写入本机索引",
  unchanged:"未变化",
  missing:"原文件已移动或不存在（已导入快照保留）",
  unreadable:"当前无法安全读取（已导入快照保留）",
  stale:"检查时资料已更新，请重新检查",
  "local-note":"本机笔记，无外部源文件",
  "web-excerpt":"本机网页摘录，不访问原网页",
};

export default function KnowledgeSourceLifecycle({documents,onChanged}:Props){
  const [open,setOpen]=useState(false);
  const [selectedIds,setSelectedIds]=useState<string[]>([]);
  const [audit,setAudit]=useState<KnowledgeSourceAuditEntry[]|null>(null);
  const [refreshIds,setRefreshIds]=useState<string[]>([]);
  const [folder,setFolder]=useState<KnowledgeFolderPreview|null>(null);
  const [noteIndices,setNoteIndices]=useState<number[]>([]);
  const [batch,setBatch]=useState<KnowledgeBatchImportResult|null>(null);
  const [refreshed,setRefreshed]=useState<KnowledgeSourceRefreshResult|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    const present=new Set(documents.map(d=>d.id));
    setSelectedIds(previous=>previous.filter(id=>present.has(id)));
    // Never reuse a previous disk fingerprint after a collection reload.
    setAudit(null);setRefreshIds([]);
  },[documents]);

  function select(id:string,checked:boolean):void{
    setAudit(null);setRefreshIds([]);
    if(!checked){setSelectedIds(ids=>ids.filter(x=>x!==id));return;}
    if(selectedIds.length>=20){setError("一次最多检查 20 份已导入资料");return;}
    setSelectedIds(ids=>ids.includes(id)?ids:[...ids,id]);
    setError("");
  }

  async function importBatch():Promise<void>{
    setBusy(true);setError("");setNotice("");setBatch(null);setRefreshed(null);
    try{
      const result=await window.desktop.knowledge.importBatch();
      if(!result)return; // Native picker canceled; leave existing snapshots.
      setBatch(result);
      const changed=result.items.filter(i=>i.status==="added"||i.status==="updated");
      if(changed.length){await onChanged();}
      setNotice("本次选择 "+result.selected+" 份 · 新增 "+result.items.filter(i=>i.status==="added").length+
        " · 更新 "+result.items.filter(i=>i.status==="updated").length+
        " · 未变化 "+result.items.filter(i=>i.status==="unchanged").length+
        " · 失败 "+result.items.filter(i=>i.status==="failed").length+
        "。每份单独处理，失败项不删除原有索引。");
    }catch(reason){setError(detail(reason));}
    finally{setBusy(false);}
  }

  async function chooseFolder():Promise<void>{
    setBusy(true);setError("");setNotice("");setBatch(null);setFolder(null);setNoteIndices([]);
    try{setFolder(await window.desktop.knowledge.previewFolder());}
    catch(reason){setError(detail(reason));}
    finally{setBusy(false);}
  }

  async function confirmFolder():Promise<void>{
    if(!folder||busy||!noteIndices.length)return;
    setBusy(true);setError("");setNotice("");
    try{
      const result=await window.desktop.knowledge.confirmFolder({id:folder.id,indices:noteIndices});
      setFolder(null);setNoteIndices([]);setBatch(result);
      if(result.items.some(item=>item.status==="added"||item.status==="updated"))await onChanged();
    }catch(reason){setError(detail(reason));}
    finally{setBusy(false);}
  }

  async function cancelFolder():Promise<void>{
    setFolder(null);setNoteIndices([]);
    try{await window.desktop.knowledge.cancelFolder();}
    catch(reason){setError(detail(reason));}
  }

  async function checkSources():Promise<void>{
    if(!selectedIds.length){setError("先选择要检查的已导入资料");return;}
    setBusy(true);setError("");setNotice("");setAudit(null);setRefreshed(null);
    try{
      const rows=await window.desktop.knowledge.auditSources(selectedIds);
      setAudit(rows);
      setRefreshIds(rows.filter(x=>x.status==="changed"&&!x.refreshUnsupported).map(x=>x.documentId));
      setNotice("只读检查完成。没有自动替换任何原文快照或更新复习卡。");
    }catch(reason){setError(detail(reason));}
    finally{setBusy(false);}
  }

  async function relink(item:KnowledgeSourceAuditEntry):Promise<void>{
    if(busy||!canRelinkKnowledgeSource(item))return;
    setBusy(true);setError("");setNotice("");
    try{
      const result=await window.desktop.knowledge.relinkSource({
        documentId:item.documentId,expectedRevision:item.revision,
      });
      if(result==="cancelled")return;
      setAudit(null);setRefreshIds([]);
      await onChanged();
      setNotice(result==="relinked"
        ?"已更新原文件位置。索引、复习卡和图谱关系保持不变。"
        :"你选择的就是原来的文件，位置未更改。");
    }catch(reason){setError(detail(reason));}
    finally{setBusy(false);}
  }

  async function confirmRefresh():Promise<void>{
    if(!audit)return;
    const selections=prepareKnowledgeRefresh(audit,refreshIds);
    if(!selections.length){setError("请勾选至少一份已变化的源文件");return;}
    if(!window.confirm("将重新读取并更新所选 "+selections.length+
      " 份原始文件在本机知识库中的快照和索引；对应旧复习卡及知识图谱证据会标记为待核对。"+
      "若文件在检查后又变化、本地版本不符或无法读取，则保留旧快照并报告失败。"+
      "不会修改原始文件或上传内容。确认刷新？"))return;
    setBusy(true);setError("");setNotice("");
    try{
      const result=await window.desktop.knowledge.refreshSources(true,selections);
      setRefreshed(result);
      // A disk snapshot is strictly single-use, even after partial failure.
      setAudit(null);setRefreshIds([]);
      if(result.items.some(x=>x.status==="updated"))await onChanged();
      setNotice("刷新结束：更新 "+result.items.filter(x=>x.status==="updated").length+
        " · 未变化 "+result.items.filter(x=>x.status==="unchanged").length+
        " · 失败 "+result.items.filter(x=>x.status==="failed").length+
        "。如需继续处理失败项，请重新检查文件。");
    }catch(reason){setError(detail(reason));}
    finally{setBusy(false);}
  }

  return <section className="panel kb-source-lifecycle">
    <div className="eyebrow">LOCAL SOURCE LIFECYCLE</div>
    <h3>批量导入与原文更新检查</h3>
    <p className="privacy-note">一次最多从系统文件选择器导入 20 份 PDF、PowerPoint PPTX、Word DOCX、Markdown、HTML、
      LaTeX、SRT、VTT 或 TXT；逐份验证格式与体积，失败项不会影响其他文件。仅处理你主动选择的文件，
      不会后台监控或上传资料。</p>
    <div className="button-row">
      <button className="secondary-button" type="button" disabled={busy}
        onClick={()=>void importBatch()}>批量选择文件并导入（最多 20 份）</button>
      <button className="secondary-button" type="button" disabled={busy}
        onClick={()=>void chooseFolder()}>从 Markdown / Obsidian 文件夹选取笔记</button>
      <button className="secondary-button" type="button" disabled={busy}
        onClick={()=>setOpen(!open)}>{open?"收起来源更新工具":"检查已导入原文件是否变化"}</button>
    </div>
    {error&&<p className="error-banner" role="alert">{error}</p>}
    {notice&&<p className="connector-notice" role="status">{notice}</p>}
    {folder&&<section aria-label="文件夹笔记预览">
      <h4>笔记预览 · 已选 {noteIndices.length}/{folder.maxSelected}</h4>
      <p className="privacy-note">预览只读取文件名和大小。不读取隐藏文件夹或链接，不导入附件；
        确认后只读取你勾选的笔记，不改变原文件。</p>
      {folder.truncated&&<p className="privacy-note">已达到扫描上限。若找不到笔记，请选择更小的子文件夹。</p>}
      {folder.unreadable>0&&<p className="privacy-note">有 {folder.unreadable} 项无法读取。</p>}
      {folder.entries.length===0?<p>此范围内未找到可导入的 Markdown 文件。</p>:
        <ul className="kb-review-list">{folder.entries.map(entry=><li key={entry.index}>
          <label><input type="checkbox" checked={noteIndices.includes(entry.index)}
            disabled={busy||(!noteIndices.includes(entry.index)&&noteIndices.length>=folder.maxSelected)}
            onChange={event=>setNoteIndices(prev=>event.target.checked?[...prev,entry.index]:
              prev.filter(index=>index!==entry.index))}/>
            {" "+entry.label} · {Math.ceil(entry.byteLength/1024)} KiB</label>
        </li>)}</ul>}
      <div className="button-row">
        <button className="primary-button" type="button" disabled={busy||!noteIndices.length}
          onClick={()=>void confirmFolder()}>导入所选 {noteIndices.length} 份笔记</button>
        <button className="secondary-button" type="button" disabled={busy}
          onClick={()=>void cancelFolder()}>取消文件夹导入</button>
      </div>
    </section>}
    {batch&&<details open>
      <summary>本次文件导入报告 · {batch.selected} 份</summary>
      <ul className="kb-review-list">{batch.items.map((item,index)=><li key={index}>
        <strong>{item.title}</strong> ·
        {item.status==="added"?"新增":
          item.status==="updated"?"重新导入并更新":
          item.status==="unchanged"?"原文未变化":
          item.status==="duplicate"?"重复选择，已跳过":"导入失败"}
        {item.reason?" · "+item.reason:""}
      </li>)}</ul>
    </details>}
    {open&&<div>
      <p className="privacy-note">下方只列出**之前已通过原生文件选择器导入的来源**。
        勾选后点击“检查”，Main 才读取这些来源文件。检查过程不会修改数据库；
        之后仍需你选择要刷新的变化项并再次确认。最多一次检查 20 份资料。</p>
      <div className="button-row">
        <button type="button" className="secondary-button" disabled={busy||!documents.length}
          onClick={()=>{setSelectedIds(documents.slice(0,20).map(d=>d.id));
            setAudit(null);setError("");}}>选择前 20 份</button>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={()=>{setSelectedIds([]);setAudit(null);setRefreshIds([]);}}>
          清空选择</button>
        <span>已选 {selectedIds.length}/20</span>
      </div>
      <ul className="kb-review-list">{documents.map(doc=><li key={doc.id}>
        <label><input type="checkbox" checked={selectedIds.includes(doc.id)}
          disabled={busy||(!selectedIds.includes(doc.id)&&selectedIds.length>=20)}
          onChange={event=>select(doc.id,event.target.checked)}/>
          {" "+doc.title} · v{doc.revision} · {doc.format.toUpperCase()}</label>
      </li>)}</ul>
      <button type="button" className="secondary-button" disabled={busy||!selectedIds.length}
        onClick={()=>void checkSources()}>只读检查所选 {selectedIds.length} 份来源</button>
      {audit&&<div>
        <h4>检查结果（刷新前）</h4>
        {audit.some(canRelinkKnowledgeSource)&&<p className="privacy-note">
          即使原路径仍可访问，也可以选择恢复副本中的同一份文件；只有格式和内容与当前快照匹配才更新位置。
        </p>}
        <ul className="kb-review-list">{audit.map(item=><li key={item.documentId}>
          <span>{item.title} · v{item.revision} · {auditLabel[item.status]}</span>
          {item.status==="missing"&&item.relinkUnsupported&&<small> · 请从新位置另行导入。</small>}
          {canRelinkKnowledgeSource(item)&&<button type="button" className="secondary-button" disabled={busy}
            onClick={()=>void relink(item)}>{item.status==="missing"?"重新定位原文件":"更换原文件位置"}</button>}
          {item.status==="changed"&&item.refreshUnsupported&&<small> · 请通过本机识字入口重新识别。</small>}
          {item.status==="changed"&&!item.refreshUnsupported&&<label>
            <input type="checkbox" disabled={busy}
              checked={refreshIds.includes(item.documentId)}
              onChange={e=>setRefreshIds(prev=>e.target.checked?
                [...prev,item.documentId]:prev.filter(x=>x!==item.documentId))}/>
            选择刷新这份来源</label>}
        </li>)}</ul>
        {refreshIds.length>0&&<button type="button" className="primary-button"
          disabled={busy} onClick={()=>void confirmRefresh()}>
          确认刷新已勾选的 {refreshIds.length} 份变动资料</button>}
      </div>}
      {refreshed&&<details open>
        <summary>最近一次刷新报告</summary>
        <ul className="kb-review-list">{refreshed.items.map(item=><li key={item.documentId}>
          {item.title} · {item.status==="updated"?"成功更新":
          item.status==="unchanged"?"原文未变化":"更新失败"}
          {item.reason?" · "+item.reason:""}
        </li>)}</ul>
      </details>}
    </div>}
  </section>;
}
