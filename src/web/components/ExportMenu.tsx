import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Download,
  FileCode2,
  FileJson,
  FileText,
  FolderArchive,
  Globe,
  Image as ImageIcon,
  Scissors,
  Shapes,
} from "lucide-react";
import { isEmbeddedMode, type EvaluatedTree } from "../api.js";
import type { LayoutMode } from "./TopologyCanvas.js";
import {
  exportFormattedJson,
  exportMarkdownReport,
  exportMermaid,
  exportSvg,
} from "../../core/exporters.js";

interface ExportMenuProps {
  evaluated: EvaluatedTree | null;
  layoutMode: LayoutMode;
  selectedTrackId: string | null;
  includeSoftEdges: boolean;
  calmCrossLane: boolean;
  dark: boolean;
  defaultPackageMode?: "inline" | "bundle";
  defaultSpliceExportMode?: "single_html" | "multi_html";
  chapterCount?: number;
  onExportDagrePng?: () => string | null;
  onToast: (msg: string) => void;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function svgStringToPngBlob(svgText: string, scale = 2): Promise<Blob> {
  const wMatch = svgText.match(/\bwidth="(\d+(?:\.\d+)?)"/);
  const hMatch = svgText.match(/\bheight="(\d+(?:\.\d+)?)"/);
  const w = wMatch ? Number(wMatch[1]) : 1600;
  const h = hMatch ? Number(hMatch[1]) : 900;

  // Keep canvas within safe browser GPU limits while staying Retina sharp
  const maxSide = 7680;
  const effScale = Math.min(scale, maxSide / Math.max(w, h, 1));
  const outW = Math.max(1, Math.round(w * effScale));
  const outH = Math.max(1, Math.round(h * effScale));

  const svgBlob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("SVG 渲染为 PNG 失败"));
      el.src = svgUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建 Canvas 2D 上下文");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, outW, outH);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png"),
    );
    if (!pngBlob) throw new Error("PNG 编码失败");
    return pngBlob;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export function ExportMenu({
  evaluated,
  layoutMode,
  selectedTrackId,
  includeSoftEdges,
  calmCrossLane,
  dark,
  defaultPackageMode = "inline",
  defaultSpliceExportMode = "single_html",
  chapterCount = 1,
  onExportDagrePng,
  onToast,
}: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const embedded = isEmbeddedMode();

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onClickOutside);
    return () => window.removeEventListener("mousedown", onClickOutside);
  }, []);

  if (!evaluated) return null;
  const slug = evaluated.doc.project.id || "statustree";
  const groupBy = layoutMode === "swimlane-status" ? "status" : "track";
  const isSwimlane =
    layoutMode === "swimlane-track" || layoutMode === "swimlane-status";

  async function handleExportPng() {
    if (!evaluated) return;
    setBusy(true);
    setOpen(false);
    try {
      if (!isSwimlane && onExportDagrePng) {
        const dataUrl = onExportDagrePng();
        if (dataUrl) {
          const res = await fetch(dataUrl);
          const blob = await res.blob();
          triggerDownload(blob, `${slug}-topology.png`);
          onToast(`已导出高清图片 ${slug}-topology.png`);
          return;
        }
      }
      const svg = exportSvg(evaluated, {
        groupBy,
        trackId: selectedTrackId,
        includeSoftEdges,
        dark,
        calmCrossLane,
      });
      const pngBlob = await svgStringToPngBlob(svg, 2);
      triggerDownload(pngBlob, `${slug}-progress.png`);
      onToast(`已导出 2× 高清图片 ${slug}-progress.png`);
    } catch (e) {
      onToast(`图片导出失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  function handleExportSvg() {
    if (!evaluated) return;
    setOpen(false);
    const svg = exportSvg(evaluated, {
      groupBy,
      trackId: selectedTrackId,
      includeSoftEdges,
      dark,
      calmCrossLane,
    });
    triggerDownload(
      new Blob([svg], { type: "image/svg+xml;charset=utf-8" }),
      `${slug}-progress.svg`,
    );
    onToast(`已导出矢量图 ${slug}-progress.svg`);
  }

  function handleExportMarkdown() {
    if (!evaluated) return;
    setOpen(false);
    const md = exportMarkdownReport(evaluated);
    triggerDownload(
      new Blob([md], { type: "text/markdown;charset=utf-8" }),
      `${slug}-progress.md`,
    );
    onToast(`已导出格式化报告 ${slug}-progress.md`);
  }

  function handleExportJson(mode: "snapshot" | "source") {
    if (!evaluated) return;
    setOpen(false);
    const json = exportFormattedJson(evaluated, { mode });
    const suffix = mode === "source" ? "source.json" : "statustree.json";
    triggerDownload(
      new Blob([json], { type: "application/json;charset=utf-8" }),
      `${slug}-${suffix}`,
    );
    onToast(`已导出格式化 JSON: ${slug}-${suffix}`);
  }

  async function handleCopyMermaid() {
    if (!evaluated) return;
    setOpen(false);
    const mmd = exportMermaid(evaluated, {
      trackId: selectedTrackId,
      includeSoftEdges,
    });
    await navigator.clipboard.writeText("```mermaid\n" + mmd + "\n```");
    onToast("已复制 Mermaid 拓扑代码到剪贴板");
  }

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        onClick={() => setOpen((v) => !v)}
        disabled={busy}
        title="导出高清图片 / SVG / HTML / Markdown / 格式化 JSON"
        className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border border-[var(--border)] hover:border-[var(--accent)] text-[var(--text)] whitespace-nowrap shrink-0 transition-colors"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{busy ? "导出中..." : "导出"}</span>
        <ChevronDown className="w-3 h-3 text-[var(--muted)]" />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 w-60 rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-2xl py-1.5 z-50 text-xs">
          <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
            图片与交互分享
          </div>

          <button
            onClick={() => void handleExportPng()}
            className="w-full text-left px-3 py-2 hover:bg-[var(--surface-2)] flex items-center gap-2.5"
          >
            <ImageIcon className="w-4 h-4 text-emerald-400 shrink-0" />
            <div>
              <div className="font-medium text-[var(--text)]">高清图片 (.png)</div>
              <div className="text-[10px] text-[var(--muted)]">含泳道、图例与标题栏 (2× Retina)</div>
            </div>
          </button>

          <button
            onClick={handleExportSvg}
            className="w-full text-left px-3 py-2 hover:bg-[var(--surface-2)] flex items-center gap-2.5"
          >
            <Shapes className="w-4 h-4 text-sky-400 shrink-0" />
            <div>
              <div className="font-medium text-[var(--text)]">无损矢量图 (.svg)</div>
              <div className="text-[10px] text-[var(--muted)]">适合 PPT / 论文 / 无限缩放</div>
            </div>
          </button>

          {!embedded && (
            <>
              {(defaultPackageMode === "bundle" ? ["bundle", "inline"] : ["inline", "bundle"]).map(
                (pkg) =>
                  pkg === "inline" ? (
                    <a
                      key="inline"
                      href="/api/export/html"
                      onClick={() => {
                        setOpen(false);
                        onToast(`正在打包单文件 HTML（含内嵌文本/图片/视频）...`);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-[var(--surface-2)] flex items-center gap-2.5 no-underline"
                    >
                      <Globe className="w-4 h-4 text-purple-400 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[var(--text)] flex items-center gap-1.5">
                          <span>单文件交互网页 (.html)</span>
                          {defaultPackageMode === "inline" && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300">
                              默认
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-[var(--muted)]">
                          文本、图片、短视频全部内嵌，单文件直发
                        </div>
                      </div>
                    </a>
                  ) : (
                    <a
                      key="bundle"
                      href="/api/export/bundle.zip"
                      onClick={() => {
                        setOpen(false);
                        onToast(`正在打包离线目录包 ${slug}-bundle.zip（HTML + assets/）...`);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-[var(--surface-2)] flex items-center gap-2.5 no-underline"
                    >
                      <FolderArchive className="w-4 h-4 text-cyan-400 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[var(--text)] flex items-center gap-1.5">
                          <span>完整离线包 (.zip · HTML + 媒体)</span>
                          {defaultPackageMode === "bundle" && defaultSpliceExportMode !== "multi_html" && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300">
                              默认
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-[var(--muted)]">
                          HTML 外链 ./assets/，适合含大视频与全量报告
                        </div>
                      </div>
                    </a>
                  ),
              )}

              <a
                href="/api/export/multi-html.zip"
                onClick={() => {
                  setOpen(false);
                  onToast(`正在打包多 HTML 拼接分页包 ${slug}-spliced-html.zip...`);
                }}
                className="w-full text-left px-3 py-2 hover:bg-[var(--surface-2)] flex items-center gap-2.5 no-underline"
              >
                <Scissors className="w-4 h-4 text-teal-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-[var(--text)] flex items-center gap-1.5">
                    <span>多 HTML 拼接包 (.zip)</span>
                    {defaultSpliceExportMode === "multi_html" && (
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-teal-500/20 text-teal-300">
                        默认
                      </span>
                    )}
                    {chapterCount > 1 && (
                      <span className="text-[9px] px-1.5 rounded bg-[var(--surface-2)] text-teal-300 font-mono">
                        {chapterCount} 阶段
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-[var(--muted)]">
                    按切分点拆分为多个联动 HTML，点节点跳转新页面
                  </div>
                </div>
              </a>
            </>
          )}

          <div className="my-1 border-t border-[var(--border)]" />
          <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
            文档与结构化数据
          </div>

          <button
            onClick={handleExportMarkdown}
            className="w-full text-left px-3 py-2 hover:bg-[var(--surface-2)] flex items-center gap-2.5"
          >
            <FileText className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <div className="font-medium text-[var(--text)]">Markdown 进度报告 (.md)</div>
              <div className="text-[10px] text-[var(--muted)]">含总览、停点表、指标与 Mermaid</div>
            </div>
          </button>

          <button
            onClick={() => handleExportJson("snapshot")}
            className="w-full text-left px-3 py-2 hover:bg-[var(--surface-2)] flex items-center gap-2.5"
          >
            <FileJson className="w-4 h-4 text-indigo-400 shrink-0" />
            <div>
              <div className="font-medium text-[var(--text)]">格式化快照 (.json)</div>
              <div className="text-[10px] text-[var(--muted)]">含完整源码、派生状态与关键路径</div>
            </div>
          </button>

          <button
            onClick={() => handleExportJson("source")}
            className="w-full text-left px-3 py-2 hover:bg-[var(--surface-2)] flex items-center gap-2.5"
          >
            <FileJson className="w-4 h-4 text-[var(--muted)] shrink-0" />
            <div>
              <div className="font-medium text-[var(--text)]">纯源码格式 (.source.json)</div>
              <div className="text-[10px] text-[var(--muted)]">可直接作为 StatusTree 输入文件导入</div>
            </div>
          </button>

          <button
            onClick={() => void handleCopyMermaid()}
            className="w-full text-left px-3 py-2 hover:bg-[var(--surface-2)] flex items-center gap-2.5"
          >
            <FileCode2 className="w-4 h-4 text-teal-400 shrink-0" />
            <div>
              <div className="font-medium text-[var(--text)]">复制 Mermaid 代码</div>
              <div className="text-[10px] text-[var(--muted)]">直接粘贴进飞书 / GitHub / Notion</div>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}
