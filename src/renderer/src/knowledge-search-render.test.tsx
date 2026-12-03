import {describe,expect,it,vi} from "vitest";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import KnowledgeBase,{KnowledgeSearchResults} from "./KnowledgeBase";
import type {KnowledgeSearchReport} from "../../shared/knowledge-model";

function results(report:KnowledgeSearchReport){
  return renderToStaticMarkup(createElement(KnowledgeSearchResults,{
    query:"ATP",report,busy:false,onOpen:vi.fn(),
  }));
}

describe("local knowledge search entry and outcome",()=>{
  it("keeps first-run search separate from optional, collapsed runtime setup",()=>{
    const html=renderToStaticMarkup(createElement(KnowledgeBase));
    expect(html).toContain("搜索本机资料");
    expect(html).toContain("仅搜关键词（不运行语义模型）");
    expect(html).toContain('<details class="panel kb-optional-model"><summary>增强语义搜索（可选）');
    expect(html).toContain('<button type="button" class="secondary-button" disabled="">选择并验证本机 ONNX 文件夹');
  });
  it("renders zero results and the actual search fallback",()=>{
    const html=results({hits:[],mode:"lexical",fallback:"inference-failed"});
    expect(html).toContain("0 条结果");
    expect(html).toContain("已返回精确和容错结果");
    expect(html).toContain("没有找到匹配的原文片段");
  });
  it("preserves source citation and actual match type",()=>{
    const html=results({mode:"hybrid",hits:[{documentId:"file",documentTitle:"Biology",
      documentRevision:2,ordinal:5,excerpt:"ATP is an energy carrier",pageNumber:3,matchType:"semantic"}]});
    expect(html).toContain("本次使用了精确、容错和本机语义检索");
    expect(html).toContain("本地语义");
    expect(html).toContain("PDF 第 3 页");
    expect(html).toContain("原文片段 #6");
    expect(html).toContain("ATP is an energy carrier");
  });
});
