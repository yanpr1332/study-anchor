import type { MailWire } from "./mail-wire";

export interface ImapSelectableFolder { wireName: string; label: string; }
const MAX_NAME_BYTES = 512;

export function validMailFolderName(name: string): boolean {
  return name.length > 0 && Buffer.byteLength(name, "utf8") <= MAX_NAME_BYTES &&
    !/[\p{Cc}\uFFFD]/u.test(name);
}

function displayName(name: string): string {
  // RFC 3501 modified UTF-7; keep the original wire spelling for EXAMINE.
  // A valid UTF-8 LIST name has already been decoded by the TLS wire.
  if (!/^[\x20-\x7e]+$/.test(name)) return name.replace(/\p{Cf}/gu, "");
  return name.replace(/&([A-Za-z0-9+,]*)-/g, (word, data: string) => {
    if (!data) return "&";
    try {
      const bytes = Buffer.from(data.replace(/,/g, "/"), "base64");
      if (bytes.length % 2 || bytes.toString("base64").replace(/=+$/, "").replace(/\//g, ",") !== data) return word;
      const result = new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
      return /[\p{Cc}\p{Cf}\uFFFD]/u.test(result) ? word : result;
    } catch { return word; }
  });
}

/** Parse basic LIST responses only. Optional extensions are not requested. */
export async function parseImapFolder(line: string, wire: Pick<MailWire, "readBytes" | "readLine">):
  Promise<ImapSelectableFolder | null> {
  const response = /^\* LIST \(([^()]*)\) (?:NIL|"(?:\\["\\]|[^"\\])*") (.+)$/i.exec(line);
  if (!response) {
    if (/\{\d+\+?\}$/.test(line)) throw Error("Unexpected IMAP mailbox literal");
    return null;
  }
  const [, attributes, value] = response;
  const literal = /^\{([0-9]{1,6})\}$/.exec(value);
  let name: string;
  if (literal) {
    const size = Number(literal[1]);
    if (!size || size > MAX_NAME_BYTES) throw Error("IMAP mailbox name exceeds the safe read cap");
    const bytes = await wire.readBytes(size);
    if (await wire.readLine() !== "") throw Error("Unexpected extended IMAP mailbox response");
    name = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } else if (/^"(?:\\["\\]|[^"\\])*"$/.test(value)) {
    name = value.slice(1, -1).replace(/\\(["\\])/g, "$1");
  } else if (/^[^\s(){}%"\\]+$/u.test(value) && !/^nil$/i.test(value)) {
    name = value;
  } else {
    if (/\{\d+\+?\}$/.test(value)) throw Error("Unexpected IMAP mailbox literal");
    return null;
  }
  if (/^inbox$/i.test(name) || attributes.split(/\s+/).some(a => /^\\(?:noselect|nonexistent)$/i.test(a))) return null;
  if (!validMailFolderName(name)) return null;
  const label = displayName(name).trim();
  return label ? { wireName: name, label } : null;
}
