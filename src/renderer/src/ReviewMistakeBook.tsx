import {useEffect,useState} from "react";
import {MAX_REVIEW_MISTAKES,type ReviewMistake} from "../../shared/review-mistake-model";
import KnowledgeAIFlashcard from "./KnowledgeAIFlashcard";

function reason(value:unknown):string{
  return value instanceof Error?value.message:"错题本操作未完成。";
}
export default function ReviewMistakeBook({onCreated}:{onCreated:()=>Promise<void>}){
  const [items,setItems]=useState<ReviewMistake[]|null>(null);
  const [active,setActive]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    let live=true;
    void window.desktop.knowledge.reviewMistakes().then(rows=>{if(live)setItems(rows);})
      .catch(value=>{if(live)setError(reason(value));});
    return ()=>{live=false;};
  },[]);
  async function remove(item:ReviewMistake):Promise<void>{
    if(busy||!window.confirm("从本机错题本删除这一条记录？原题、已有复习进度和已保存的新练习不会删除。"))return;
    setBusy(true);setError("");
    try{
      await window.desktop.knowledge.removeReviewMistake(item.id);
      setActive(current=>current===item.id?null:current);
      setItems(await window.desktop.knowledge.reviewMistakes());
    }catch(value){setError(reason(value));}
    finally{setBusy(false);}
  }
  return <section className="panel" aria-label="本机错题本">
    <div className="eyebrow">LOCAL MISTAKE BOOK</div><h2>本机错题本</h2>
    <p className="privacy-note">只显示你明确保存的单选误选，最多 {MAX_REVIEW_MISTAKES} 条。删除原卡或其资料也会删除关联记录。
      不会自动发给 AI；可在一条错题上单独预览新练习请求。</p>
    {error&&<p role="alert" className="error-banner">{error}</p>}
    {!items&&!error&&<p role="status">正在读取本机错题…</p>}
    {items?.length===0&&<p className="empty-state">还没有错题。单选题答错后，可点击「保存这条错题」。</p>}
    {items&&items.length>0&&<ul className="kb-review-list">{items.map(item=><li key={item.id}>
      <div className="kb-answer">
        <strong>{item.question}</strong>
        <p>误选：{item.wrongChoice} · 正确选项：{item.correctAnswer}</p>
        <small>{item.documentTitle} · 片段 #{item.sourceOrdinal+1}
          {item.sourcePage?" · 来源第 "+item.sourcePage+" 页":""} · {item.createdAt.slice(0,10)} (UTC)</small>
        <blockquote>{item.evidence}</blockquote>
        {!item.canGenerate&&<p className="retention-warning">原题或证据已改动。这条旧记录仍可查看，但不能作为新练习来源。</p>}
      </div>
      <div className="button-row">
        <button type="button" className="secondary-button" disabled={busy||!item.canGenerate}
          onClick={()=>setActive(active===item.id?null:item.id)}>{active===item.id?"收起新练习":"从此错题起草新练习"}</button>
        <button type="button" className="text-button" disabled={busy} onClick={()=>void remove(item)}>删除错题记录</button>
      </div>
      {active===item.id&&item.canGenerate&&<KnowledgeAIFlashcard mistake={item} onCreated={onCreated}/>}
    </li>)}</ul>}
  </section>;
}
