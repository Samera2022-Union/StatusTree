import React, { useEffect, useRef, useState } from "react";
import {
  X,
  FileText,
  Image as ImageIcon,
  Film,
  Music,
  FileCode2,
  ExternalLink,
  Copy,
  Check,
  AlertCircle,
  BookOpen,
  Code2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from "lucide-react";
import {
  fetchArtifactContent,
  resolveMediaUrl,
  type NormalizedContentItem,
} from "../api.js";
import { MarkdownView } from "./MarkdownView.js";

interface ArtifactPreviewModalProps {
  item: NormalizedContentItem;
  onClose: () => void;
}

const MIN_IMG_SCALE = 0.25;
const MAX_IMG_SCALE = 8;

function InteractiveImageStage({ src, alt }: { src: string; alt: string }) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  // Keep latest transform in refs so non-passive wheel listener & pointermove stay silky smooth
  const stateRef = useRef({ scale: 1, x: 0, y: 0 });
  stateRef.current = { scale, x: offset.x, y: offset.y };

  const dragOriginRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);

  // Reset zoom & pan when switching to a different image
  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, [src]);

  // Cursor-anchored smooth wheel zoom (non-passive so scrolling never leaks to page)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cur = stateRef.current;
      // Smooth exponential zoom; clamp per-event delta so fast trackpad flicks feel controlled
      const clampedDelta = Math.max(-180, Math.min(180, e.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0022);
      const nextScale = Math.max(MIN_IMG_SCALE, Math.min(MAX_IMG_SCALE, cur.scale * factor));
      const ratio = nextScale / cur.scale;

      // Anchor zoom to cursor offset relative to stage center
      const cx = e.clientX - (rect.left + rect.width / 2);
      const cy = e.clientY - (rect.top + rect.height / 2);
      const nextX = cx - ratio * (cx - cur.x);
      const nextY = cy - ratio * (cy - cur.y);

      setScale(nextScale);
      setOffset({ x: nextX, y: nextY });
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const zoomBy = (factor: number) => {
    setScale((prev) => {
      const next = Math.max(MIN_IMG_SCALE, Math.min(MAX_IMG_SCALE, prev * factor));
      const ratio = next / prev;
      setOffset((o) => ({ x: o.x * ratio, y: o.y * ratio }));
      return next;
    });
  };

  const resetView = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return; // Left mouse button drag only
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragOriginRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseX: stateRef.current.x,
      baseY: stateRef.current.y,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    const dx = e.clientX - origin.startX;
    const dy = e.clientY - origin.startY;
    setOffset({ x: origin.baseX + dx, y: origin.baseY + dy });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    dragOriginRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return;
    if (Math.abs(scale - 1) > 0.08 || Math.abs(offset.x) > 4 || Math.abs(offset.y) > 4) {
      resetView();
      return;
    }
    const rect = el.getBoundingClientRect();
    const targetScale = 2.2;
    const cx = e.clientX - (rect.left + rect.width / 2);
    const cy = e.clientY - (rect.top + rect.height / 2);
    setScale(targetScale);
    setOffset({ x: cx - targetScale * cx, y: cy - targetScale * cy });
  };

  const zoomPct = Math.round(scale * 100);

  return (
    <div className="relative w-full h-full flex flex-col select-none overflow-hidden bg-[var(--bg)]">
      {/* Interactive Pan & Zoom Stage */}
      <div
        ref={stageRef}
        data-testid="image-preview-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        className={`flex-1 w-full h-full flex items-center justify-center overflow-hidden ${
          dragging ? "cursor-grabbing" : "cursor-grab"
        }`}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          data-testid="image-preview-img"
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transformOrigin: "center center",
            transition: dragging ? "none" : "transform 60ms ease-out",
          }}
          className="max-w-[92%] max-h-[82%] object-contain rounded-lg border border-[var(--border)] bg-white shadow-2xl pointer-events-none select-none"
        />
      </div>

      {/* Floating Zoom / Reset Control Pill */}
      <div className="absolute bottom-3.5 left-1/2 -translate-x-1/2 flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--surface)]/95 backdrop-blur border border-[var(--border)] shadow-xl text-xs z-20">
        <button
          type="button"
          onClick={() => zoomBy(1 / 1.25)}
          title="缩小"
          className="p-1.5 rounded hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={resetView}
          data-testid="image-zoom-readout"
          title="点击复位至 100%"
          className="px-2 py-0.5 rounded hover:bg-[var(--surface-2)] font-mono text-[11px] text-[var(--text)] min-w-[48px] text-center"
        >
          {zoomPct}%
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1.25)}
          title="放大"
          className="p-1.5 rounded hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <span className="h-4 w-px bg-[var(--border)] mx-0.5" />
        <button
          type="button"
          onClick={resetView}
          title="复位位置与缩放"
          className="px-2 py-1 rounded hover:bg-[var(--surface-2)] text-[11px] text-[var(--muted)] hover:text-[var(--text)] flex items-center gap-1"
        >
          <RotateCcw className="w-3 h-3" />
          <span>复位</span>
        </button>
        <span className="hidden sm:inline text-[10px] text-[var(--muted)] pl-1.5 pr-1 border-l border-[var(--border)]">
          滚轮缩放 · 左键拖动 · 双击放大/复位
        </span>
      </div>
    </div>
  );
}

export function ArtifactPreviewModal({ item, onClose }: ArtifactPreviewModalProps) {
  const isImage = item.kind === "image";
  const isVideo = item.kind === "video";
  const isAudio = item.kind === "audio";
  const isPdf = item.kind === "pdf";
  const isMarkdown = item.kind === "markdown";
  const isBinary = isImage || isVideo || isAudio || isPdf || item.kind === "file";

  const [content, setContent] = useState<string>(item.text ?? "");
  const [renderMd, setRenderMd] = useState(isMarkdown);
  const [meta, setMeta] = useState<{
    resolvedPath?: string;
    truncated?: boolean;
    sizeBytes?: number;
    omittedReason?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!isBinary && !item.text && Boolean(item.path));
  const [copied, setCopied] = useState(false);

  const mediaInfo = item.path ? resolveMediaUrl(item.path) : { url: item.url ?? null };

  useEffect(() => {
    setRenderMd(item.kind === "markdown");
  }, [item.kind]);

  useEffect(() => {
    if (isBinary || item.text || !item.path) return;
    let active = true;
    setLoading(true);
    fetchArtifactContent(item.path, item.excerpt)
      .then((res) => {
        if (!active) return;
        setContent(res.content);
        setMeta({
          resolvedPath: res.resolvedPath,
          truncated: res.truncated,
          sizeBytes: res.sizeBytes,
          omittedReason: res.omittedReason,
        });
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [item, isBinary]);

  const Icon = isImage
    ? ImageIcon
    : isVideo
      ? Film
      : isAudio
        ? Music
        : item.kind === "code"
          ? FileCode2
          : FileText;

  const formatBytes = (b?: number) => {
    if (!b) return "";
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
    return `${(b / 1024).toFixed(1)} KB`;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-2xl flex flex-col overflow-hidden ${
          isImage ? "max-w-[92vw] h-[88vh]" : "max-w-4xl max-h-[88vh]"
        }`}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--border)] flex items-center gap-2.5 shrink-0">
          <Icon className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold truncate text-[var(--text)]">{item.title}</div>
            <div className="text-[11px] text-[var(--muted)] truncate font-mono">
              {item.path ?? item.url ?? "文本片段"}
              {item.excerpt?.start_line
                ? ` · L${item.excerpt.start_line}–${item.excerpt.end_line ?? "EOF"}`
                : ""}
              {meta?.sizeBytes
                ? ` · ${formatBytes(meta.sizeBytes)}${meta.truncated ? " (已截断)" : ""}`
                : mediaInfo.sizeBytes
                  ? ` · ${formatBytes(mediaInfo.sizeBytes)}`
                  : ""}
            </div>
          </div>

          {isMarkdown && content && (
            <button
              onClick={() => setRenderMd((v) => !v)}
              className="px-2.5 py-1 rounded-md border border-[var(--border)] text-xs text-[var(--muted)] hover:text-[var(--text)] flex items-center gap-1"
            >
              {renderMd ? <Code2 className="w-3.5 h-3.5" /> : <BookOpen className="w-3.5 h-3.5" />}
              {renderMd ? "查看源码" : "渲染视图"}
            </button>
          )}

          {!isBinary && content && (
            <button
              onClick={async () => {
                await navigator.clipboard.writeText(content);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
              className="px-2.5 py-1 rounded-md border border-[var(--border)] text-xs text-[var(--muted)] hover:text-[var(--text)] flex items-center gap-1"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? "已复制" : "复制"}
            </button>
          )}

          {mediaInfo.url && (isBinary || item.url) && (
            <a
              href={mediaInfo.url}
              target="_blank"
              rel="noopener noreferrer"
              download={item.path ? item.path.split("/").pop() : undefined}
              className="px-2.5 py-1 rounded-md border border-[var(--border)] text-xs text-[var(--muted)] hover:text-[var(--text)] flex items-center gap-1 no-underline"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              新窗口/下载
            </a>
          )}

          <button
            onClick={onClose}
            className="p-1.5 rounded hover:bg-[var(--surface-2)] text-[var(--muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Caption bar */}
        {item.caption && (
          <div className="px-4 py-2 bg-[var(--surface-2)]/70 border-b border-[var(--border)] text-xs text-[var(--muted)] shrink-0">
            {item.caption}
          </div>
        )}

        {/* Content body */}
        {isImage && mediaInfo.url ? (
          <div className="flex-1 min-h-0 overflow-hidden">
            <InteractiveImageStage src={mediaInfo.url} alt={item.title} />
          </div>
        ) : (
          <div className="flex-1 overflow-auto p-5 bg-[var(--bg)]">
            {isBinary && !mediaInfo.url ? (
              <div className="p-6 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-300 text-xs flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold">该文件未能加载</div>
                  <div className="opacity-85">
                    原因：{mediaInfo.omittedReason ?? "unavailable"}
                    {mediaInfo.sizeBytes ? `（${formatBytes(mediaInfo.sizeBytes)}）` : ""}
                  </div>
                </div>
              </div>
            ) : isVideo && mediaInfo.url ? (
              <div className="flex items-center justify-center">
                <video
                  src={mediaInfo.url}
                  controls
                  playsInline
                  className="max-w-full max-h-[72vh] rounded-lg border border-[var(--border)] bg-black shadow-lg"
                />
              </div>
            ) : isAudio && mediaInfo.url ? (
              <div className="py-12 flex flex-col items-center justify-center gap-3">
                <Music className="w-10 h-10 text-[var(--accent)] opacity-80" />
                <audio src={mediaInfo.url} controls className="w-full max-w-md" />
              </div>
            ) : isPdf && mediaInfo.url ? (
              <iframe
                src={mediaInfo.url}
                title={item.title}
                className="w-full h-[72vh] rounded-lg border border-[var(--border)] bg-white"
              />
            ) : loading ? (
              <div className="text-xs text-[var(--muted)]">读取内容中...</div>
            ) : error ? (
              <div className="text-xs text-rose-400">{error}</div>
            ) : meta?.omittedReason ? (
              <div className="text-xs text-amber-400">
                文件未包含在当前导出包中 ({meta.omittedReason})。
              </div>
            ) : isMarkdown && renderMd ? (
              <div className="max-w-3xl mx-auto">
                <MarkdownView source={content} baseFilePath={item.path} />
              </div>
            ) : (
              <pre className="text-xs font-mono text-[var(--text)] whitespace-pre-wrap leading-relaxed">
                {content || "(空内容)"}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
