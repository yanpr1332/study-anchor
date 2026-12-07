import { useEffect, useRef, useState } from "react";
import type { MailFolderChoice, MailFolderHeader } from "../../shared/mail-model";

export default function MailFolderPanel() {
  const [folders, setFolders] = useState<MailFolderChoice[] | null>(null);
  const [selected, setSelected] = useState("");
  const [headers, setHeaders] = useState<MailFolderHeader[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  useEffect(() => () => { version.current++; }, []);
  async function load() {
    const revision = ++version.current;
    setBusy(true);
    setError("");
    setFolders(null);
    setSelected("");
    setHeaders(null);
    try {
      const result = await window.desktop.mail.folders();
      if (version.current === revision) setFolders(result);
    } catch {
      if (version.current === revision) setError("无法加载文件夹。请检查邮箱连接后重试。");
    } finally { if (version.current === revision) setBusy(false); }
  }
  async function preview(id: string) {
    setSelected(id);
    setHeaders(null);
    setError("");
    if (!id) return;
    const revision = ++version.current;
    setBusy(true);
    try {
      const result = await window.desktop.mail.previewFolder(id);
      if (version.current === revision) setHeaders(result);
    } catch {
      if (version.current === revision) setError("无法读取该文件夹，请重新加载文件夹列表后重试。");
    } finally { if (version.current === revision) setBusy(false); }
  }
  return <section className="panel mail-inbox" aria-label="其他邮件文件夹">
    <div className="panel-heading"><h2>其他邮件文件夹</h2>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void load()}>
        {folders === null ? "加载文件夹" : "重新加载"}
      </button>
    </div>
    <p className="privacy-note">仅在你选择文件夹后读取最近 50 封的邮件头，不标记已读、不缓存，也不参与 AI 分析或待办提取。</p>
    {folders?.length ? <label>选择文件夹 <select value={selected} disabled={busy}
      onChange={event => void preview(event.target.value)}>
      <option value="">请选择</option>
      {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.label}</option>)}
    </select></label> : folders !== null && <p className="empty-state">没有可浏览的其他文件夹。</p>}
    {busy && <p role="status">正在读取…</p>}
    {error && <p role="alert">{error}</p>}
    {headers?.length ? <ul className="mail-list">
      {headers.map((header, index) => <li key={index}>
        <strong>{header.subject}</strong>
        <div className="mail-meta"><span>发件人：{header.from}</span>
          {header.date && <span>{new Date(header.date).toLocaleString("zh-CN")}</span>}</div>
      </li>)}
    </ul> : headers !== null && <p className="empty-state">这个文件夹暂无可见邮件。</p>}
  </section>;
}
