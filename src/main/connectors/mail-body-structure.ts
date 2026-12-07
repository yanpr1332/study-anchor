import type { MailIncomingAttachment } from "../../shared/mail-model";

type Value = string | number | null | Value[];
export const MAX_STRUCTURE_LENGTH = 32_768;
const fail = (): never => { throw Error("无法安全识别这封邮件的附件清单。"); };

function decodeStructure(raw: string): Value[] {
  if (!raw || raw.length > MAX_STRUCTURE_LENGTH || /[\r\n\x00]/.test(raw)) return fail();
  let i = 0, tokens = 0;
  function spaces() { while (raw[i] === " ") i++; }
  function value(depth: number): Value {
    if (++tokens > 2048 || depth > 16) return fail();
    spaces();
    if (raw[i] === "(") {
      i++;
      const out: Value[] = [];
      while (true) {
        spaces();
        if (raw[i] === ")") { i++; return out; }
        if (i >= raw.length) return fail();
        out.push(value(depth + 1));
        if (raw[i] !== " " && raw[i] !== ")" && !(Array.isArray(out.at(-1)) && raw[i] === "(")) return fail();
      }
    }
    if (raw[i] === '"') {
      let result = "";
      for (i++; i < raw.length; i++) {
        if (raw[i] === '"') { i++; return result; }
        if (raw[i] === "\\") {
          i++;
          if (raw[i] !== "\\" && raw[i] !== '"') return fail();
        }
        result += raw[i];
      }
      return fail();
    }
    const start = i;
    while (i < raw.length && raw[i] !== " " && raw[i] !== ")") i++;
    const token = raw.slice(start, i);
    if (token.toUpperCase() === "NIL") return null;
    if (/^[0-9]{1,12}$/.test(token)) return Number(token);
    return fail();
  }
  const result = value(0);
  spaces();
  if (!Array.isArray(result) || i !== raw.length) return fail();
  return result;
}

function parameter(params: Value | undefined, wanted: string): string | null {
  if (!Array.isArray(params) || params.length % 2) return null;
  const matches: string[] = [];
  for (let i = 0; i < params.length; i += 2) {
    const key = params[i], value = params[i + 1];
    if (typeof key === "string" && key.toUpperCase() === wanted && typeof value === "string") matches.push(value);
  }
  return matches.length === 1 ? matches[0] : null;
}

export function parseMailBodyStructure(raw: string): MailIncomingAttachment[] {
  const result: MailIncomingAttachment[] = [];
  let parts = 0;
  function walk(node: Value[]): void {
    if (++parts > 100) return fail();
    if (Array.isArray(node[0])) {
      let i = 0;
      for (; Array.isArray(node[i]); i++) walk(node[i] as Value[]);
      if (typeof node[i] !== "string") return fail();
      return;
    }
    const [type, subtype, params, , , , octets] = node;
    if (typeof type !== "string" || typeof subtype !== "string" || typeof octets !== "number") return fail();
    if (![type, subtype].every(s => /^[a-z0-9!#$&^_.+-]{1,63}$/i.test(s))) return fail();
    const mediaType = (type + "/" + subtype).toLowerCase();
    const extension = mediaType.startsWith("text/") ? 8 :
      mediaType === "message/rfc822" || mediaType === "message/global" ? 10 : 7;
    if (node.length < extension) return fail();
    const disposition = node[extension + 1];
    if (disposition != null && (!Array.isArray(disposition) ||
          disposition.length !== 2 || typeof disposition[0] !== "string")) return fail();
    const dispositionType = Array.isArray(disposition) && typeof disposition[0] === "string" ?
      disposition[0].toUpperCase() : null;
    const filename = parameter(Array.isArray(disposition) ? disposition[1] : null,"FILENAME")
      ?? parameter(params,"NAME");
    if (dispositionType !== "ATTACHMENT" && (dispositionType !== null || !filename)) return;
    const name = filename?.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,180) || null;
    if (result.length >= 32) return fail();
    result.push({ name, mediaType, encodedBytes: octets });
    // message/rfc822 and message/global are single attachments, not traversed as independent messages.
  }
  walk(decodeStructure(raw));
  return result;
}
