import {renderToStaticMarkup} from "react-dom/server";
import {expect,it} from "vitest";
import type {KnowledgeReviewCard} from "../../shared/knowledge-model";
import ReviewCardPractice,{asPracticeResponse,MAX_PRACTICE_RESPONSE,shuffledChoiceOptions} from "./ReviewCardPractice";

const card:KnowledgeReviewCard={
  id:"card",documentId:"doc",documentTitle:"Local source",sourceOrdinal:4,
  evidence:"evidence should stay hidden",sourceHash:"hash",sourcePage:8,
  question:"What is the answer?",answer:"reference should stay hidden",
  needsReview:false,intervalDays:0,reviewCount:0,nextDue:"2026-12-05",
  createdAt:"2026-12-05T00:00:00.000Z",updatedAt:"2026-12-05T00:00:00.000Z",
};
it("offers an optional practice flow, without rendering the answer, evidence or rating buttons initially",()=>{
  const html=renderToStaticMarkup(<ReviewCardPractice card={card} busy={false} onRate={()=>{}}/>);
  expect(html).toContain("先做简答练习");
  expect(html).toContain("显示参考答案与原文证据");
  expect(html).not.toContain(card.answer);
  expect(html).not.toContain(card.evidence);
  expect(html).not.toContain("重新学");
});
it("disables starting an exercise for stale evidence but allows seeing the saved snapshot",()=>{
  const html=renderToStaticMarkup(<ReviewCardPractice card={{...card,needsReview:true}}
    busy={false} onRate={()=>{}}/>);
  expect(html).toMatch(/disabled="">先做简答练习/);
  expect(html).not.toMatch(/disabled="">显示参考答案与原文证据/);
});
it("requires a nonblank, bounded answer and preserves interior text for comparison",()=>{
  expect(asPracticeResponse("　\n\t ")).toBeNull();
  expect(asPracticeResponse("  第一行\n第二行  ")).toBe("第一行\n第二行");
  expect(asPracticeResponse("字".repeat(MAX_PRACTICE_RESPONSE))).toHaveLength(MAX_PRACTICE_RESPONSE);
  expect(asPracticeResponse("字".repeat(MAX_PRACTICE_RESPONSE+1))).toBeNull();
});

it("opens a true choice question without disclosing the answer before the exercise",()=>{
  const html=renderToStaticMarkup(<ReviewCardPractice card={{...card,distractors:["AAA","BBB","CCC"]}}
    busy={false} onRate={()=>{}}/>);
  expect(html).toContain("开始单选练习");
  expect(html).not.toContain("显示参考答案");
  expect(html).not.toContain(card.answer);
  expect(html).not.toContain("AAA");
  expect(shuffledChoiceOptions("correct",["a","b","c"],()=>0)).toEqual(["a","b","c","correct"]);
  expect(shuffledChoiceOptions("correct",["a","b","c"],()=>.99)).toEqual(["correct","a","b","c"]);
});
