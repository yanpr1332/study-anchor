import { renderToStaticMarkup } from "react-dom/server";
import { expect,it,vi } from "vitest";
import { MySharedTaskRows } from "./WorkbenchTeamTasks";

it("shows an actual task reference and review status, without a local edit or completion control",()=>{
  const open=vi.fn();
  const html=renderToStaticMarkup(<MySharedTaskRows open={open} preview={{
    accountId:"current",hasMore:true,items:[{id:"task",workspaceId:"group",workspaceName:"讨论小组",
      title:"检查成果",dueDate:"2026-12-31",completed:false,reviewState:"submitted"}],
  }}/>);
  expect(html).toContain("检查成果");
  expect(html).toContain("讨论小组");
  expect(html).toContain("待验收");
  expect(html).toContain("在小组中打开：检查成果");
  expect(html).toContain("仅预览前 20 项");
  expect(html).not.toContain("标记完成");
  expect(open).not.toHaveBeenCalled();
});
