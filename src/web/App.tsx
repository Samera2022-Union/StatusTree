import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bell,
  Bot,
  Cable,
  Flame,
  GitMerge,
  Github,
  HeartPulse,
  Layers,
  LayoutGrid,
  Moon,
  Network,
  PanelLeft,
  Plus,
  Scissors,
  Search,
  Settings,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import {
  fetchState,
  getMultiHtmlContext,
  isEmbeddedMode,
  patchNode,
  subscribeEvents,
  type NormalizedContentItem,
  type ServerStateResponse,
  type SpliceVisibilityMode,
  type TagMatchMode,
  type TreeDiffEvent,
} from "./api.js";
import {
  TopologyCanvas,
  type LayoutMode,
  type TopologyCanvasHandle,
} from "./components/TopologyCanvas.js";
import { TrackSidebar, type TagDisplayMode } from "./components/TrackSidebar.js";
import { NodeInspector } from "./components/NodeInspector.js";
import { AgentBriefingModal } from "./components/AgentBriefingModal.js";
import { AddNodeModal } from "./components/AddNodeModal.js";
import { ArtifactPreviewModal } from "./components/ArtifactPreviewModal.js";
import { ExportMenu } from "./components/ExportMenu.js";
import { SettingsModal } from "./components/SettingsModal.js";
import { ConflictResolverModal } from "./components/ConflictResolverModal.js";
import { ChangeFeedPanel } from "./components/ChangeFeedPanel.js";
import { resolveSettings } from "../core/conflicts.js";
import {
  computeChapterPartition,
  computeChapterVisibility,
  type SingleHtmlChapterViewState,
} from "../core/chapters.js";
import {
  buildGraphViewModel,
  collectTaskChainNodeIds,
} from "../core/graphView.js";
import { STATUSTREE_GITHUB_URL, STATUSTREE_HOMEPAGE_URL } from "../core/exporters.js";
import type { DerivedState } from "../core/schema.js";

