import { describe, expect, it } from "vitest";
import { parseMailBodyStructure } from "./mail-body-structure";

const plain = '("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 55 7 NIL NIL NIL NIL)';
const pdf = '("APPLICATION" "PDF" NIL NIL NIL "BASE64" 1200 NIL ("ATTACHMENT" ("FILENAME" "slides (final).pdf")) NIL NIL)';
const inline = '("IMAGE" "PNG" ("NAME" "banner.png") NIL NIL "BASE64" 100 NIL ("INLINE" NIL) NIL NIL)';
describe("bounded IMAP attachment metadata", () => {
  it("reads disposition metadata in nested multipart without listing plain text or inline images", () => {
    expect(parseMailBodyStructure("(("+plain+inline+' "RELATED")'+pdf+' "MIXED")')).toEqual([
      {name:"slides (final).pdf",mediaType:"application/pdf",encodedBytes:1200},
    ]);
    expect(parseMailBodyStructure(plain)).toEqual([]);
  });

  it("retains the encoded size and sanitizes names; leaves unknown names null", () => {
    expect(parseMailBodyStructure('("APPLICATION" "ZIP" NIL NIL NIL "BASE64" 10 NIL ("ATTACHMENT" NIL))'))
      .toEqual([{name:null,mediaType:"application/zip",encodedBytes:10}]);
    const unmarked = '("APPLICATION" "PDF" ("NAME" "report\u202E.pdf") NIL NIL "BASE64" 7)';
    expect(parseMailBodyStructure(unmarked)[0].name).toBe("report .pdf");
    expect(parseMailBodyStructure(pdf.replace("slides (final)",'a\\"b'))[0].name).toBe('a"b.pdf');
  });

  it("rejects incomplete structures, literal forms, excessive depth and trailing data", () => {
    for (const input of [pdf.slice(0,-1), pdf+" extra", pdf.replace('"slides (final).pdf"','{1024}'),
      "(".repeat(30)+plain+")".repeat(30), " ".repeat(33_000)+pdf]) {
      expect(()=>parseMailBodyStructure(input)).toThrow();
    }
  });
});
