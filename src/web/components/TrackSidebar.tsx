import React from "react";
import {
  Crosshair,
  Clock,
  Flag,
  OctagonAlert,
  PauseCircle,
  Zap,
  Layers,
  Star,
  Tag,
  ChevronRight,
  GitBranch,
} from "lucide-react";
import type { EvaluatedTree, TagMatchMode } from "../api.js";

export type TagDisplayMode = "highlight" | "filter";

interface TrackSidebarProps {
  evaluated: EvaluatedTree;
  selectedTrackId: string | null;
  onSelectTrack: (trackId: string | null) => void;
  selectedTagIds: string[];
  onToggleTag: (tagId: string) => void;
  onClearTags: () => void;
  tagDisplayMode: TagDisplayMode;
  onChangeTagDisplayMode: (mode: TagDisplayMode) => void;
  tagMatchMode: TagMatchMode;
  onChangeTagMatchMode: (mode: TagMatchMode) => void;
  selectedNodeId: string | null;
  onJumpToNode: (nodeId: string) => void;
  width?: number;
}

export function TrackSidebar({
  evaluated,
  selectedTrackId,
  onSelectTrack,
  selectedTagIds,
  onToggleTag,
  onClearTags,
  tagDisplayMode,
  onChangeTagDisplayMode,
  tagMatchMode,
  onChangeTagMatchMode,
  selectedNodeId,
  onJumpToNode,
  width = 288,
}: TrackSidebarProps) {
  const { stats, tracks, nodesById } = evaluated;
  const pct = Math.round(stats.completionRatio * 100);

  const focusList = [
    ...new Set([...stats.activeFocusIds, ...stats.inProgressIds]),
  ].map((id) => nodesById[id]!);

  const baselineList = stats.baselineIds.map((id) => nodesById[id]!);
  const suspendedList = stats.suspendedIds.map((id) => nodesById[id]!);
  const reviewList = stats.waitingReviewIds.map((id) => nodesById[id]!);
  const stopList = stats.stoppedIds.map((id) => nodesById[id]!);
  const endedList = stats.endedIds.map((id) => nodesById[id]!);
  const readyList = stats.readyFrontierIds.map((id) => nodesById[id]!);

  return (
    <aside
      style={{ width }}
      className="shrink-0 h-full border-r border-[var(--border)] bg-[var(--surface)] flex flex-col overflow-hidden"
    >
      {/* Overall progress summary */}
      <div className="p-3.5 border-b border-[var(--border)] space-y-2.5">
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
            全局进度总览
          </span>
          <span className="text-sm font-bold text-[var(--text)]">
            {stats.counts.completed + stats.counts.ended}/{stats.total}{" "}
            <span className="text-xs font-normal text-[var(--muted)]">({pct}%)</span>
          </span>
        </div>

        {/* Multi-segment progress bar */}
        <div className="h-2 w-full rounded-full bg-[var(--surface-2)] overflow-hidden flex">
          {stats.total > 0 && (
            <>
              <div
                className="bg-emerald-500 transition-all"
                style={{ width: `${(stats.counts.completed / stats.total) * 100}%` }}
                title={`已完成: ${stats.counts.completed}`}
              />
              <div
                className="bg-teal-500 transition-all"
                style={{ width: `${(stats.counts.ended / stats.total) * 100}%` }}
                title={`已结题: ${stats.counts.ended}`}
              />
              <div
                className="bg-yellow-400 transition-all"
                style={{ width: `${(stats.counts.baseline / stats.total) * 100}%` }}
                title={`全局基线: ${stats.counts.baseline}`}
              />
              <div
                className="bg-sky-500 transition-all"
                style={{ width: `${(stats.counts.in_progress / stats.total) * 100}%` }}
                title={`进行中: ${stats.counts.in_progress}`}
              />
              <div
                className="bg-purple-500 transition-all"
                style={{ width: `${(stats.counts.suspended / stats.total) * 100}%` }}
                title={`已暂停: ${stats.counts.suspended}`}
              />
              <div
                className="bg-amber-500 transition-all"
                style={{ width: `${(stats.counts.waiting_review / stats.total) * 100}%` }}
                title={`待确认: ${stats.counts.waiting_review}`}
              />
              <div
                className="bg-indigo-500 transition-all"
                style={{ width: `${(stats.counts.ready / stats.total) * 100}%` }}
                title={`可推进: ${stats.counts.ready}`}
              />
              <div
                className="bg-rose-500 transition-all"
                style={{ width: `${(stats.counts.stopped / stats.total) * 100}%` }}
                title={`停点: ${stats.counts.stopped}`}
              />
            </>
          )}
        </div>

        {/* Compact counters */}
        <div className="grid grid-cols-4 gap-1.5 text-center">
          <div className="rounded-md bg-[var(--surface-2)] py-1 px-1">
            <div className="text-xs font-bold text-emerald-400">{stats.counts.completed}</div>
            <div className="text-[10px] text-[var(--muted)]">已完成</div>
          </div>
          <div className="rounded-md bg-[var(--surface-2)] py-1 px-1">
            <div className="text-xs font-bold text-amber-400">{stats.counts.waiting_review}</div>
            <div className="text-[10px] text-[var(--muted)]">待确认</div>
          </div>
          <div className="rounded-md bg-[var(--surface-2)] py-1 px-1">
            <div className="text-xs font-bold text-indigo-400">{stats.counts.ready}</div>
            <div className="text-[10px] text-[var(--muted)]">可推进</div>
          </div>
          <div className="rounded-md bg-[var(--surface-2)] py-1 px-1">
            <div className="text-xs font-bold text-rose-400">{stats.counts.stopped}</div>
            <div className="text-[10px] text-[var(--muted)]">停点</div>
          </div>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Parallel Tracks */}
        <section className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] px-1">
            <Layers className="w-3.5 h-3.5" />
            <span>并行轨道筛选 ({tracks.length})</span>
          </div>

          <button
            onClick={() => onSelectTrack(null)}
            className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors flex items-center justify-between ${
              selectedTrackId === null
                ? "bg-[var(--accent)]/15 text-[var(--text)] border border-[var(--accent)]/40 font-medium"
                : "hover:bg-[var(--surface-2)] text-[var(--muted)] border border-transparent"
            }`}
          >
            <span className="flex items-center gap-2">
              <GitBranch className="w-3.5 h-3.5 text-[var(--accent)]" />
              全部并行轨道
            </span>
            <span className="font-mono text-[11px]">{stats.total}</span>
          </button>

          {tracks.map((tv) => {
            const active = selectedTrackId === tv.track.id;
            const tPct = Math.round(tv.completionRatio * 100);
            return (
              <button
                key={tv.track.id}
                onClick={() => onSelectTrack(active ? null : tv.track.id)}
                className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors border space-y-1.5 ${
                  active
                    ? "bg-[var(--surface-2)] border-[var(--accent)]/60 text-[var(--text)]"
                    : "border-transparent hover:bg-[var(--surface-2)]/70 text-[var(--text)]"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: tv.track.color ?? "#6366f1" }}
                  />
                  <span className="truncate font-medium flex-1">{tv.track.name}</span>
                  <span className="font-mono text-[10px] text-[var(--muted)] shrink-0">
                    {tv.counts.completed + tv.counts.ended}/{tv.total}
                  </span>
                </div>
                <div className="h-1 w-full rounded-full bg-[var(--bg)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${tPct}%`,
                      backgroundColor: tv.track.color ?? "#6366f1",
                    }}
                  />
                </div>
              </button>
            );
          })}
        </section>

        {/* Tag / Ownership Line Filter & Highlight */}
        {stats.tagSummary.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                <Tag className="w-3.5 h-3.5" />
                <span>标签 / 归属线路 ({stats.tagSummary.length})</span>
              </div>
              {selectedTagIds.length > 0 && (
                <button
                  onClick={onClearTags}
                  className="text-[10px] text-[var(--accent)] hover:underline"
                >
                  清空 ({selectedTagIds.length})
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5 px-0.5">
              {stats.tagSummary.map((tag) => {
                const active = selectedTagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    onClick={() => onToggleTag(tag.id)}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-[11px] font-medium border transition-all ${
                      active
                        ? "text-white shadow-sm"
                        : "bg-[var(--surface-2)]/70 text-[var(--text)] border-[var(--border)] hover:border-[var(--muted)]"
                    }`}
                    style={
                      active
                        ? { backgroundColor: tag.color, borderColor: tag.color }
                        : undefined
                    }
                    title={`点击切换标签 #${tag.label}（${tag.count} 个节点）`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{
                        backgroundColor: active ? "#ffffff" : tag.color,
                      }}
                    />
                    <span className="truncate max-w-[120px]">{tag.label}</span>
                    <span
                      className={`font-mono text-[10px] ${
                        active ? "text-white/85" : "text-[var(--muted)]"
                      }`}
                    >
                      {tag.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {selectedTagIds.length > 0 && (
              <div className="flex items-center gap-1.5 px-0.5 pt-0.5 text-[10px]">
                <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--bg)] p-0.5">
                  <button
                    onClick={() => onChangeTagDisplayMode("highlight")}
                    className={`px-2 py-0.5 rounded transition-colors ${
                      tagDisplayMode === "highlight"
                        ? "bg-[var(--accent)] text-white font-medium"
                        : "text-[var(--muted)] hover:text-[var(--text)]"
                    }`}
                    title="保留完整拓扑，高亮选中标签线路"
                  >
                    高亮线路
                  </button>
                  <button
                    onClick={() => onChangeTagDisplayMode("filter")}
                    className={`px-2 py-0.5 rounded transition-colors ${
                      tagDisplayMode === "filter"
                        ? "bg-[var(--accent)] text-white font-medium"
                        : "text-[var(--muted)] hover:text-[var(--text)]"
                    }`}
                    title="仅展示匹配标签的子图（外部前置虚线保留）"
                  >
                    仅看子图
                  </button>
                </div>

                {selectedTagIds.length >= 2 && (
                  <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--bg)] p-0.5 ml-auto">
                    <button
                      onClick={() => onChangeTagMatchMode("any")}
                      className={`px-1.5 py-0.5 rounded transition-colors ${
                        tagMatchMode === "any"
                          ? "bg-sky-500/25 text-sky-300 font-medium"
                          : "text-[var(--muted)] hover:text-[var(--text)]"
                      }`}
                      title="匹配任意一个选中标签（并集）"
                    >
                      并集
                    </button>
                    <button
                      onClick={() => onChangeTagMatchMode("all")}
                      className={`px-1.5 py-0.5 rounded transition-colors ${
                        tagMatchMode === "all"
                          ? "bg-amber-500/25 text-amber-300 font-medium"
                          : "text-[var(--muted)] hover:text-[var(--text)]"
                      }`}
                      title="同时包含所有选中标签（交集）"
                    >
                      交集
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Promoted Global Baseline / Objective */}
        {baselineList.length > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-yellow-400 px-1">
              <Star className="w-3.5 h-3.5 fill-yellow-400/30" />
              <span>全局基线 / 目标 ({baselineList.length})</span>
            </div>
            {baselineList.map((nv) => (
              <button
                key={nv.node.id}
                onClick={() => onJumpToNode(nv.node.id)}
                className={`w-full text-left px-2.5 py-2 rounded-lg text-xs border transition-colors ${
                  selectedNodeId === nv.node.id
                    ? "bg-yellow-500/20 border-yellow-400/80 shadow-sm"
                    : "bg-yellow-500/8 border-yellow-400/35 hover:border-yellow-400/70"
                }`}
              >
                <div className="font-semibold text-yellow-200 flex items-center gap-1">
                  <span className="truncate flex-1">⭐ {nv.node.title}</span>
                  {nv.node.progress !== undefined && (
                    <span className="text-[10px] font-mono text-yellow-300 shrink-0">
                      {nv.node.progress}%
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-[var(--muted)] truncate mt-0.5">
                  {nv.node.summary ?? nv.node.next_action ?? nv.node.track}
                </div>
              </button>
            ))}
          </section>
        )}

        {/* Active Focus ("YOU ARE HERE") */}
        {focusList.length > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-yellow-400 px-1">
              <Crosshair className="w-3.5 h-3.5" />
              <span>当前焦点 · YOU ARE HERE</span>
            </div>
            {focusList.map((nv) => (
              <button
                key={nv.node.id}
                onClick={() => onJumpToNode(nv.node.id)}
                className={`w-full text-left px-2.5 py-2 rounded-lg text-xs border transition-colors ${
                  selectedNodeId === nv.node.id
                    ? "bg-yellow-500/15 border-yellow-400/60"
                    : "bg-[var(--surface-2)]/60 border-[var(--border)] hover:border-yellow-400/40"
                }`}
              >
                <div className="font-medium text-[var(--text)] flex items-center gap-1">
                  <span className="truncate flex-1">{nv.node.title}</span>
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
                </div>
                <div className="text-[10px] text-[var(--muted)] mt-0.5 flex items-center gap-2">
                  <span className="font-mono">L{nv.depth ?? "?"}</span>
                  <span>{nv.node.track}</span>
                  {nv.node.progress !== undefined && (
                    <span className="text-sky-400">{nv.node.progress}%</span>
                  )}
                </div>
              </button>
            ))}
          </section>
        )}

        {/* Suspended / Paused */}
        {suspendedList.length > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-purple-400 px-1">
              <PauseCircle className="w-3.5 h-3.5" />
              <span>已暂停 ({suspendedList.length})</span>
            </div>
            {suspendedList.map((nv) => (
              <button
                key={nv.node.id}
                onClick={() => onJumpToNode(nv.node.id)}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                  selectedNodeId === nv.node.id
                    ? "bg-purple-500/15 border-purple-400/60"
                    : "border-transparent hover:bg-[var(--surface-2)]"
                }`}
              >
                <div className="font-medium text-[var(--text)] truncate flex items-center gap-1">
                  <span className="truncate flex-1">{nv.node.title}</span>
                  {nv.node.progress !== undefined && (
                    <span className="text-[10px] font-mono text-purple-300 shrink-0">
                      {nv.node.progress}%
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-[var(--muted)] truncate mt-0.5">
                  {nv.node.summary ?? nv.node.next_action ?? nv.node.track}
                </div>
              </button>
            ))}
          </section>
        )}

        {/* Waiting Review */}
        {reviewList.length > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-400 px-1">
              <Clock className="w-3.5 h-3.5" />
              <span>等待确认 ({reviewList.length})</span>
            </div>
            {reviewList.map((nv) => (
              <button
                key={nv.node.id}
                onClick={() => onJumpToNode(nv.node.id)}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                  selectedNodeId === nv.node.id
                    ? "bg-amber-500/15 border-amber-400/60"
                    : "border-transparent hover:bg-[var(--surface-2)]"
                }`}
              >
                <div className="font-medium text-[var(--text)] truncate">{nv.node.title}</div>
                <div className="text-[10px] text-[var(--muted)] truncate mt-0.5">
                  {nv.node.owner ? `审核方: ${nv.node.owner} · ` : ""}
                  {nv.unlocksCount > 0 ? `确认后解锁 ${nv.unlocksCount} 项` : nv.node.track}
                </div>
              </button>
            ))}
          </section>
        )}

        {/* Ready Frontier */}
        {readyList.length > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-400 px-1">
              <Zap className="w-3.5 h-3.5" />
              <span>可立即推进 ({readyList.length})</span>
            </div>
            {readyList.map((nv) => (
              <button
                key={nv.node.id}
                onClick={() => onJumpToNode(nv.node.id)}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                  selectedNodeId === nv.node.id
                    ? "bg-indigo-500/15 border-indigo-400/60"
                    : "border-transparent hover:bg-[var(--surface-2)]"
                }`}
              >
                <div className="font-medium text-[var(--text)] truncate flex items-center gap-1">
                  <span className="truncate flex-1">{nv.node.title}</span>
                  {nv.unlocksCount > 0 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 shrink-0">
                      +{nv.unlocksCount}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-[var(--muted)] truncate mt-0.5">
                  {nv.onCriticalPath ? "★ 关键路径 · " : ""}
                  {nv.node.track}
                </div>
              </button>
            ))}
          </section>
        )}

        {/* Stop-Points */}
        {stopList.length > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-rose-400 px-1">
              <OctagonAlert className="w-3.5 h-3.5" />
              <span>停点 / 反例警示 ({stopList.length})</span>
            </div>
            {stopList.map((nv) => (
              <button
                key={nv.node.id}
                onClick={() => onJumpToNode(nv.node.id)}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                  selectedNodeId === nv.node.id
                    ? "bg-rose-500/15 border-rose-400/60"
                    : "border-transparent hover:bg-[var(--surface-2)]"
                }`}
              >
                <div className="font-medium text-[var(--text)] truncate">{nv.node.title}</div>
                {nv.node.stop_reason && (
                  <div className="text-[10px] text-rose-400/90 line-clamp-2 mt-0.5">
                    {nv.node.stop_reason}
                  </div>
                )}
              </button>
            ))}
          </section>
        )}
        {/* Ended Directions */}
        {endedList.length > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-teal-400 px-1">
              <Flag className="w-3.5 h-3.5" />
              <span>已结题方向 ({endedList.length})</span>
            </div>
            {endedList.map((nv) => {
              const hasActiveWarn = nv.warnings.some(
                (w) => w.kind === "ended_has_active_downstream",
              );
              return (
                <button
                  key={nv.node.id}
                  onClick={() => onJumpToNode(nv.node.id)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                    selectedNodeId === nv.node.id
                      ? "bg-teal-500/15 border-teal-400/60"
                      : "border-transparent hover:bg-[var(--surface-2)]"
                  }`}
                >
                  <div className="font-medium text-[var(--text)] truncate flex items-center gap-1">
                    <span className="truncate flex-1">{nv.node.title}</span>
                    {hasActiveWarn && (
                      <span
                        className="text-[10px] text-amber-400 shrink-0"
                        title="下游仍有未结束/新延伸节点"
                      >
                        ⚠
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-[var(--muted)] truncate mt-0.5">
                    {nv.node.summary ?? nv.node.track}
                  </div>
                </button>
              );
            })}
          </section>
        )}
      </div>
    </aside>
  );
}
