import {CHOICE_DISTRACTOR_COUNT,CHOICE_OPTION_MAX} from "../../shared/knowledge-model";

export function blankReviewChoices():string[]{
  return Array.from({length:CHOICE_DISTRACTOR_COUNT},()=>"");
}

interface Props{value:string[]|null;onChange:(value:string[]|null)=>void;disabled:boolean;}

export default function ReviewChoiceEditor({value,onChange,disabled}:Props){
  return <fieldset className="kb-choice-fields" disabled={disabled}>
    <legend>题型</legend>
    <label>
      <select value={value?"choice":"flashcard"}
        onChange={event=>onChange(event.target.value==="choice"?blankReviewChoices():null)}>
        <option value="flashcard">闪卡（可做简答练习）</option>
        <option value="choice">单选题（一个正确选项）</option>
      </select>
    </label>
    {value&&<>
      <p className="privacy-note">参考答案将作为唯一正确选项。请根据这段原文填写三个有区分度的错误选项，避免歧义。</p>
      {value.map((option,index)=><label key={index}>错误选项 {index+1}
        <input required maxLength={CHOICE_OPTION_MAX} value={option}
          onChange={event=>onChange(value.map((text,i)=>i===index?event.target.value:text))}/>
      </label>)}
    </>}
  </fieldset>;
}
