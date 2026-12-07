import { useEffect, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { Download, RefreshCw } from "lucide-react";
import { message, request } from "./data";
import { LogViewer } from "./Inspector";
import { IconButton, Modal } from "./ui";

export type LogTarget = { session: string; object: string; name: string };
type LogEvent = { type: "output"; bytes: number[] } | { type: "done" } | { type: "failed"; message: string };
const escapeCodes = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const severities: Record<string, RegExp> = { error: /\b(error|fatal|panic|critical)\b/i, warning: /\b(warn|warning)\b/i, info: /\b(info|notice)\b/i };

export function DockerLogs({ target, close }: { target: LogTarget; close: () => void }) {
  const [lines, setLines] = useState(200);
  const [follow, setFollow] = useState(false);
  const [revision, setRevision] = useState(0);
  const [content, setContent] = useState("");
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const view = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let mounted = true;
    let token: string | undefined;
    let buffer = "";
    let flush: ReturnType<typeof setTimeout> | undefined;
    setError("");
    const options = { id: target.session, object: target.object, lines };
    const stop = (stream: string) => { void request("stop_docker_logs", { token: stream }).catch(() => undefined); };
    if (follow) {
      setStatus("正在连接日志流…");
      const events = new Channel<LogEvent>();
      const decoder = new TextDecoder();
      const publish = () => {
        flush = undefined;
        if (mounted) setContent(buffer);
      };
      events.onmessage = (event) => {
        if (!mounted) return;
        if (event.type === "output") {
          setStatus("实时跟随中");
          buffer = (buffer + decoder.decode(Uint8Array.from(event.bytes), { stream: true })).slice(-512 * 1024);
          if (!flush) flush = setTimeout(publish, 100);
        } else {
          buffer += decoder.decode();
          clearTimeout(flush);
          publish();
          setStatus("日志流已结束");
          if (event.type === "failed") setError(event.message);
        }
      };
      void request<string>("follow_docker_logs", { ...options, events }).then((stream) => {
        if (mounted) token = stream; else stop(stream);
      }).catch((failure) => {
        if (mounted) { setError(message(failure)); setStatus(""); }
      });
    } else {
      setStatus("正在读取日志…");
      void request<string>("docker_logs", options).then((text) => {
        if (mounted) setContent(text);
      }).catch((failure) => {
        if (mounted) setError(message(failure));
      }).finally(() => { if (mounted) setStatus(""); });
    }
    return () => {
      mounted = false;
      clearTimeout(flush);
      if (token) stop(token);
    };
  }, [target, lines, follow, revision]);

  useEffect(() => {
    if (follow && view.current) view.current.scrollTop = view.current.scrollHeight;
  }, [content, follow]);

  const queryText = query.trim().toLowerCase();
  const shown = level || queryText ? content.split("\n").filter((line) => {
    const text = line.replaceAll(escapeCodes, "");
    return (!level || severities[level]?.test(text)) && text.toLowerCase().includes(queryText);
  }).join("\n") : content;

  async function exportLogs() {
    setExporting(true);
    try {
      if (await request<boolean>("export_docker_logs", { content: shown.replaceAll(escapeCodes, "") })) setStatus("日志已导出");
    } catch (failure) {
      setError(message(failure));
    } finally {
      setExporting(false);
    }
  }

  return <Modal wide title={target.name + " · 容器日志"} dismiss={close}>
    <div className="log-toolbar">
      <input type="search" placeholder="筛选日志" aria-label="筛选日志" value={query} onChange={(event) => setQuery(event.target.value)} />
      <select aria-label="日志级别" value={level} onChange={(event) => setLevel(event.target.value)}>
        <option value="">全部级别</option><option value="error">错误</option><option value="warning">警告</option><option value="info">信息</option>
      </select>
      <select aria-label="读取行数" value={lines} onChange={(event) => setLines(Number(event.target.value))}>
        <option value={200}>最近 200 条</option><option value={1000}>最近 1000 条</option>
      </select>
      <button className={follow ? "pill selected" : "pill"} aria-pressed={follow} onClick={() => { setContent(""); setFollow(!follow); }}>实时跟随</button>
      <IconButton label="刷新日志" onClick={() => setRevision((value) => value + 1)}><RefreshCw size={15} /></IconButton>
      <IconButton label="导出日志" disabled={!shown || exporting} onClick={() => void exportLogs()}><Download size={15} /></IconButton>
    </div>
    <div className="log-modal" ref={view}>
      {error && <p className="log-status inline-error" role="alert">{error}</p>}
      {status && <p className="log-status muted" role="status">{status}</p>}
      {shown ? <LogViewer content={shown} /> : !status && !error && <p className="inline-empty">没有匹配的日志</p>}
    </div>
  </Modal>;
}
