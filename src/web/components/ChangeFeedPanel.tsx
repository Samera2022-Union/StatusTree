import React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Eye,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import type { TreeDiffEvent } from "../api.js";

interface ChangeFeedPanelProps {
  changes: TreeDiffEvent[];
  watchMode?: boolean;
  sourceType?: "html" | "yaml";
  filePath?: string;
  highlightedCount: number;
  onHighlightNodes: (nodeIds: string[]) => void;
  onClearHighlight: () => void;
  onJumpToNode: (nodeId: string) => void;
  onClose: () => void;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso.slice(11, 19);
  }
}

export function ChangeFeedPanel({
  changes,
  watchMode,
  sourceType,
  filePath,
  highlightedCount,
  onHighlightNodes,
  onClearHighlight,
  onJumpToNode,
  onClose,
}: ChangeFeedPanelProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg h-full bg-[var(--surface)] border-l border-[var(--border)] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[var(--border)] flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
              <span>实时进展变更动态</span>
              {watchMode && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/35">
                  {sourceType === "html" ? "监视 HTML" : "监视 YAML"}
                </span>
              )}
            </div>
            {filePath && (
              <div
                className="text-[10px] font-mono text-[var(--muted)] truncate"
                title={filePath}
              >
                {filePath}
              </div>
            )}
          </div>
          {highlightedCount > 0 && (
            <button
              onClick={onClearHighlight}
              className="px-2 py-1 rounded-md border border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 text-[11px] shrink-0"
            >
              清除高亮 ({highlightedCount})
            </button>
          )}
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Feed Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
          {changes.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-2.5">
              <Activity className="w-9 h-9 text-cyan-400/60 mx-auto" />
              <div className="text-sm font-semibold text-[var(--text)]">
                正在静默监听文件变动…
              </div>
              <p className="text-xs text-[var(--muted)] leading-relaxed">
                当被监视的{" "}
                <code className="text-cyan-300">
                  {sourceType === "html" ? ".html 快照" : "statustree.yaml"}
                </code>{" "}
                发生节点状态流转、进度推进、指标更新、新增停点或审阅批注时，这里会立即列出精准的语义级改动，并在画布上高亮定位。
              </p>
            </div>
          ) : (
            changes.map((ev, idx) => {
              const sevStyle =
                ev.severity === "alert"
                  ? "border-rose-500/40 bg-rose-500/8"
                  : ev.severity === "milestone"
                    ? "border-emerald-500/35 bg-emerald-500/6"
                    : "border-[var(--border)] bg-[var(--surface-2)]/45";
              const sevBadge =
                ev.severity === "alert" ? (
                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-semibold">
                    <AlertTriangle className="w-3 h-3" />
                    告警
                  </span>
                ) : ev.severity === "milestone" ? (
                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold">
                    <Sparkles className="w-3 h-3" />
                    进展
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 font-semibold">
                    <Activity className="w-3 h-3" />
                    更新
                  </span>
                );

              return (
                <div
                  key={ev.id}
                  className={`rounded-xl border p-3 space-y-2.5 ${sevStyle}`}
                >
                  {/* Event Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {sevBadge}
                        <span className="font-mono text-[10px] text-[var(--muted)]">
                          {formatTime(ev.timestamp)}
                        </span>
                        {idx === 0 && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300 font-medium">
                            最新
                          </span>
                        )}
                        {ev.beforeRevision !== undefined &&
                          ev.afterRevision !== undefined &&
                          ev.beforeRevision !== ev.afterRevision && (
                            <span className="font-mono text-[10px] text-[var(--muted)]">
                              rev #{ev.beforeRevision}→#{ev.afterRevision}
                            </span>
                          )}
                      </div>
                      <div className="font-semibold text-[var(--text)] leading-snug">
                        {ev.headline}
                      </div>
                    </div>
                    {ev.changedNodeIds.length > 0 && (
                      <button
                        onClick={() => onHighlightNodes(ev.changedNodeIds)}
                        title="在拓扑画布上高亮本次变动的所有节点"
                        className="px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--surface)] hover:border-cyan-400/60 text-[10px] text-cyan-300 flex items-center gap-1 shrink-0"
                      >
                        <Eye className="w-3 h-3" />
                        高亮
                      </button>
                    )}
                  </div>

                  {/* Per-node semantic diffs */}
                  <div className="space-y-1.5">
                    {ev.nodeChanges.map((nc) => (
                      <button
                        key={`${ev.id}-${nc.nodeId}`}
                        onClick={() => {
                          if (nc.changeType !== "removed") {
                            onJumpToNode(nc.nodeId);
                            onClose();
                          }
                        }}
                        disabled={nc.changeType === "removed"}
                        className={`w-full text-left p-2.5 rounded-lg bg-[var(--bg)]/75 border border-[var(--border)] space-y-1 transition-colors ${
                          nc.changeType !== "removed"
                            ? "hover:border-cyan-400/60 cursor-pointer"
                            : "opacity-75 cursor-default"
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.2 rounded font-semibold shrink-0 ${
                              nc.changeType === "added"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : nc.changeType === "removed"
                                  ? "bg-rose-500/20 text-rose-300"
                                  : "bg-cyan-500/15 text-cyan-300"
                            }`}
                          >
                            {nc.changeType === "added"
                              ? "+新增"
                              : nc.changeType === "removed"
                                ? "-删除"
                                : "变动"}
                          </span>
                          <span className="font-semibold text-[var(--text)] truncate flex-1">
                            {nc.title}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--muted)] shrink-0">
                            {nc.nodeId}
                          </span>
                          {nc.changeType !== "removed" && (
                            <ArrowUpRight className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
                          )}
                        </div>
                        <div className="space-y-0.5 pl-1">
                          {nc.fields.map((f, fIdx) => (
                            <div
                              key={`${nc.nodeId}-${f.field}-${fIdx}`}
                              className="text-[11px] text-[var(--muted)] flex items-baseline gap-1.5"
                            >
                              <span className="text-[10px] px-1 rounded bg-[var(--surface-2)] text-[var(--text)]/80 shrink-0">
                                {f.label}
                              </span>
                              <span className="text-[var(--text)]/90 break-all">
                                {f.summary}
                              </span>
                            </div>
                          ))}
                        </div>
                      </button>
                    ))}
                  </div>

                  {/* Newly Unlocked Ready Frontier */}
                  {ev.newlyReadyNodeIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border)]/60">
                      <span className="text-[10px] font-semibold text-indigo-300 flex items-center gap-1">
                        <Zap className="w-3 h-3" />
                        新解锁可推进:
                      </span>
                      {ev.newlyReadyNodeIds.map((nid) => (
                        <button
                          key={nid}
                          onClick={() => {
                            onJumpToNode(nid);
                            onClose();
                          }}
                          className="px-1.5 py-0.5 rounded bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200 font-mono text-[10px]"
                        >
                          {nid}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