export function App() {
  const [data, setData] = useState<ServerStateResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dark, setDark] = useState(true);
  const [connected, setConnected] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("statustree-sidebar-width"));
      return Number.isFinite(saved) && saved >= 200 && saved <= 520 ? saved : 288;
    } catch {
      return 288;
    }
  });
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("statustree-inspector-width"));
      return Number.isFinite(saved) && saved >= 320 && saved <= 960 ? saved : 440;
    } catch {
      return 440;
    }
  });
  const [resizingPane, setResizingPane] = useState<"left" | "right" | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [tagDisplayMode, setTagDisplayMode] = useState<TagDisplayMode>("highlight");
  const [tagMatchMode, setTagMatchMode] = useState<TagMatchMode>("any");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("swimlane-track");
  const [calmCrossLane, setCalmCrossLane] = useState(true);
  const [healthMode, setHealthMode] = useState(false);
  const [includeSoftEdges, setIncludeSoftEdges] = useState(true);
  const [highlightCriticalPath, setHighlightCriticalPath] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);

  const [showBriefingModal, setShowBriefingModal] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showChangeFeed, setShowChangeFeed] = useState(false);
  const [recentChanges, setRecentChanges] = useState<TreeDiffEvent[]>([]);
  const [unreadChanges, setUnreadChanges] = useState(0);
  const [activeDiffBanner, setActiveDiffBanner] = useState<TreeDiffEvent | null>(null);
  const [highlightedChangeIds, setHighlightedChangeIds] = useState<Set<string>>(() => new Set());
  const seenDiffIdsRef = useRef<Set<string>>(new Set());
  const [conflictModalId, setConflictModalId] = useState<string | null | false>(false);
  const [previewContent, setPreviewContent] = useState<NormalizedContentItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const canvasRef = useRef<TopologyCanvasHandle | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const embedded = isEmbeddedMode();
  const isReadOnly = embedded || Boolean(data?.readOnly);
  const multiHtmlCtx = getMultiHtmlContext();

  // Single-HTML / Live Phased Splice View State
  const [chapterView, setChapterView] = useState<SingleHtmlChapterViewState>(() => {
    if (multiHtmlCtx) {
      if (multiHtmlCtx.currentChapterIndex === "all") {
        return {
          mode: "all",
          activeChapterIndex: 0,
          upstreamVisibility: "visible",
          downstreamVisibility: "visible",
        };
      }
      return {
        mode: "phased",
        activeChapterIndex: multiHtmlCtx.currentChapterIndex,
        upstreamVisibility: "hidden",
        downstreamVisibility: "hidden",
      };
    }
    return {
      mode: "phased",
      activeChapterIndex: 0,
      upstreamVisibility: "dimmed",
      downstreamVisibility: "default",
    };
  });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Apply dark/light class to <html>
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const filterTagIds =
    tagDisplayMode === "filter" && selectedTagIds.length > 0 ? selectedTagIds : null;
  const highlightTagIds =
    tagDisplayMode === "highlight" && selectedTagIds.length > 0 ? selectedTagIds : [];

  const handleToggleTag = useCallback((tagId: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    );
  }, []);

  const handleClearTags = useCallback(() => {
    setSelectedTagIds([]);
  }, []);

  const load = useCallback(async () => {
    try {
      const state = await fetchState({
        trackId: selectedTrackId,
        tagIds: filterTagIds,
        tagMatchMode,
        healthMode,
        includeSoftEdges,
      });
      setData(state);
      if (state.recentChanges && state.recentChanges.length > 0) {
        setRecentChanges(state.recentChanges);
        const latest = state.recentChanges[0]!;
        if (!seenDiffIdsRef.current.has(latest.id)) {
          for (const ch of state.recentChanges) seenDiffIdsRef.current.add(ch.id);
          setActiveDiffBanner(latest);
          setUnreadChanges((n) => Math.max(n, 1));
          if (latest.changedNodeIds.length > 0) {
            setHighlightedChangeIds(new Set(latest.changedNodeIds));
          }
        }
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [selectedTrackId, filterTagIds, tagMatchMode, healthMode, includeSoftEdges]);

  // Keep browser tab title synced with unread change alerts
  useEffect(() => {
    const projectName = data?.evaluated.doc.project.name;
    if (!projectName) return;
    if (unreadChanges > 0) {
      const icon = activeDiffBanner?.severity === "alert" ? "🔴" : "🔔";
      document.title = `${icon} (${unreadChanges}) 新变动 — StatusTree · ${projectName}`;
    } else {
      document.title = `StatusTree — ${projectName}`;
    }
  }, [data?.evaluated.doc.project.name, unreadChanges, activeDiffBanner?.severity]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live SSE reload & semantic diff alerts when statustree.yaml or watched HTML changes
  useEffect(() => {
    return subscribeEvents(
      () => {
        void load();
      },
      (isUp) => setConnected(isUp),
      (diff) => {
        seenDiffIdsRef.current.add(diff.id);
        setRecentChanges((prev) => [diff, ...prev.filter((x) => x.id !== diff.id)].slice(0, 50));
        setUnreadChanges((n) => n + 1);
        setActiveDiffBanner(diff);
        if (diff.changedNodeIds.length > 0) {
          setHighlightedChangeIds(new Set(diff.changedNodeIds));
        }
      },
    );
  }, [load]);

  // Global keyboard shortcuts (Ctrl+F, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape") {
        if (previewContent) setPreviewContent(null);
        else if (showChangeFeed) setShowChangeFeed(false);
        else if (conflictModalId !== false) setConflictModalId(false);
        else if (showSettingsModal) setShowSettingsModal(false);
        else if (showAddModal) setShowAddModal(false);
        else if (showBriefingModal) setShowBriefingModal(false);
        else if (searchFocused) {
          setSearchQuery("");
          searchInputRef.current?.blur();
        } else if (selectedNodeId) {
          setSelectedNodeId(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    previewContent,
    showChangeFeed,
    conflictModalId,
    showSettingsModal,
    showAddModal,
    showBriefingModal,
    searchFocused,
    selectedNodeId,
  ]);

  const searchResults = useMemo(() => {
    if (!data || !searchQuery.trim()) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.evaluated.orderedNodeIds
      .map((id) => data.evaluated.nodesById[id]!)
      .filter(
        (nv) =>
          nv.node.id.toLowerCase().includes(q) ||
          nv.node.title.toLowerCase().includes(q) ||
          (nv.node.summary ?? "").toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [data, searchQuery]);

  const chapterPartition = useMemo(
    () => (data ? computeChapterPartition(data.evaluated) : null),
    [data],
  );

  const chapterVisibility = useMemo(() => {
    if (!chapterPartition) {
      return {
        allowedNodeIds: null as Set<string> | null,
        dimmedNodeIds: new Set<string>(),
        focusNodeIds: [] as string[],
      };
    }
    return computeChapterVisibility(chapterPartition, chapterView);
  }, [chapterPartition, chapterView]);

  const selectedTaskChainIds = useMemo(() => {
    if (!data || !selectedNodeId) return null;
    return collectTaskChainNodeIds(data.evaluated, selectedNodeId, {
      includeSoftEdges,
      chapterPartition,
    });
  }, [data, selectedNodeId, includeSoftEdges, chapterPartition]);

  const effectiveAllowedKey = useMemo(() => {
    if (!data || !chapterPartition?.hasSplicePoints || chapterVisibility.allowedNodeIds === null) {
      return "__all__";
    }
    const merged = new Set(chapterVisibility.allowedNodeIds);
    if (!multiHtmlCtx && selectedTaskChainIds) {
      for (const id of selectedTaskChainIds) {
        merged.add(id);
      }
    }
    if (merged.size >= data.evaluated.orderedNodeIds.length) {
      return "__all__";
    }
    return [...merged].sort().join(",");
  }, [
    data,
    chapterPartition?.hasSplicePoints,
    chapterVisibility.allowedNodeIds,
    multiHtmlCtx,
    selectedTaskChainIds,
  ]);

  const effectiveDimmedNodeIds = useMemo(() => {
    if (!selectedTaskChainIds || chapterVisibility.dimmedNodeIds.size === 0) {
      return chapterVisibility.dimmedNodeIds;
    }
    const next = new Set(chapterVisibility.dimmedNodeIds);
    for (const id of selectedTaskChainIds) {
      next.delete(id);
    }
    return next;
  }, [chapterVisibility.dimmedNodeIds, selectedTaskChainIds]);

  const displayedGraph = useMemo(() => {
    if (!data) return null;
    if (!chapterPartition?.hasSplicePoints || effectiveAllowedKey === "__all__") {
      return data.graph;
    }
    const allowedSet = new Set(effectiveAllowedKey ? effectiveAllowedKey.split(",") : []);
    return buildGraphViewModel(data.evaluated, {
      trackId: selectedTrackId,
      tagIds: filterTagIds,
      tagMatchMode,
      healthMode,
      includeSoftEdges,
      allowedNodeIds: allowedSet,
    });
  }, [
    data,
    chapterPartition?.hasSplicePoints,
    selectedTrackId,
    filterTagIds,
    tagMatchMode,
    healthMode,
    includeSoftEdges,
    effectiveAllowedKey,
  ]);

  const revealNodeChapterIfNeeded = useCallback(
    (nodeId: string) => {
      if (!multiHtmlCtx && chapterPartition?.hasSplicePoints) {
        setChapterView((prev) => {
          if (prev.mode !== "phased") return prev;
          const openedCh = chapterPartition.chapterByAnchorNodeId[nodeId];
          const nodeCh = chapterPartition.chapterIndexByNodeId[nodeId] ?? 0;
          const desiredCh =
            openedCh && prev.activeChapterIndex < openedCh.index
              ? openedCh.index
              : nodeCh;
          const nextUpstream =
            desiredCh > 0 && prev.upstreamVisibility === "hidden"
              ? "dimmed"
              : prev.upstreamVisibility;
          if (
            prev.activeChapterIndex === desiredCh &&
            prev.upstreamVisibility === nextUpstream
          ) {
            return prev;
          }
          return {
            ...prev,
            activeChapterIndex: desiredCh,
            upstreamVisibility: nextUpstream,
          };
        });
      }
    },
    [multiHtmlCtx, chapterPartition],
  );

  const handleSelectNode = useCallback(
    (nodeId: string | null) => {
      setSelectedNodeId(nodeId);
      if (nodeId) {
        revealNodeChapterIfNeeded(nodeId);
      }
    },
    [revealNodeChapterIfNeeded],
  );

  const handleApplySpliceView = useCallback(
    (next: Partial<SingleHtmlChapterViewState>, focusNodes?: string[]) => {
      setChapterView((prev) => ({ ...prev, ...next }));
      if (
        next.activeChapterIndex !== undefined &&
        focusNodes &&
        selectedNodeId &&
        !focusNodes.includes(selectedNodeId)
      ) {
        setSelectedNodeId(null);
      }
      if (focusNodes && focusNodes.length > 0) {
        setTimeout(() => canvasRef.current?.focusChapterNodes(focusNodes), 90);
      }
    },
    [selectedNodeId],
  );

  const handleJumpToNode = useCallback(
    (nodeId: string) => {
      setSelectedNodeId(nodeId);
      setSearchQuery("");
      setSearchFocused(false);
      // If node is hidden by healthMode, disable healthMode so jump succeeds
      if (healthMode) setHealthMode(false);
      revealNodeChapterIfNeeded(nodeId);
      // If node is outside current track filter, switch to all tracks
      const nv = data?.evaluated.nodesById[nodeId];
      if (selectedTrackId && nv && nv.node.track !== selectedTrackId) {
        setSelectedTrackId(null);
      }
      setTimeout(() => canvasRef.current?.focusNode(nodeId), 90);
    },
    [data, healthMode, selectedTrackId, revealNodeChapterIfNeeded],
  );

  const handleQuickToggleComplete = useCallback(
    async (nodeId: string, currentState: DerivedState) => {
      if (isReadOnly) return;
      try {
        const nextStatus =
          currentState === "completed" ||
          currentState === "ended" ||
          currentState === "suspended"
            ? "in_progress"
            : "completed";
        await patchNode(nodeId, { status: nextStatus });
        await load();
        showToast(
          nextStatus === "completed"
            ? `✓ 已标记「${nodeId}」完成`
            : currentState === "suspended"
              ? `▶ 已将「${nodeId}」恢复为进行中`
              : `🔄 已将「${nodeId}」重新打开为进行中`,
        );
      } catch (e) {
        showToast(`操作失败: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [isReadOnly, load, showToast],
  );

  const filterKey = `${selectedTrackId ?? "all"}|${filterTagIds?.join(",") ?? ""}|${tagMatchMode}|${healthMode}|${includeSoftEdges}|${layoutMode}`;
  const openConflicts = useMemo(
    () => (data?.evaluated.doc.conflicts ?? []).filter((c) => c.status === "open"),
    [data],
  );
  const effectiveSettings = useMemo(
    () =>
      data
        ? data.resolvedSettings ?? resolveSettings(data.evaluated.doc)
        : null,
    [data],
  );

  const startPaneResize = useCallback(
    (side: "left" | "right", e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = side === "left" ? sidebarWidth : inspectorWidth;
      setResizingPane(side);
      document.body.style.userSelect = "none";
      document.body.style.cursor = "col-resize";

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const vw = window.innerWidth;
        if (side === "left") {
          const maxLeft = Math.min(520, Math.max(240, vw - (selectedNodeId ? inspectorWidth : 0) - 260));
          const next = Math.round(Math.max(200, Math.min(maxLeft, startWidth + dx)));
          setSidebarWidth(next);
          try {
            localStorage.setItem("statustree-sidebar-width", String(next));
          } catch {
            // ignore
          }
        } else {
          const maxRight = Math.min(960, Math.max(360, vw - (sidebarOpen ? sidebarWidth : 0) - 260));
          const next = Math.round(Math.max(320, Math.min(maxRight, startWidth - dx)));
          setInspectorWidth(next);
          try {
            localStorage.setItem("statustree-inspector-width", String(next));
          } catch {
            // ignore
          }
        }
      };

      const onUp = () => {
        setResizingPane(null);
        document.body.style.userSelect = "";
        document.body.style.cursor = "";
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [sidebarWidth, inspectorWidth, sidebarOpen, selectedNodeId],
  );

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Top Toolbar */}
      <header className="h-12 shrink-0 px-3 border-b border-[var(--border)] bg-[var(--surface)] flex items-center gap-2 z-30">
        <button
          onClick={() => setSidebarOpen((v) => !v)}
          title="切换左侧轨道面板"
          className="p-1.5 rounded-md hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] transition-colors"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        {/* Brand + Project Name */}
        <div className="flex items-center gap-2 min-w-0 shrink">
          <a
            href={STATUSTREE_HOMEPAGE_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="访问 StatusTree 官方网站"
            className="flex items-center gap-2 px-1.5 py-1 -ml-1 rounded-md hover:bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--accent)] transition-colors no-underline shrink-0 group"
          >
            <span className="w-6 h-6 rounded-md bg-[var(--accent)] group-hover:scale-105 transition-transform flex items-center justify-center text-white shrink-0 shadow-sm">
              <Network className="w-3.5 h-3.5" />
            </span>
            <span className="font-bold text-sm tracking-tight shrink-0 whitespace-nowrap">
              StatusTree
            </span>
          </a>
          {data && (
            <>
              <span className="text-[var(--border)] shrink-0">/</span>
              <span
                className="text-xs font-medium text-[var(--text)] truncate max-w-[160px] xl:max-w-[220px]"
                title={data.evaluated.doc.project.name}
              >
                {data.evaluated.doc.project.name}
              </span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono shrink-0 whitespace-nowrap flex items-center gap-1 ${
                  embedded
                    ? "bg-purple-500/15 text-purple-300"
                    : connected
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-amber-500/15 text-amber-400"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    embedded
                      ? "bg-purple-400"
                      : connected
                        ? "bg-emerald-400 animate-pulse"
                        : "bg-amber-400"
                  }`}
                />
                {embedded
                  ? "交互快照"
                  : data.watchMode && data.sourceType === "html"
                    ? connected
                      ? "👁 监视 HTML"
                      : "连接中"
                    : connected
                      ? `Live #${data.evaluated.doc.revision}`
                      : "连接中"}
              </span>
            </>
          )}
        </div>

        {/* Search box */}
        <div className="relative ml-1 w-36 xl:w-48 shrink-0 hidden lg:block">
          <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索节点... (Ctrl+F)"
            className="w-full pl-8 pr-2 py-1 text-xs rounded-md bg-[var(--bg)] border border-[var(--border)] focus:outline-none focus:border-[var(--accent)]"
          />
          {searchFocused && searchResults.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] shadow-xl py-1 z-50">
              {searchResults.map((nv) => (
                <button
                  key={nv.node.id}
                  onMouseDown={() => handleJumpToNode(nv.node.id)}
                  className="w-full text-left px-3 py-1.5 hover:bg-[var(--surface-2)] text-xs flex flex-col"
                >
                  <span className="font-medium truncate">{nv.node.title}</span>
                  <span className="text-[10px] font-mono text-[var(--muted)]">
                    {nv.node.id} · {nv.derivedState}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Controls */}
        <div className="ml-auto flex items-center gap-1.5 shrink-0">
          {/* Layout Rule Picker (Swimlane Bus / Status Lanes / Dagre) */}
          <div className="flex items-center gap-1 px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--bg)] text-xs shrink-0 whitespace-nowrap">
            <LayoutGrid className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <select
              value={layoutMode}
              onChange={(e) => setLayoutMode(e.target.value as LayoutMode)}
              title="切换拓扑分组与排布规则"
              className="bg-transparent text-xs text-[var(--text)] focus:outline-none cursor-pointer"
            >
              <option value="swimlane-track">泳道理线 · 按轨道</option>
              <option value="swimlane-status">状态泳道 · 按进度</option>
              <option value="dagre-lr">紧凑拓扑 · LR</option>
              <option value="dagre-tb">纵向树 · TB</option>
            </select>
          </div>

          <button
            onClick={() => setCalmCrossLane((v) => !v)}
            title="理线降噪：平时淡化跨泳道长线与软关联线，悬停或点击节点时瞬间高亮其因果线束"
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs border whitespace-nowrap shrink-0 transition-colors ${
              calmCrossLane
                ? "bg-indigo-500/15 border-indigo-400/50 text-indigo-300 font-medium"
                : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <Cable className="w-3.5 h-3.5 shrink-0" />
            <span>理线降噪</span>
          </button>

          <button
            onClick={() => setHighlightCriticalPath((v) => !v)}
            title="高亮最长未完成关键路径"
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs border whitespace-nowrap shrink-0 transition-colors ${
              highlightCriticalPath
                ? "bg-yellow-500/15 border-yellow-400/60 text-yellow-300 font-medium"
                : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <Flame className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden 2xl:inline">关键路径</span>
          </button>

          <button
            onClick={() => setIncludeSoftEdges((v) => !v)}
            title="显示/隐藏 启发/派生/证伪 软关联边"
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs border whitespace-nowrap shrink-0 transition-colors ${
              includeSoftEdges
                ? "bg-teal-500/12 border-teal-500/40 text-teal-400"
                : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden 2xl:inline">软关联</span>
          </button>

          <button
            onClick={() => setHealthMode((v) => !v)}
            title="健康诊断视图（仅显示停点、循环、异常或过期告警节点）"
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs border whitespace-nowrap shrink-0 transition-colors ${
              healthMode
                ? "bg-rose-500/15 border-rose-500/60 text-rose-400 font-medium"
                : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <HeartPulse className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden 2xl:inline">健康</span>
          </button>

          <span className="h-4 w-px bg-[var(--border)] mx-0.5 shrink-0" />

          {!isReadOnly && openConflicts.length > 0 && (
            <button
              onClick={() => setConflictModalId(openConflicts[0]!.id)}
              title="存在多 Agent 并发修改冲突，点击打开冲突合并器"
              className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-amber-300 whitespace-nowrap shrink-0 animate-pulse"
            >
              <GitMerge className="w-3.5 h-3.5 shrink-0" />
              <span>{openConflicts.length} 冲突</span>
            </button>
          )}

          {!embedded && (
            <button
              onClick={() => {
                setShowChangeFeed(true);
                setUnreadChanges(0);
              }}
              title="查看实时文件变动与语义进展 Diff 时间线"
              className={`relative flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border whitespace-nowrap shrink-0 transition-colors ${
                unreadChanges > 0
                  ? "bg-cyan-500/18 border-cyan-400/60 text-cyan-200 font-medium"
                  : highlightedChangeIds.size > 0
                    ? "bg-cyan-500/10 border-cyan-500/40 text-cyan-300"
                    : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)] hover:border-[var(--accent)]"
              }`}
            >
              <Bell className="w-3.5 h-3.5 shrink-0" />
              <span>变更动态</span>
              {unreadChanges > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-cyan-400 text-slate-950 font-mono text-[10px] font-bold">
                  {unreadChanges}
                </span>
              )}
            </button>
          )}

          {!isReadOnly && (
            <button
              onClick={() => setShowAddModal(true)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border border-[var(--border)] hover:border-[var(--accent)] text-[var(--text)] whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>新增</span>
            </button>
          )}

          <button
            onClick={() => setShowBriefingModal(true)}
            className="flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium bg-[var(--accent)] hover:opacity-90 text-white whitespace-nowrap shrink-0 transition-opacity shadow-sm"
          >
            <Bot className="w-3.5 h-3.5 shrink-0" />
            <span>Agent 反哺</span>
          </button>

          <ExportMenu
            evaluated={data?.evaluated ?? null}
            layoutMode={layoutMode}
            selectedTrackId={selectedTrackId}
            includeSoftEdges={includeSoftEdges}
            calmCrossLane={calmCrossLane}
            dark={dark}
            defaultPackageMode={effectiveSettings?.export.default_package_mode}
            defaultSpliceExportMode={effectiveSettings?.export.default_splice_export_mode}
            chapterCount={chapterPartition?.hasSplicePoints ? chapterPartition.chapters.length : 1}
            onExportDagrePng={() => canvasRef.current?.exportPngDataUrl() ?? null}
            onToast={showToast}
          />

          {!isReadOnly && (
            <button
              onClick={() => setShowSettingsModal(true)}
              title="设置（默认导出方式、多 Agent 冲突协调者、AI 模型供应商）"
              className="p-1.5 rounded-md border border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors shrink-0"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          )}

          <a
            href={STATUSTREE_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="GitHub: Samera2022-Union/StatusTree"
            className="p-1.5 rounded-md border border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors shrink-0"
          >
            <Github className="w-3.5 h-3.5" />
          </a>

          <button
            onClick={() => setDark((v) => !v)}
            title="切换深/浅色主题"
            className="p-1.5 rounded-md border border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)] transition-colors shrink-0"
          >
            {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {error && (
        <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-300 flex items-center justify-between">
          <span>加载失败：{error}</span>
          <button onClick={() => void load()} className="underline">
            重试
          </button>
        </div>
      )}

      {/* Main 3-Pane Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {sidebarOpen && data && (
          <>
            <TrackSidebar
              evaluated={data.evaluated}
              selectedTrackId={selectedTrackId}
              onSelectTrack={setSelectedTrackId}
              selectedTagIds={selectedTagIds}
              onToggleTag={handleToggleTag}
              onClearTags={handleClearTags}
              tagDisplayMode={tagDisplayMode}
              onChangeTagDisplayMode={setTagDisplayMode}
              tagMatchMode={tagMatchMode}
              onChangeTagMatchMode={setTagMatchMode}
              selectedNodeId={selectedNodeId}
              onJumpToNode={handleJumpToNode}
              width={sidebarWidth}
            />
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整左侧边栏宽度"
              data-testid="sidebar-resize-handle"
              title="左右拖动调整左侧栏宽度（双击恢复默认）"
              onPointerDown={(e) => startPaneResize("left", e)}
              onDoubleClick={() => {
                setSidebarWidth(288);
                try {
                  localStorage.setItem("statustree-sidebar-width", "288");
                } catch {
                  // ignore
                }
              }}
              className={`w-1.5 -ml-[3px] -mr-[3px] z-30 cursor-col-resize shrink-0 relative group transition-colors ${
                resizingPane === "left" ? "bg-[var(--accent)]/70" : "hover:bg-[var(--accent)]/50"
              }`}
            />
          </>
        )}

        <div className="relative flex-1 flex min-w-0 h-full overflow-hidden">
          {/* Floating Phased Splice / Multi-HTML Chapter Navigation Bar */}
          {chapterPartition?.hasSplicePoints && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 w-max max-w-[96%] flex flex-wrap items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[var(--surface)]/95 backdrop-blur border border-cyan-500/35 shadow-xl text-xs">
              <span className="flex items-center gap-1 text-[11px] font-semibold text-cyan-400 px-1 shrink-0">
                <Scissors className="w-3.5 h-3.5" />
                <span>拼接视图</span>
              </span>

              {multiHtmlCtx ? (
                /* Multi-HTML Exported Mode: real page links between index.html / <slug>.html / all.html */
                <div className="flex items-center gap-1">
                  {multiHtmlCtx.pages.map((pg) => {
                    const active = pg.index === multiHtmlCtx.currentChapterIndex;
                    return (
                      <a
                        key={pg.filename}
                        href={`./${pg.filename}`}
                        className={`px-2 py-0.5 rounded-md text-[11px] no-underline transition-colors whitespace-nowrap ${
                          active
                            ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/50 font-semibold"
                            : "text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] border border-transparent"
                        }`}
                      >
                        {pg.index === "all" ? "完整拼接" : `P${pg.index + 1} · ${pg.title.slice(0, 14)}`}
                      </a>
                    );
                  })}
                </div>
              ) : (
                /* Single-HTML & Live Mode: instant in-place reveal + upstream hide/dim/co-show controls */
                <>
                  <div className="flex items-center gap-1">
                    {chapterPartition.chapters.map((ch) => {
                      const active =
                        chapterView.mode === "phased" && chapterView.activeChapterIndex === ch.index;
                      return (
                        <button
                          key={ch.id}
                          onClick={() =>
                            handleApplySpliceView(
                              {
                                mode: "phased",
                                activeChapterIndex: ch.index,
                                downstreamVisibility: "default",
                              },
                              ch.visibleNodeIds,
                            )
                          }
                          title={`${ch.title} (${ch.visibleNodeIds.length} 节点)`}
                          className={`px-2 py-0.5 rounded-md text-[11px] transition-colors whitespace-nowrap border ${
                            active
                              ? "bg-cyan-500/20 text-cyan-200 border-cyan-400/50 font-semibold"
                              : "text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] border-transparent"
                          }`}
                        >
                          P{ch.index + 1} ({ch.ownNodeIds.length})
                        </button>
                      );
                    })}
                    <button
                      onClick={() => handleApplySpliceView({ mode: "all" })}
                      className={`px-2 py-0.5 rounded-md text-[11px] transition-colors whitespace-nowrap border flex items-center gap-1 ${
                        chapterView.mode === "all"
                          ? "bg-[var(--accent)]/20 text-[var(--accent)] border-[var(--accent)]/50 font-semibold"
                          : "text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] border-transparent"
                      }`}
                    >
                      <Layers className="w-3 h-3" />
                      <span>全部同时展示</span>
                    </button>
                  </div>

                  {/* Upstream visibility control when viewing P2+ */}
                  {chapterView.mode === "phased" && chapterView.activeChapterIndex > 0 && (
                    <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                      <span className="h-4 w-px bg-[var(--border)]" />
                      <span className="text-[10px] text-[var(--muted)]">前序旧图:</span>
                      <div className="flex items-center rounded-md bg-[var(--bg)] border border-[var(--border)] p-0.5 text-[10px]">
                        {(
                          [
                            ["hidden", "隐藏旧图"],
                            ["dimmed", "淡化旧图"],
                            ["visible", "同时显示"],
                          ] as Array<[SpliceVisibilityMode, string]>
                        ).map(([vis, lbl]) => (
                          <button
                            key={vis}
                            onClick={() => {
                              const activeCh =
                                chapterPartition.chapters[chapterView.activeChapterIndex];
                              handleApplySpliceView(
                                { upstreamVisibility: vis },
                                vis === "hidden" ? activeCh?.visibleNodeIds : undefined,
                              );
                            }}
                            className={`px-1.5 py-0.5 rounded transition-colors ${
                              chapterView.upstreamVisibility === vis
                                ? "bg-cyan-500/25 text-cyan-200 font-semibold"
                                : "text-[var(--muted)] hover:text-[var(--text)]"
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <TopologyCanvas
            ref={canvasRef}
            graph={displayedGraph}
            evaluated={data?.evaluated ?? null}
            chapterPartition={chapterPartition}
            dark={dark}
            layoutMode={layoutMode}
            calmCrossLane={calmCrossLane}
            includeSoftEdges={includeSoftEdges}
            selectedNodeId={selectedNodeId}
            onSelectNode={handleSelectNode}
            onQuickToggleComplete={handleQuickToggleComplete}
            highlightCriticalPath={highlightCriticalPath}
            highlightTagIds={highlightTagIds}
            tagMatchMode={tagMatchMode}
            dimmedNodeIds={effectiveDimmedNodeIds}
            recentlyChangedNodeIds={highlightedChangeIds}
            filterKey={filterKey}
          />

          {/* Persistent Live Change Alert Card (stays visible until dismissed or inspected) */}
          {activeDiffBanner && !embedded && (
            <div
              data-testid="live-diff-banner"
              className={`absolute bottom-14 right-3 z-30 w-[340px] max-w-[calc(100%-24px)] rounded-xl bg-[var(--surface)]/95 backdrop-blur border shadow-2xl p-3 space-y-2 text-xs ${
                activeDiffBanner.severity === "alert"
                  ? "border-rose-500/60"
                  : activeDiffBanner.severity === "milestone"
                    ? "border-emerald-500/55"
                    : "border-cyan-400/60"
              }`}
            >
              <div className="flex items-start gap-2">
                <span
                  className={`mt-1 w-2 h-2 rounded-full shrink-0 animate-pulse ${
                    activeDiffBanner.severity === "alert"
                      ? "bg-rose-400"
                      : activeDiffBanner.severity === "milestone"
                        ? "bg-emerald-400"
                        : "bg-cyan-400"
                  }`}
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.2 rounded ${
                        activeDiffBanner.severity === "alert"
                          ? "bg-rose-500/20 text-rose-300"
                          : activeDiffBanner.severity === "milestone"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-cyan-500/20 text-cyan-300"
                      }`}
                    >
                      {activeDiffBanner.severity === "alert"
                        ? "进展告警"
                        : activeDiffBanner.severity === "milestone"
                          ? "最新进展变动"
                          : "检测到内容更新"}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--muted)]">
                      {new Date(activeDiffBanner.timestamp).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </span>
                  </div>
                  <div className="font-semibold text-[var(--text)] leading-snug">
                    {activeDiffBanner.headline}
                  </div>
                </div>
                <button
                  onClick={() => {
                    setActiveDiffBanner(null);
                    setUnreadChanges(0);
                  }}
                  title="关闭提醒"
                  className="p-0.5 rounded hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {activeDiffBanner.nodeChanges.length > 0 && (
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {activeDiffBanner.nodeChanges.slice(0, 3).map((nc) => (
                    <button
                      key={`banner-${nc.nodeId}`}
                      disabled={nc.changeType === "removed"}
                      onClick={() => {
                        if (nc.changeType !== "removed") {
                          handleJumpToNode(nc.nodeId);
                          setUnreadChanges(0);
                        }
                      }}
                      className={`w-full text-left px-2 py-1.5 rounded-lg bg-[var(--bg)]/80 border border-[var(--border)] flex items-center gap-1.5 transition-colors ${
                        nc.changeType !== "removed"
                          ? "hover:border-cyan-400/60 cursor-pointer"
                          : "opacity-75 cursor-default"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[var(--text)] truncate">{nc.title}</div>
                        <div className="text-[10px] text-[var(--muted)] truncate">
                          {nc.headline}
                        </div>
                      </div>
                      {nc.changeType !== "removed" && (
                        <ArrowUpRight className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      )}
                    </button>
                  ))}
                  {activeDiffBanner.nodeChanges.length > 3 && (
                    <div className="text-[10px] text-[var(--muted)] px-1">
                      … 还有 {activeDiffBanner.nodeChanges.length - 3} 个变动节点
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <button
                  onClick={() => {
                    setShowChangeFeed(true);
                    setUnreadChanges(0);
                  }}
                  className="text-[11px] font-medium text-cyan-300 hover:underline"
                >
                  查看全部变动记录 ({recentChanges.length})
                </button>
                <button
                  onClick={() => {
                    setActiveDiffBanner(null);
                    setHighlightedChangeIds(new Set());
                    setUnreadChanges(0);
                  }}
                  className="text-[11px] text-[var(--muted)] hover:text-[var(--text)]"
                >
                  知道了
                </button>
              </div>
            </div>
          )}
        </div>

        {data && selectedNodeId && data.evaluated.nodesById[selectedNodeId] && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整右侧边栏宽度"
              data-testid="inspector-resize-handle"
              title="左右拖动调整右侧栏宽度（双击恢复默认）"
              onPointerDown={(e) => startPaneResize("right", e)}
              onDoubleClick={() => {
                setInspectorWidth(440);
                try {
                  localStorage.setItem("statustree-inspector-width", "440");
                } catch {
                  // ignore
                }
              }}
              className={`w-1.5 -ml-[3px] -mr-[3px] z-30 cursor-col-resize shrink-0 relative group transition-colors ${
                resizingPane === "right" ? "bg-[var(--accent)]/70" : "hover:bg-[var(--accent)]/50"
              }`}
            />
            <NodeInspector
              evaluated={data.evaluated}
              nodeId={selectedNodeId}
              chapterPartition={chapterPartition}
              chapterView={chapterView}
              multiHtmlCtx={multiHtmlCtx}
              onApplySpliceView={handleApplySpliceView}
              onClose={() => setSelectedNodeId(null)}
              onJumpToNode={handleJumpToNode}
              onPreviewContent={(item) => setPreviewContent(item)}
              onOpenConflict={(conflictId) => setConflictModalId(conflictId)}
              onMutated={() => void load()}
              onToast={showToast}
              readOnlyMode={Boolean(data.readOnly)}
              width={inspectorWidth}
            />
          </>
        )}

        {/* Toast Notification */}
        {toast && (
          <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[var(--surface)] border border-[var(--accent)]/60 shadow-2xl text-xs font-medium text-[var(--text)]">
            {toast}
          </div>
        )}
      </div>

      {/* Modals */}
      {showBriefingModal && data && (
        <AgentBriefingModal
          evaluated={data.evaluated}
          filePath={data.filePath}
          selectedNodeId={selectedNodeId}
          mermaid={data.mermaid}
          onClose={() => setShowBriefingModal(false)}
          onToast={showToast}
        />
      )}

      {showAddModal && data && (
        <AddNodeModal
          evaluated={data.evaluated}
          defaultTrackId={selectedTrackId}
          onClose={() => setShowAddModal(false)}
          onCreated={(newId) => {
            setShowAddModal(false);
            void load().then(() => handleJumpToNode(newId));
          }}
          onToast={showToast}
        />
      )}

      {previewContent && (
        <ArtifactPreviewModal
          item={previewContent}
          onClose={() => setPreviewContent(null)}
        />
      )}

      {showSettingsModal && effectiveSettings && (
        <SettingsModal
          initialSettings={effectiveSettings}
          initialSecretStatus={data?.providerSecretStatus}
          onClose={() => setShowSettingsModal(false)}
          onSaved={() => void load()}
          onToast={showToast}
        />
      )}

      {conflictModalId !== false && data && effectiveSettings && (
        <ConflictResolverModal
          evaluated={data.evaluated}
          settings={effectiveSettings}
          initialConflictId={conflictModalId}
          onClose={() => setConflictModalId(false)}
          onResolved={() => void load()}
          onOpenSettings={() => setShowSettingsModal(true)}
          onToast={showToast}
        />
      )}

      {showChangeFeed && (
        <ChangeFeedPanel
          changes={recentChanges}
          watchMode={data?.watchMode}
          sourceType={data?.sourceType}
          filePath={data?.filePath}
          highlightedCount={highlightedChangeIds.size}
          onHighlightNodes={(ids) => {
            setHighlightedChangeIds(new Set(ids));
            setShowChangeFeed(false);
            if (ids[0]) canvasRef.current?.focusNode(ids[0]);
          }}
          onClearHighlight={() => setHighlightedChangeIds(new Set())}
          onJumpToNode={handleJumpToNode}
          onClose={() => setShowChangeFeed(false)}
        />
      )}
    </div>
  );
}
