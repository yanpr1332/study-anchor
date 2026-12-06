import {renderToStaticMarkup} from "react-dom/server";
import {expect,it} from "vitest";
import ReviewCardSchedule from "./ReviewCardSchedule";

const card={id:"card",updatedAt:"2026-12-31T00:00:00.000Z",nextDue:"2026-12-30"};
const today="2026-12-31",onChange=async()=>{};
it("offers adjustment and skipping for due and overdue cards, with an explicit UTC date",()=>{
  const html=renderToStaticMarkup(<ReviewCardSchedule card={card} today={today} busy={false} onChange={onChange}/>);
  expect(html).toContain("2026-12-30");
  expect(html).toContain("UTC");
  expect(html).toContain("调整日期");
  expect(html).toContain("跳过今天，明天复习");
});
it("still lets upcoming cards be adjusted without offering to skip a card not yet due",()=>{
  const html=renderToStaticMarkup(<ReviewCardSchedule card={{...card,nextDue:"2027-01-02"}}
    today={today} busy onChange={onChange}/>);
  expect(html).toMatch(/disabled="">调整日期/);
  expect(html).not.toContain("跳过今天");
});
