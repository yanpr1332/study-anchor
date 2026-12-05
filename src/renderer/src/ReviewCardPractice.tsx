import {useEffect,useId,useRef,useState} from "react";
import type {KnowledgeReviewCard,ReviewRating} from "../../shared/knowledge-model";

export const MAX_PRACTICE_RESPONSE=2000;
export function asPracticeResponse(input:string):string|null{
  return input.length<=MAX_PRACTICE_RESPONSE?input.trim()||null:null;
}

type ReviewStage={kind:"closed"}|{kind:"writing"}|
  {kind:"choosing";options:string[];selected:number|null}|
  {kind:"feedback";response:string|null;correct?:boolean};

export function shuffledChoiceOptions(answer:string,distractors:readonly string[],random=Math.random):string[]{
  const options=[answer,...distractors];
  for(let i=options.length-1;i>0;i--){
    const j=Math.floor(random()*(i+1));
    [options[i],options[j]]=[options[j],options[i]];
  }
  return options;
}

interface Props{
  card:KnowledgeReviewCard;
  busy:boolean;
  onRate:(rating:ReviewRating)=>void;
  onSaveMistake?:(response:string)=>Promise<void>;
}

/** Free text stays in this component. Only the explicit mastery rating crosses IPC. */
export default function ReviewCardPractice({card,busy,onRate,onSaveMistake}:Props){
  const [stage,setStage]=useState<ReviewStage>({kind:"closed"});
  const [draft,setDraft]=useState("");
  const [savingMistake,setSavingMistake]=useState(false);
  const [savedMistake,setSavedMistake]=useState<string|null>(null);
  const [mistakeError,setMistakeError]=useState("");
  const instructions=useId();
  const open=useRef<HTMLButtonElement>(null);
  const field=useRef<HTMLTextAreaElement>(null);
  const firstOption=useRef<HTMLInputElement>(null);
  const feedback=useRef<HTMLHeadingElement>(null);
  const restoreFocus=useRef(false);
  useEffect(()=>{
    if(stage.kind==="writing")field.current?.focus();
    if(stage.kind==="choosing")firstOption.current?.focus();
    if(stage.kind==="feedback")feedback.current?.focus();
    if(stage.kind==="closed"&&restoreFocus.current){
      open.current?.focus();
      restoreFocus.current=false;
    }
  },[stage.kind]);

  function close():void{
    setDraft("");setMistakeError("");
    restoreFocus.current=true;
    setStage({kind:"closed"});
  }

  if(stage.kind==="closed")return <div className="button-row kb-rating">
    {card.distractors?<button type="button" className="primary-button" ref={open} disabled={busy||card.needsReview}
      onClick={()=>setStage({kind:"choosing",options:shuffledChoiceOptions(card.answer,card.distractors!),
        selected:null})}>开始单选练习</button>:
      <button type="button" className="primary-button" ref={open} disabled={busy||card.needsReview}
        onClick={()=>setStage({kind:"writing"})}>先做简答练习</button>}
    {(!card.distractors||card.needsReview)&&<button type="button" className="secondary-button" disabled={busy}
      onClick={()=>setStage({kind:"feedback",response:null})}>显示参考答案与原文证据</button>}
  </div>;

  if(stage.kind==="choosing")return <form className="kb-card-form" aria-label="单选练习"
    onSubmit={event=>{
      event.preventDefault();
      if(busy||card.needsReview||stage.selected===null)return;
      const response=stage.options[stage.selected];
      if(response===undefined)return;
      setStage({kind:"feedback",response,correct:response===card.answer});
    }}>
    <fieldset className="kb-choice-fields" disabled={busy||card.needsReview}>
      <legend>选出唯一正确的一项</legend>
      {stage.options.map((option,index)=><label key={option} className="kb-choice-option">
        <input type="radio" name={instructions} ref={index===0?firstOption:undefined}
          required checked={stage.selected===index}
          onChange={()=>setStage({...stage,selected:index})}/><span>{option}</span>
      </label>)}
    </fieldset>
    <div className="button-row kb-rating">
      <button type="submit" className="primary-button"
        disabled={busy||card.needsReview||stage.selected===null}>提交选项</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={close}>取消作答</button>
    </div>
  </form>;

  if(stage.kind==="writing")return <form className="kb-card-form" aria-label="简答练习"
    onSubmit={event=>{
      event.preventDefault();
      const response=asPracticeResponse(draft);
      if(busy||card.needsReview||!response)return;
      setStage({kind:"feedback",response});setDraft("");
    }}>
    <label>你的作答
      <textarea ref={field} required maxLength={MAX_PRACTICE_RESPONSE} rows={4}
        autoComplete="off" aria-describedby={instructions} value={draft} disabled={busy}
        onChange={event=>setDraft(event.target.value)}/>
    </label>
    <p id={instructions} className="privacy-note">先用自己的话作答。作答文字只在当前页面临时显示，不保存也不发送给 AI。</p>
    <div className="button-row kb-rating">
      <button type="submit" className="primary-button"
        disabled={busy||card.needsReview||asPracticeResponse(draft)===null}>提交并对照答案</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={close}>取消作答</button>
    </div>
  </form>;

  const lock=busy||savingMistake;
  async function saveMistake(response:string):Promise<void>{
    if(lock||card.needsReview||!onSaveMistake)return;
    setSavingMistake(true);setMistakeError("");
    try{await onSaveMistake(response);setSavedMistake(response);}
    catch(error){setMistakeError(error instanceof Error?error.message:"这条错题未保存。");}
    finally{setSavingMistake(false);}
  }
  return <section className="kb-answer" aria-label="作答反馈">
    <h3 ref={feedback} tabIndex={-1}>{stage.correct!==undefined?(stage.correct?"答对了":"答错了"):
      stage.response===null?"复习参考":"对照作答与证据"}</h3>
    {stage.response!==null&&<div><strong>{stage.correct===undefined?"你的作答":"你选的答案"}</strong>
      <p>{stage.response}</p></div>}
    <div><strong>{card.distractors?"正确选项":"参考答案"}</strong><p>{card.answer}</p></div>
    <div><strong>原文证据 · 片段 #{card.sourceOrdinal+1}
      {card.sourcePage?` · 来源第 ${card.sourcePage} 页`:""}
    </strong><blockquote>{card.evidence}</blockquote></div>
    <p className="privacy-note">{stage.correct!==undefined?
      (stage.correct?"建议「掌握」。":"建议「重新学」。")+"请确认或改选；提交选项本身不会记录掌握度。":
      stage.response===null?"请根据自己的掌握程度评分。":
        "请对照参考答案和原文，判断是否抓住了要点；用词不同不一定错。这里不做自动判分。"}
      {" "}系统按自评安排下次复习，每天每张卡只记录一次（UTC）。</p>
    {stage.correct===false&&stage.response!==null&&onSaveMistake&&<div>
      {savedMistake===stage.response?<p role="status">已保存到本机错题本。</p>:
        <button type="button" className="secondary-button" disabled={lock||card.needsReview}
          onClick={()=>void saveMistake(stage.response!)}>保存这条错题</button>}
      <p className="privacy-note">只在点击保存后记录这次误选。不上传，也不更改复习日期。</p>
      {mistakeError&&<p role="alert">{mistakeError}</p>}
    </div>}
    <div className="button-row kb-rating">
      <button type="button" disabled={lock||card.needsReview} className={stage.correct===false?"primary-button":"secondary-button"} onClick={()=>onRate("again")}>重新学</button>
      <button type="button" disabled={lock||card.needsReview} className="secondary-button" onClick={()=>onRate("hard")}>困难</button>
      <button type="button" disabled={lock||card.needsReview} className={stage.correct===false?"secondary-button":"primary-button"} onClick={()=>onRate("good")}>掌握</button>
      <button type="button" disabled={lock||card.needsReview} className="secondary-button" onClick={()=>onRate("easy")}>容易</button>
      <button type="button" disabled={lock} className="text-button" onClick={close}>结束对照</button>
    </div>
  </section>;
}
