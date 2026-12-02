import React, { useEffect, useMemo, useState } from "react";
import {
  X,
  Crosshair,
  Copy,
  Check,
  FileText,
  AlertTriangle,
  ArrowUpRight,
  Trash2,
  Plus,
  Bot,
  Save,
  Image as ImageIcon,
  Film,
  Music,
  ExternalLink,
  Maximize2,
  BookOpen,
  MessageSquare,
  SlidersHorizontal,
  CheckCircle2,
  Send,
  Download,
  FileCode2,
  GitMerge,
  Scissors,
  Tag,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import {
  collectNodeContentItems,
  deleteNodeApi,
  deleteOfflineReview,
  fetchArtifactContent,
  fetchBriefing,
  isEmbeddedMode,
  loadOfflineReviews,
  patchNode,
  resolveMediaUrl,
  saveOfflineReview,
  setFocusApi,
  type ContentBinding,
  type ContentPresentation,
  type DisplayMode,
  type EvaluatedTree,
  type MultiHtmlPageContext,
  type NodeStatus,
  type NormalizedContentItem,
  type ReviewComment,
  type SpliceVisibilityMode,
} from "../api.js";
import type { ChapterPartition, SingleHtmlChapterViewState } from "../../core/chapters.js";
import { formatDepExpr } from "../../core/deps.js";
import {
  resolveTagColor,
  resolveTagLabel,
  type DerivedState,
} from "../../core/schema.js";
import { MarkdownView } from "./MarkdownView.js";

interface NodeInspectorProps {
  evaluated: EvaluatedTree;
  nodeId: string;
  chapterPartition?: ChapterPartition | null;
  chapterView?: SingleHtmlChapterViewState;
  multiHtmlCtx?: MultiHtmlPageContext | null;
  onApplySpliceView?: (
    next: Partial<SingleHtmlChapterViewState>,
    focusNodes?: string[],
  ) => void;
  onClose: () => void;
  onJumpToNode: (id: string) => void;
  onPreviewContent: (item: NormalizedContentItem) => void;
  onOpenConflict?: (conflictId: string) => void;
  onMutated: () => void;
  onToast: (msg: string) => void;
  readOnlyMode?: boolean;
  width?: number;
}

type InspectorTab = "view" | "review" | "agent";

const STATUS_OPTIONS: Array<{ value: NodeStatus; label: string; color: string }> = [
  { value: "planned", label: "计划", color: "border-indigo-500/50 text-indigo-400" },
  { value: "in_progress", label: "进行中", color: "border-sky-500/50 text-sky-400" },
  { value: "baseline", label: "⭐ 全局基线", color: "border-yellow-400/70 text-yellow-300" },
  { value: "suspended", label: "已暂停", color: "border-purple-500/50 text-purple-400" },
  { value: "waiting_review", label: "待确认", color: "border-amber-500/50 text-amber-400" },
  { value: "completed", label: "已完成", color: "border-emerald-500/50 text-emerald-400" },
  { value: "ended", label: "已结题", color: "border-teal-500/50 text-teal-400" },
  { value: "stopped", label: "停点", color: "border-rose-500/50 text-rose-400" },
  { value: "deferred", label: "搁置", color: "border-slate-500/50 text-slate-400" },
];

const DERIVED_PILL: Record<DerivedState, { label: string; cls: string }> = {
  completed: { label: "✓ 已完成", cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/35" },
  ended: { label: "🏁 已结题", cls: "bg-teal-500/15 text-teal-400 border-teal-500/35" },
  baseline: { label: "⭐ 全局基线", cls: "bg-yellow-500/20 text-yellow-300 border-yellow-400/60" },
  in_progress: { label: "● 进行中", cls: "bg-sky-500/15 text-sky-400 border-sky-500/35" },
  suspended: { label: "⏸ 已暂停", cls: "bg-purple-500/15 text-purple-400 border-purple-500/35" },
  waiting_review: { label: "⏳ 待确认", cls: "bg-amber-500/15 text-amber-400 border-amber-500/35" },
  ready: { label: "⚡ 可推进", cls: "bg-indigo-500/15 text-indigo-400 border-indigo-500/35" },
  blocked: { label: "🔒 阻塞", cls: "bg-slate-500/15 text-slate-300 border-slate-500/35" },
  stopped: { label: "🛑 停点", cls: "bg-rose-500/15 text-rose-400 border-rose-500/35" },
  deferred: { label: "◦ 搁置", cls: "bg-slate-500/10 text-slate-400 border-slate-500/30" },
  invalid: { label: "⚠ 异常", cls: "bg-orange-500/15 text-orange-400 border-orange-500/35" },
};

/**
 * Renders the FULL compiled Markdown file directly inline in the viewer drawer
 * (no cramped inner scroll box — flows naturally with the drawer's main scroll),
 * working transparently across live server, inline HTML, and external `./assets/` bundles.
 */
function InlineMarkdownFileCard({
  item,
  domId,
  onPreview,
}: {
  item: NormalizedContentItem;
  domId: string;
  onPreview: (item: NormalizedContentItem) => void;
}) {
  const [content, setContent] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!item.path) return;
    let alive = true;
    setLoading(true);
    fetchArtifactContent(item.path, item.excerpt)
      .then((res) => {
        if (alive) setContent(res.content);
      })
      .catch(() => {
        if (alive) setContent("");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [item.path, item.excerpt]);

  return (
    <div
      id={domId}
      className="rounded-lg bg-[var(--bg)]/60 border border-[var(--border)] overflow-hidden scroll-mt-3"
    >
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-[var(--border)]/70 bg-[var(--surface-2)]/60">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5 min-w-0 flex-1 text-left"
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
          )}
          <FileText className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <span className="truncate">{item.title}</span>
        </button>
        <button
          onClick={() => onPreview(item)}
          title="全屏阅读完整文档"
          className="text-[11px] text-[var(--accent)] hover:underline flex items-center gap-1 shrink-0"
        >
          <Maximize2 className="w-3 h-3" />
          全屏阅读
        </button>
      </div>
      {!collapsed && (
        <div className="p-3.5">
          {loading ? (
            <div className="py-4 text-center text-[var(--muted)]">正在加载 Markdown 文档...</div>
          ) : content ? (
            <MarkdownView source={content} baseFilePath={item.path} />
          ) : (
            <button
              onClick={() => onPreview(item)}
              className="text-xs text-[var(--accent)] hover:underline"
            >
              点击打开查看完整内容
            </button>
          )}
        </div>
      )}
      {item.caption && (
        <div className="px-3 py-1.5 text-[11px] text-[var(--muted)] border-t border-[var(--border)]/50">
          {item.caption}
        </div>
      )}
    </div>
  );
}

/**
 * Renders bound code / JSON / plain text files directly inline below the soft-link index.
 */
function InlineCodeTextFileCard({
  item,
  domId,
  defaultCollapsed = false,
  onPreview,
}: {
  item: NormalizedContentItem;
  domId: string;
  defaultCollapsed?: boolean;
  onPreview: (item: NormalizedContentItem) => void;
}) {
  const [content, setContent] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  useEffect(() => {
    setCollapsed(defaultCollapsed);
  }, [defaultCollapsed, item.key]);

  useEffect(() => {
    if (!item.path) return;
    let alive = true;
    setLoading(true);
    fetchArtifactContent(item.path, item.excerpt)
      .then((res) => {
        if (alive) setContent(res.content);
      })
      .catch(() => {
        if (alive) setContent("");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [item.path, item.excerpt]);

  return (
    <div
      id={domId}
      className="rounded-lg bg-[var(--bg)]/60 border border-[var(--border)] overflow-hidden scroll-mt-3"
    >
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-[var(--border)]/70 bg-[var(--surface-2)]/60">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5 min-w-0 flex-1 text-left"
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
          )}
          <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="truncate font-mono">{item.title}</span>
        </button>
        <button
          onClick={() => onPreview(item)}
          title="全屏查看源码"
          className="text-[11px] text-[var(--accent)] hover:underline flex items-center gap-1 shrink-0"
        >
          <Maximize2 className="w-3 h-3" />
          全屏
        </button>
      </div>
      {!collapsed && (
        <div className="p-3 max-h-[340px] overflow-auto bg-[var(--bg)]">
          {loading ? (
            <div className="py-3 text-center text-[var(--muted)]">正在加载文件...</div>
          ) : content ? (
            <pre className="text-[11px] font-mono text-[var(--text)]/90 whitespace-pre-wrap break-words leading-relaxed m-0">
              {content}
            </pre>
          ) : (
            <button
              onClick={() => onPreview(item)}
              className="text-xs text-[var(--accent)] hover:underline"
            >
              点击打开查看内容
            </button>
          )}
        </div>
      )}
      {item.caption && (
        <div className="px-3 py-1.5 text-[11px] text-[var(--muted)] border-t border-[var(--border)]/50">
          {item.caption}
        </div>
      )}
    </div>
  );
}

export function NodeInspector({
  evaluated,
  nodeId,
  chapterPartition,
  chapterView,
  multiHtmlCtx,
  onApplySpliceView,
  onClose,
  onJumpToNode,
  onPreviewContent,
  onOpenConflict,
  onMutated,
  onToast,
  readOnlyMode = false,
  width = 440,
}: NodeInspectorProps) {
  const nv = evaluated.nodesById[nodeId];
  const readOnly = isEmbeddedMode() || readOnlyMode;
  const projectId = evaluated.doc.project.id;

  // Strictly separated 3-tab workflow: 1. 展示 (View), 2. 建议 (Review), 3. 编辑/反哺 (Agent)
  const [activeTab, setActiveTab] = useState<InspectorTab>("view");

  // Author edit form states (Tab 3 only)
  const [summary, setSummary] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [stopReason, setStopReason] = useState("");
  const [humanNote, setHumanNote] = useState("");
  const [markdownBody, setMarkdownBody] = useState("");
  const [markdownFile, setMarkdownFile] = useState("");
  const [spliceEnabled, setSpliceEnabled] = useState(false);
  const [spliceTitle, setSpliceTitle] = useState("");
  const [spliceSlug, setSpliceSlug] = useState("");
  const [spliceDefaultVis, setSpliceDefaultVis] = useState<SpliceVisibilityMode>("dimmed");
  const [progress, setProgress] = useState<number>(0);
  const [metricKey, setMetricKey] = useState("");
  const [metricVal, setMetricVal] = useState("");
  const [showAddContent, setShowAddContent] = useState(false);
  const [newContentMode, setNewContentMode] = useState<"file" | "text" | "url">("file");
  const [newContentTitle, setNewContentTitle] = useState("");
  const [newContentValue, setNewContentValue] = useState("");
  const [newContentCaption, setNewContentCaption] = useState("");
  const [saving, setSaving] = useState(false);

  // Reviewer suggestion states (Tab 2)
  const [reviewAuthor, setReviewAuthor] = useState(() => {
    try {
      return localStorage.getItem("statustree-reviewer-name") ?? "";
    } catch {
      return "";
    }
  });
  const [reviewRole, setReviewRole] = useState(() => {
    try {
      return localStorage.getItem("statustree-reviewer-role") ?? "学长/导师";
    } catch {
      return "学长/导师";
    }
  });
  const [reviewText, setReviewText] = useState("");
  const [offlineReviewsMap, setOfflineReviewsMap] = useState<Record<string, ReviewComment[]>>(() =>
    readOnly ? loadOfflineReviews(projectId) : {},
  );

  // Agent briefing preview (for read-only Tab 3 in offline HTML & quick copy)
  const [scopedBriefingMd, setScopedBriefingMd] = useState("");
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [newTagInput, setNewTagInput] = useState("");

  useEffect(() => {
    if (!nv) return;
    setSummary(nv.node.summary ?? "");
    setNextAction(nv.node.next_action ?? "");
    setStopReason(nv.node.stop_reason ?? "");
    setHumanNote(nv.node.human_note ?? "");
    setMarkdownBody(nv.node.markdown ?? "");
    setMarkdownFile(nv.node.markdown_file ?? "");
    setSpliceEnabled(Boolean(nv.node.splice_point?.enabled));
    setSpliceTitle(nv.node.splice_point?.title ?? "");
    setSpliceSlug(nv.node.splice_point?.slug ?? "");
    setSpliceDefaultVis(nv.node.splice_point?.default_downstream_visibility ?? "dimmed");
    setProgress(nv.node.progress ?? (nv.node.status === "completed" ? 100 : 0));
  }, [nodeId, nv?.node.updated_at]);

  // Collect unified bound items
  const contentItems = useMemo(
    () => (nv ? collectNodeContentItems(nv.node.contents, nv.node.artifacts) : []),
    [nv],
  );

  // Unified ordered list of ALL bound items (including primary `markdown` / `markdown_file` first, deduplicated)
  const allBoundItems = useMemo(() => {
    if (!nv) return [];
    const out: NormalizedContentItem[] = [];
    const seenPaths = new Set<string>();

    if (nv.node.markdown?.trim()) {
      out.push({
        key: "node-inline-markdown",
        title: `${nv.node.title}（正文文档）`,
        kind: "markdown",
        text: nv.node.markdown,
      });
    }
    if (nv.node.markdown_file?.trim()) {
      const mf = nv.node.markdown_file.trim();
      seenPaths.add(mf);
      out.push({
        key: `primary-md-file-${mf}`,
        title: mf.split("/").pop() || mf,
        kind: "markdown",
        path: mf,
      });
    }
    for (const item of contentItems) {
      if (item.path && seenPaths.has(item.path)) continue;
      if (item.path) seenPaths.add(item.path);
      out.push(item);
    }
    return out;
  }, [nv, contentItems]);

  // Effective Layer 1 (display_mode) & Layer 2 (content_presentation)
  const displayMode: DisplayMode = nv?.node.display_mode ?? "structured";
  const effectivePresentation: ContentPresentation =
    nv?.node.content_presentation ?? "inline";

  // Load scoped Agent briefing when Tab 3 is open in read-only mode
  useEffect(() => {
    if (activeTab !== "agent" || !readOnly || !nv) return;
    let alive = true;
    fetchBriefing({ node: nodeId, budget: "standard" })
      .then((res) => {
        if (alive) setScopedBriefingMd(res.markdown);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeTab, readOnly, nodeId, nv]);

  if (!nv) return null;

  const track = evaluated.doc.tracks.find((t) => t.id === nv.node.track);
  const upstreamCompletedCount = nv.upstreamClosure.filter(
    (id) => evaluated.nodesById[id]?.derivedState === "completed",
  ).length;
  const pill = DERIVED_PILL[nv.derivedState];

  // Combine persisted reviews + offline localStorage reviews
  const nodeReviews: Array<ReviewComment & { localOnly?: boolean }> = [
    ...(nv.node.reviews ?? []),
    ...(readOnly
      ? (offlineReviewsMap[nodeId] ?? []).map((r) => ({ ...r, localOnly: true }))
      : []),
  ];
  const openReviewCount = nodeReviews.filter((r) => !r.resolved).length;
  const totalOfflineReviewsCount = Object.values(offlineReviewsMap).reduce(
    (sum, list) => sum + list.length,
    0,
  );

  const mdFileCandidates = contentItems.filter((c) => c.kind === "markdown" && c.path);

  const dirty =
    summary !== (nv.node.summary ?? "") ||
    nextAction !== (nv.node.next_action ?? "") ||
    stopReason !== (nv.node.stop_reason ?? "") ||
    humanNote !== (nv.node.human_note ?? "") ||
    markdownBody !== (nv.node.markdown ?? "") ||
    markdownFile !== (nv.node.markdown_file ?? "");

  // ── Handlers ─────────────────────────────────────────────────────────
  async function handlePatch(patch: Record<string, unknown>, toastMsg?: string) {
    if (readOnly) return;
    setSaving(true);
    try {
      const res = await patchNode(nodeId, {
        ...patch,
        base_revision: evaluated.doc.revision,
        actor: "human-web",
      });
      onMutated();
      if (res.outcome === "conflict" && res.conflict) {
        onToast(`⚔️ 检测到多 Agent 并发冲突，已为您打开冲突合并器`);
        onOpenConflict?.(res.conflict.id);
      } else if (res.outcome === "auto_merged") {
        onToast(
          res.aiAutoResolved
            ? "🤖 并发修改已由配置的 AI 模型自动合并"
            : toastMsg
              ? `${toastMsg}（已自动 3-Way 合并）`
              : "已自动 3-Way 无冲突合并",
        );
      } else if (toastMsg) {
        onToast(toastMsg);
      }
    } catch (e) {
      onToast(`操作失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveAuthorFields() {
    await handlePatch(
      {
        summary,
        next_action: nextAction,
        stop_reason: stopReason,
        human_note: humanNote,
        markdown: markdownBody,
        markdown_file: markdownFile,
        progress:
          nv.node.status === "in_progress" ||
          nv.node.status === "baseline" ||
          nv.node.status === "suspended"
            ? progress
            : undefined,
      },
      "已保存并同步至 statustree.yaml",
    );
  }

  async function handleToggleFocus() {
    if (readOnly) return;
    setSaving(true);
    try {
      if (nv.node.active_focus) {
        await patchNode(nodeId, { active_focus: false });
        onToast("已取消当前焦点标记");
      } else {
        await setFocusApi(nodeId, true);
        onToast(`🎯 已将焦点设为「${nv.node.title}」`);
      }
      onMutated();
    } catch (e) {
      onToast(`操作失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmitReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewText.trim()) return;
    const author = reviewAuthor.trim() || "审阅者";
    const role = reviewRole.trim() || undefined;
    try {
      localStorage.setItem("statustree-reviewer-name", author);
      if (role) localStorage.setItem("statustree-reviewer-role", role);
    } catch {
      // ignore
    }

    if (readOnly) {
      const updated = saveOfflineReview(projectId, nodeId, {
        author,
        role,
        text: reviewText.trim(),
      });
      setOfflineReviewsMap(updated);
      setReviewText("");
      onToast("已记录离线建议，审阅完毕后可一键复制或导出发给作者");
      return;
    }

    await handlePatch(
      { addReview: { author, role, text: reviewText.trim() } },
      "已记录建议并写入 statustree.yaml（AI Agent 同步可见）",
    );
    setReviewText("");
  }

  async function handleCopyOfflineReviews() {
    const lines: string[] = [
      `# StatusTree 审阅建议反馈 — ${evaluated.doc.project.name}`,
      "",
    ];
    for (const [nid, list] of Object.entries(offlineReviewsMap)) {
      if (list.length === 0) continue;
      const title = evaluated.nodesById[nid]?.node.title ?? nid;
      lines.push(`## ${title} (\`${nid}\`)`);
      for (const r of list) {
        lines.push(`- **${r.author}**${r.role ? ` (${r.role})` : ""}: ${r.text}`);
      }
      lines.push("");
    }
    await navigator.clipboard.writeText(lines.join("\n"));
    onToast(`已复制全部 ${totalOfflineReviewsCount} 条审阅建议，可直接发给作者`);
  }

  function handleExportOfflineReviewsJson() {
    const payload = {
      project: evaluated.doc.project.id,
      projectName: evaluated.doc.project.name,
      exportedAt: new Date().toISOString(),
      reviewsByNode: offlineReviewsMap,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${projectId}-reviews.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast(`已导出 ${projectId}-reviews.json`);
  }

  async function handleAddMetric(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || !metricKey.trim() || !metricVal.trim()) return;
    await handlePatch(
      { mergeMetrics: { [metricKey.trim()]: metricVal.trim() } },
      "已添加指标",
    );
    setMetricKey("");
    setMetricVal("");
  }

  async function handleRemoveMetric(key: string) {
    if (readOnly || !nv.node.metrics) return;
    const copy = { ...nv.node.metrics };
    delete copy[key];
    await handlePatch({ metrics: copy });
  }

  async function handleAddContentBinding(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || !newContentValue.trim()) return;
    const binding: ContentBinding = {
      title: newContentTitle.trim() || undefined,
      caption: newContentCaption.trim() || undefined,
    };
    if (newContentMode === "file") binding.path = newContentValue.trim();
    else if (newContentMode === "text") {
      binding.kind = "markdown";
      binding.text = newContentValue.trim();
    } else {
      binding.kind = "link";
      binding.url = newContentValue.trim();
    }
    await handlePatch({ addContents: [binding] }, "已绑定内容");
    setNewContentTitle("");
    setNewContentValue("");
    setNewContentCaption("");
    setShowAddContent(false);
  }

  async function handleRemoveContentItem(item: NormalizedContentItem) {
    if (readOnly) return;
    if (item.fromArtifacts && item.path) {
      const nextArts = (nv.node.artifacts ?? []).filter((a) => a !== item.path);
      await handlePatch({ artifacts: nextArts }, "已移除关联文件");
    } else {
      const idx = (nv.node.contents ?? []).findIndex(
        (c, i) => (c.id ?? `content-${i}-${c.path ?? c.url ?? "text"}`) === item.key,
      );
      if (idx >= 0) {
        const nextContents = [...(nv.node.contents ?? [])];
        nextContents.splice(idx, 1);
        await handlePatch({ contents: nextContents }, "已移除绑定内容");
      }
    }
  }

  async function handleCopyScopedContext() {
    try {
      const { markdown } = await fetchBriefing({ node: nodeId, budget: "standard" });
      await navigator.clipboard.writeText(markdown);
      setCopiedPrompt(true);
      onToast(`已复制「${nv.node.id}」定向 Agent 上下文`);
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch (e) {
      onToast(`复制失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function handleDeleteNode() {
    if (readOnly) return;
    if (!window.confirm(`确定删除节点「${nv.node.title}」(${nv.node.id}) 吗？下游依赖引用将自动清理。`)) {
      return;
    }
    try {
      await deleteNodeApi(nodeId, "remove_references");
      onClose();
      onMutated();
      onToast(`已删除节点 ${nodeId}`);
    } catch (e) {
      onToast(`删除失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const metricEntries = Object.entries(nv.node.metrics ?? {});

  const itemAnchorId = (idx: number) => `st-bound-preview-${nodeId}-${idx}`;

  const scrollToBoundPreview = (idx: number) => {
    const el = document.getElementById(itemAnchorId(idx));
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  // Helper: render a soft-link index row at the top of "绑定内容、文段与多媒体"
  // Clicking the row scrolls straight to its rendered content below; right icon opens fullscreen modal.
  const renderSoftLinkRow = (item: NormalizedContentItem, idx: number) => {
    if (item.kind === "link" && item.url) {
      return (
        <a
          key={item.key}
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full text-left px-3 py-2 rounded-lg bg-[var(--surface-2)]/70 hover:bg-[var(--surface-2)] border border-[var(--border)] flex items-center gap-2.5 transition-colors no-underline text-[var(--text)]"
        >
          <ExternalLink className="w-4 h-4 text-sky-400 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium truncate">{item.title}</div>
            {item.caption && (
              <div className="text-[10px] text-[var(--muted)] truncate">{item.caption}</div>
            )}
          </div>
          <ArrowUpRight className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
        </a>
      );
    }

    const Icon =
      item.kind === "image"
        ? ImageIcon
        : item.kind === "video"
          ? Film
          : item.kind === "audio"
            ? Music
            : item.kind === "code"
              ? FileCode2
              : item.text && !item.path
                ? BookOpen
                : FileText;

    const iconColor =
      item.kind === "image"
        ? "text-purple-400"
        : item.kind === "video"
          ? "text-rose-400"
          : item.kind === "audio"
            ? "text-sky-400"
            : item.text && !item.path
              ? "text-amber-400"
              : "text-[var(--accent)]";

    const kindBadge =
      item.kind === "image"
        ? "图片"
        : item.kind === "video"
          ? "视频"
          : item.kind === "audio"
            ? "音频"
            : item.kind === "pdf"
              ? "PDF"
              : item.kind === "markdown"
                ? item.text && !item.path
                  ? "文段"
                  : "MD"
                : item.kind === "code"
                  ? "代码"
                  : "文件";

    return (
      <div
        key={item.key}
        className="w-full rounded-lg bg-[var(--surface-2)]/65 hover:bg-[var(--surface-2)] border border-[var(--border)] hover:border-[var(--accent)]/50 flex items-center transition-colors overflow-hidden"
      >
        <button
          type="button"
          onClick={() => scrollToBoundPreview(idx)}
          title="定位到下方正文 / 媒体展示"
          className="flex-1 min-w-0 text-left px-3 py-2 flex items-center gap-2.5"
        >
          <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium truncate text-[var(--text)]">{item.title}</div>
            {item.caption && (
              <div className="text-[10px] text-[var(--muted)] truncate mt-0.5">{item.caption}</div>
            )}
          </div>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg)] text-[var(--muted)] shrink-0">
            {kindBadge}
          </span>
        </button>
        <button
          type="button"
          onClick={() => onPreviewContent(item)}
          title="全屏弹出查看"
          className="px-2 py-2 border-l border-[var(--border)]/60 text-[var(--muted)] hover:text-[var(--accent)] hover:bg-[var(--surface)]/60 transition-colors shrink-0"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  // Helper: ALWAYS render every bound item's full content directly below the soft-link list
  // (images as images, videos as video players, Markdown files as full compiled Markdown, code/text inline)
  const renderBoundContentBodies = (items: NormalizedContentItem[]) => (
    <div className="space-y-3.5">
      {items.map((item, idx) => {
        const domId = itemAnchorId(idx);

        if (item.kind === "link" && item.url) {
          return (
            <a
              id={domId}
              key={`body-${item.key}`}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="block p-3 rounded-lg bg-[var(--surface-2)]/60 border border-[var(--border)] hover:border-sky-400/50 no-underline space-y-1 scroll-mt-3"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-400">
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{item.title}</span>
              </div>
              <div className="text-[11px] font-mono text-[var(--muted)] truncate">{item.url}</div>
              {item.caption && (
                <div className="text-[11px] text-[var(--muted)]">{item.caption}</div>
              )}
            </a>
          );
        }

        if (item.text && !item.path) {
          return (
            <div
              id={domId}
              key={`body-${item.key}`}
              className="rounded-lg bg-[var(--bg)]/60 border border-[var(--border)] overflow-hidden scroll-mt-3"
            >
              <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-[var(--border)]/70 bg-[var(--surface-2)]/60">
                <span className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5 truncate">
                  <BookOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="truncate">{item.title}</span>
                </span>
                <button
                  onClick={() => onPreviewContent(item)}
                  title="全屏阅读"
                  className="text-[11px] text-[var(--accent)] hover:underline flex items-center gap-1 shrink-0"
                >
                  <Maximize2 className="w-3 h-3" />
                  全屏
                </button>
              </div>
              <div className="p-3.5">
                <MarkdownView source={item.text} />
              </div>
              {item.caption && (
                <div className="px-3 py-1.5 text-[11px] text-[var(--muted)] border-t border-[var(--border)]/50">
                  {item.caption}
                </div>
              )}
            </div>
          );
        }

        if (item.kind === "image" || item.kind === "video" || item.kind === "audio" || item.kind === "pdf") {
          const media = item.path ? resolveMediaUrl(item.path) : { url: item.url ?? null };
          return (
            <div
              id={domId}
              key={`body-${item.key}`}
              className="rounded-lg bg-[var(--surface-2)]/60 border border-[var(--border)] overflow-hidden scroll-mt-3"
            >
              <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-[var(--border)]/60">
                <span className="text-xs font-semibold truncate flex items-center gap-1.5">
                  {item.kind === "image" ? (
                    <ImageIcon className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                  ) : item.kind === "video" ? (
                    <Film className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  ) : item.kind === "audio" ? (
                    <Music className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                  <span className="truncate">{item.title}</span>
                </span>
                <button
                  onClick={() => onPreviewContent(item)}
                  title="全屏查看"
                  className="text-[11px] text-[var(--accent)] hover:underline flex items-center gap-1 shrink-0"
                >
                  <Maximize2 className="w-3 h-3" />
                  全屏
                </button>
              </div>
              {!media.url ? (
                <button
                  onClick={() => onPreviewContent(item)}
                  className="w-full p-3 text-left text-xs text-amber-400"
                >
                  点击查看媒体详情
                </button>
              ) : item.kind === "image" ? (
                <button
                  onClick={() => onPreviewContent(item)}
                  className="block w-full bg-white hover:opacity-95 transition-opacity"
                >
                  <img
                    src={media.url}
                    alt={item.title}
                    loading="lazy"
                    className="w-full h-auto max-h-[460px] object-contain"
                  />
                </button>
              ) : item.kind === "video" ? (
                <div className="bg-black">
                  <video
                    src={media.url}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full max-h-[340px]"
                  />
                </div>
              ) : item.kind === "audio" ? (
                <div className="p-3 bg-[var(--bg)]">
                  <audio src={media.url} controls className="w-full h-8" />
                </div>
              ) : (
                <iframe
                  src={media.url}
                  title={item.title}
                  className="w-full h-[380px] bg-white"
                />
              )}
              {item.caption && (
                <div className="px-3 py-1.5 text-[11px] text-[var(--muted)] border-t border-[var(--border)]/50">
                  {item.caption}
                </div>
              )}
            </div>
          );
        }

        if (item.kind === "markdown" && item.path) {
          return (
            <InlineMarkdownFileCard
              key={`body-${item.key}`}
              domId={domId}
              item={item}
              onPreview={onPreviewContent}
            />
          );
        }

        if (item.path) {
          return (
            <InlineCodeTextFileCard
              key={`body-${item.key}`}
              domId={domId}
              item={item}
              defaultCollapsed={effectivePresentation === "compact"}
              onPreview={onPreviewContent}
            />
          );
        }

        return null;
      })}
    </div>
  );

  return (
    <aside
      style={{ width }}
      className="shrink-0 h-full border-l border-[var(--border)] bg-[var(--surface)] flex flex-col overflow-hidden shadow-2xl z-20"
    >
      {/* Compact Header */}
      <div className="px-4 pt-3.5 pb-2.5 border-b border-[var(--border)] space-y-2">
        <div className="flex items-center gap-2">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: track?.color ?? "var(--accent)" }}
          />
          <span className="text-xs text-[var(--muted)] truncate flex-1">
            {track?.name ?? nv.node.track}
          </span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface-2)] text-[var(--muted)]">
            {nv.node.id}
          </span>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <h2 className="text-base font-bold leading-snug text-[var(--text)]">
          {nv.node.active_focus ? "🎯 " : ""}
          {nv.node.title}
        </h2>

        {/* Calm Read-Only Telemetry Row */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className={`px-2 py-0.5 rounded-full border font-medium ${pill.cls}`}>
            {pill.label}
            {(nv.derivedState === "in_progress" ||
              nv.derivedState === "baseline" ||
              nv.derivedState === "suspended") &&
            nv.node.progress !== undefined
              ? ` ${nv.node.progress}%`
              : ""}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[var(--muted)]">
            L{nv.depth ?? "?"}/{evaluated.stats.maxDepth}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[var(--muted)]">
            上游 {upstreamCompletedCount}/{nv.upstreamClosure.length} · 下游 {nv.downstreamClosure.length}
          </span>
          {nv.onCriticalPath && (
            <span className="px-2 py-0.5 rounded-full bg-yellow-500/15 text-yellow-300 font-medium">
              ★ 关键路径
            </span>
          )}
        </div>

        {/* Colored Tag Pills Row */}
        {nv.effectiveTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {nv.effectiveTags.map((tagId) => {
              const color = resolveTagColor(tagId, evaluated.doc.tag_defs);
              const label = resolveTagLabel(tagId, evaluated.doc.tag_defs);
              const isOwn = (nv.node.tags ?? []).includes(tagId);
              return (
                <span
                  key={tagId}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold text-white shadow-sm"
                  style={{ backgroundColor: color }}
                  title={isOwn ? `节点标签 #${label}` : `继承自轨道的标签 #${label}`}
                >
                  <span>#{label}</span>
                  {!isOwn && <span className="opacity-75 text-[9px]">(轨)</span>}
                </span>
              );
            })}
          </div>
        )}

        {/* Open Conflict Callout Banner (if multiple harnesses collided on this node) */}
        {(() => {
          const nodeConflicts = (evaluated.doc.conflicts ?? []).filter(
            (c) => c.status === "open" && c.node_id === nodeId,
          );
          if (nodeConflicts.length === 0) return null;
          const first = nodeConflicts[0]!;
          return (
            <div className="p-2.5 rounded-lg bg-amber-500/12 border border-amber-400/45 flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 text-amber-300 min-w-0">
                <GitMerge className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  存在 {nodeConflicts.length} 处并发冲突 ({first.current_actor} vs{" "}
                  {first.incoming_actor})
                </span>
              </div>
              {!readOnly && onOpenConflict && (
                <button
                  onClick={() => onOpenConflict(first.id)}
                  className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold shrink-0"
                >
                  合并冲突
                </button>
              )}
            </div>
          );
        })()}
      </div>

      {/* 3-Tab Mode Switcher: 展示 / 建议 / 编辑与反哺 */}
      <div className="px-3 pt-1.5 border-b border-[var(--border)] bg-[var(--surface-2)]/35 grid grid-cols-3 gap-1 text-xs shrink-0">
        <button
          onClick={() => setActiveTab("view")}
          className={`py-2 px-2 rounded-t-md border-b-2 font-medium transition-colors flex items-center justify-center gap-1.5 ${
            activeTab === "view"
              ? "border-[var(--accent)] text-[var(--text)] bg-[var(--surface)]"
              : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>展示</span>
        </button>

        <button
          onClick={() => setActiveTab("review")}
          className={`py-2 px-2 rounded-t-md border-b-2 font-medium transition-colors flex items-center justify-center gap-1.5 ${
            activeTab === "review"
              ? "border-amber-400 text-[var(--text)] bg-[var(--surface)]"
              : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>建议</span>
          {openReviewCount > 0 && (
            <span className="text-[10px] px-1.5 rounded-full bg-amber-500/20 text-amber-300 font-mono">
              {openReviewCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab("agent")}
          className={`py-2 px-2 rounded-t-md border-b-2 font-medium transition-colors flex items-center justify-center gap-1.5 ${
            activeTab === "agent"
              ? "border-sky-400 text-[var(--text)] bg-[var(--surface)]"
              : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
          }`}
        >
          {readOnly ? <Bot className="w-3.5 h-3.5" /> : <SlidersHorizontal className="w-3.5 h-3.5" />}
          <span>{readOnly ? "Agent 上下文" : "编辑 / 反哺"}</span>
        </button>
      </div>

      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* TAB 1: 📖 展示 (Pure Read-Only View — Zero Editable Clutter!)       */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      {activeTab === "view" && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Phased Splice Portal Card (when this node marks a chapter boundary) */}
          {(() => {
            const openedChapter = chapterPartition?.chapterByAnchorNodeId[nodeId];
            if (!openedChapter) return null;
            const parentPage =
              multiHtmlCtx && openedChapter.parentChapterIndex !== null
                ? multiHtmlCtx.pages.find((p) => p.index === openedChapter.parentChapterIndex)
                : undefined;
            const targetPage = multiHtmlCtx?.pages.find((p) => p.index === openedChapter.index);
            const allPage = multiHtmlCtx?.pages.find((p) => p.index === "all");

            return (
              <div className="p-3 rounded-lg bg-cyan-500/10 border border-cyan-400/40 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-cyan-300 flex items-center gap-1.5">
                    <Scissors className="w-3.5 h-3.5 shrink-0" />
                    <span>阶段拼接切分点 → {openedChapter.title}</span>
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 shrink-0">
                    后续 {openedChapter.ownNodeIds.length} 项
                  </span>
                </div>

                {multiHtmlCtx ? (
                  <div className="flex flex-wrap gap-1.5">
                    {targetPage && multiHtmlCtx.currentChapterIndex !== openedChapter.index && (
                      <a
                        href={`./${targetPage.filename}`}
                        className="px-2.5 py-1.5 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold no-underline flex items-center gap-1"
                      >
                        <span>进入新页面 ({targetPage.filename})</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </a>
                    )}
                    {parentPage && multiHtmlCtx.currentChapterIndex === openedChapter.index && (
                      <a
                        href={`./${parentPage.filename}`}
                        className="px-2.5 py-1.5 rounded-md border border-cyan-400/40 text-cyan-200 hover:bg-cyan-500/20 no-underline"
                      >
                        ← 返回上一阶段 ({parentPage.filename})
                      </a>
                    )}
                    {allPage && multiHtmlCtx.currentChapterIndex !== "all" && (
                      <a
                        href={`./${allPage.filename}`}
                        className="px-2.5 py-1.5 rounded-md border border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface-2)] no-underline"
                      >
                        前后同时展示 (all.html)
                      </a>
                    )}
                  </div>
                ) : (
                  onApplySpliceView && (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          onClick={() =>
                            onApplySpliceView(
                              {
                                mode: "phased",
                                activeChapterIndex: openedChapter.index,
                                upstreamVisibility: "hidden",
                                downstreamVisibility: "default",
                              },
                              openedChapter.visibleNodeIds,
                            )
                          }
                          className={`py-1.5 px-2 rounded-md border text-[11px] font-medium transition-colors ${
                            chapterView?.mode === "phased" &&
                            chapterView.activeChapterIndex === openedChapter.index &&
                            chapterView.upstreamVisibility === "hidden"
                              ? "bg-cyan-500 text-slate-950 border-cyan-400"
                              : "bg-[var(--bg)] border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/20"
                          }`}
                        >
                          仅看新图·隐藏旧图
                        </button>
                        <button
                          onClick={() =>
                            onApplySpliceView(
                              {
                                mode: "phased",
                                activeChapterIndex: openedChapter.index,
                                upstreamVisibility: "dimmed",
                                downstreamVisibility: "default",
                              },
                              openedChapter.visibleNodeIds,
                            )
                          }
                          className={`py-1.5 px-2 rounded-md border text-[11px] font-medium transition-colors ${
                            chapterView?.mode === "phased" &&
                            chapterView.activeChapterIndex === openedChapter.index &&
                            chapterView.upstreamVisibility === "dimmed"
                              ? "bg-cyan-500 text-slate-950 border-cyan-400"
                              : "bg-[var(--bg)] border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/20"
                          }`}
                        >
                          聚焦新图·淡化旧图
                        </button>
                        <button
                          onClick={() => onApplySpliceView({ mode: "all" })}
                          className={`py-1.5 px-2 rounded-md border text-[11px] font-medium transition-colors ${
                            chapterView?.mode === "all"
                              ? "bg-[var(--accent)] text-white border-[var(--accent)]"
                              : "bg-[var(--bg)] border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface-2)]"
                          }`}
                        >
                          前后同时展示
                        </button>
                      </div>
                      {chapterView?.mode === "phased" &&
                        chapterView.activeChapterIndex === openedChapter.index &&
                        openedChapter.parentChapterIndex !== null && (
                          <button
                            onClick={() => {
                              const parentCh =
                                chapterPartition?.chapters[openedChapter.parentChapterIndex!];
                              onApplySpliceView(
                                {
                                  mode: "phased",
                                  activeChapterIndex: openedChapter.parentChapterIndex!,
                                  downstreamVisibility: "default",
                                },
                                parentCh?.visibleNodeIds,
                              );
                            }}
                            className="text-[11px] text-cyan-300 hover:underline"
                          >
                            ← 收起后续，返回上一阶段
                          </button>
                        )}
                    </div>
                  )
                )}
              </div>
            );
          })()}

          {/* Blocker / Stop-Point Callouts (read-only) */}
          {nv.blockerSummary && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                当前等待前置完成
              </div>
              <div>{nv.blockerSummary}</div>
            </div>
          )}

          {nv.node.stop_reason && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 space-y-1">
              <div className="font-semibold">🛑 停点 / 约束说明</div>
              <div className="leading-relaxed">{nv.node.stop_reason}</div>
            </div>
          )}

          {(() => {
            const endedWarn = nv.warnings.find(
              (w) => w.kind === "ended_has_active_downstream",
            );
            if (endedWarn && endedWarn.kind === "ended_has_active_downstream") {
              return (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/35 text-amber-300 space-y-1.5">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    已结题状态校验告警：下游仍有未结束 / 新延伸节点
                  </div>
                  <div className="text-[11px] leading-relaxed text-amber-200/90">
                    以下下游节点尚未全部处于 completed / stopped / ended，当前方向不再满足 ended 条件：
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {endedWarn.activeNodeIds.map((nid) => (
                      <button
                        key={nid}
                        onClick={() => onJumpToNode(nid)}
                        className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 font-mono text-[11px] text-amber-200 transition-colors"
                      >
                        {nid}
                      </button>
                    ))}
                  </div>
                </div>
              );
            }
            if (nv.derivedState === "ended") {
              return (
                <div className="p-2.5 rounded-lg bg-teal-500/10 border border-teal-500/35 text-teal-300 text-xs flex items-center gap-2">
                  <span>🏁</span>
                  <span>该课题方向所有下游节点均已安全结项（completed / stopped），无未完成新延伸。</span>
                </div>
              );
            }
            if (nv.derivedState === "baseline") {
              return (
                <div className="p-2.5 rounded-lg bg-yellow-500/15 border border-yellow-400/55 text-yellow-200 text-xs flex items-center gap-2">
                  <span>⭐</span>
                  <span>已晋升为全局基线 / 全局目标工作（独立状态，不自动视作完成）。</span>
                </div>
              );
            }
            return null;
          })()}

          {/* Layer 1: Structured summary/next-action/metrics (shown in structured mode, or metrics-only in markdown mode) */}
          {displayMode === "structured" ? (
            <div className="space-y-4">
              {nv.node.summary && (
                <section className="space-y-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                    进展与结论
                  </div>
                  <div className="p-3 rounded-lg bg-[var(--surface-2)]/50 border border-[var(--border)]/70">
                    <MarkdownView source={nv.node.summary} />
                  </div>
                </section>
              )}

              {nv.node.next_action && (
                <section className="space-y-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                    下一步计划
                  </div>
                  <div className="p-2.5 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-xs text-[var(--text)]/90 leading-relaxed">
                    {nv.node.next_action}
                  </div>
                </section>
              )}

              {metricEntries.length > 0 && (
                <section className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                    定量指标
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {metricEntries.map(([k, v]) => (
                      <div
                        key={k}
                        className="p-2 rounded-lg bg-[var(--surface-2)]/70 border border-[var(--border)]"
                      >
                        <div className="text-[10px] font-mono text-[var(--muted)] truncate">{k}</div>
                        <div className="text-xs font-semibold text-[var(--text)] mt-0.5 break-all">
                          {String(v)}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : (
            metricEntries.length > 0 && (
              <section className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                  核心指标
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {metricEntries.map(([k, v]) => (
                    <div
                      key={k}
                      className="p-2 rounded-lg bg-[var(--surface-2)]/70 border border-[var(--border)]"
                    >
                      <div className="text-[10px] font-mono text-[var(--muted)] truncate">{k}</div>
                      <div className="text-xs font-semibold text-[var(--text)] mt-0.5 break-all">
                        {String(v)}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )
          )}

          {/* Upstream / Downstream Lineage — placed ABOVE bound contents & media! */}
          {(nv.predecessors.length > 0 ||
            nv.successors.length > 0 ||
            nv.softIn.length > 0 ||
            nv.softOut.length > 0) && (
            <section className="pt-3 border-t border-[var(--border)] space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                上下游关联
              </div>
              {nv.predecessors.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-[var(--muted)]">前置:</span>
                  {nv.predecessors.map((pid) => (
                    <button
                      key={pid}
                      onClick={() => onJumpToNode(pid)}
                      className="px-2 py-0.5 rounded bg-[var(--surface-2)] hover:border-[var(--accent)] border border-[var(--border)] text-[11px] flex items-center gap-1"
                    >
                      <span>{evaluated.nodesById[pid]?.node.title ?? pid}</span>
                      <ArrowUpRight className="w-3 h-3 text-[var(--muted)]" />
                    </button>
                  ))}
                </div>
              )}
              {nv.successors.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-[var(--muted)]">后续:</span>
                  {nv.successors.map((sid) => (
                    <button
                      key={sid}
                      onClick={() => onJumpToNode(sid)}
                      className="px-2 py-0.5 rounded bg-[var(--surface-2)] hover:border-[var(--accent)] border border-[var(--border)] text-[11px] flex items-center gap-1"
                    >
                      <span>{evaluated.nodesById[sid]?.node.title ?? sid}</span>
                      <ArrowUpRight className="w-3 h-3 text-[var(--muted)]" />
                    </button>
                  ))}
                </div>
              )}
              {(nv.softIn.length > 0 || nv.softOut.length > 0) && (
                <div className="space-y-1">
                  {nv.softIn.map((e, i) => (
                    <button
                      key={`in-${i}`}
                      onClick={() => onJumpToNode(e.from)}
                      className="w-full text-left px-2 py-1 rounded bg-[var(--surface-2)]/50 hover:bg-[var(--surface-2)] text-[11px] flex items-center gap-1.5"
                    >
                      <span className="text-teal-400 shrink-0">← {e.label ?? e.type}</span>
                      <span className="truncate">{evaluated.nodesById[e.from]?.node.title ?? e.from}</span>
                    </button>
                  ))}
                  {nv.softOut.map((e, i) => (
                    <button
                      key={`out-${i}`}
                      onClick={() => onJumpToNode(e.to)}
                      className="w-full text-left px-2 py-1 rounded bg-[var(--surface-2)]/50 hover:bg-[var(--surface-2)] text-[11px] flex items-center gap-1.5"
                    >
                      <span className="text-purple-400 shrink-0">→ {e.label ?? e.type}</span>
                      <span className="truncate">{evaluated.nodesById[e.to]?.node.title ?? e.to}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* ALWAYS AT THE VERY BOTTOM (below 上下游关联):
              1. Soft-link index of bound contents, passages & media
              2. Full rendered content directly below (images, videos, full compiled Markdown, code) */}
          {allBoundItems.length > 0 && (
            <section className="pt-3 border-t border-[var(--border)] space-y-3 pb-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                绑定内容、文段与多媒体 ({allBoundItems.length})
              </div>

              {/* Soft-link index rows (click to jump smoothly to preview below, or right icon for fullscreen) */}
              <div className="space-y-1.5">
                {allBoundItems.map((item, idx) => renderSoftLinkRow(item, idx))}
              </div>

              {/* Direct rendered content bodies immediately underneath the soft-link rows */}
              <div className="pt-1">
                {renderBoundContentBodies(allBoundItems)}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* TAB 2: 💬 建议 (Reviewer / Advisor Feedback — Live & Offline HTML!) */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      {activeTab === "review" && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Offline Reviewer Export Banner */}
          {readOnly && totalOfflineReviewsCount > 0 && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/35 space-y-2">
              <div className="font-semibold text-amber-300">
                已在本浏览器暂存 {totalOfflineReviewsCount} 条审阅建议
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleCopyOfflineReviews()}
                  className="flex-1 py-1.5 px-2.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-medium flex items-center justify-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" />
                  复制全部建议给作者
                </button>
                <button
                  onClick={handleExportOfflineReviewsJson}
                  className="py-1.5 px-2.5 rounded-md border border-amber-500/40 text-amber-300 hover:bg-amber-500/15 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  .json
                </button>
              </div>
            </div>
          )}

          {/* Author's pinned review note (if any) */}
          {nv.node.human_note && (
            <div className="p-3 rounded-lg bg-sky-500/10 border border-sky-500/30 space-y-1">
              <div className="text-[11px] font-semibold text-sky-400">
                📌 已有审阅决策 / 备注
              </div>
              <div className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-wrap">
                {nv.node.human_note}
              </div>
            </div>
          )}

          {/* Suggestions Thread */}
          <section className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
              本节点建议列表 ({nodeReviews.length})
            </div>

            {nodeReviews.length === 0 ? (
              <div className="p-4 rounded-lg border border-dashed border-[var(--border)] text-center text-[var(--muted)]">
                暂无针对此节点的建议。在下方写下你的修改意见、审阅批复或下一步建议。
              </div>
            ) : (
              <div className="space-y-2">
                {nodeReviews.map((r) => (
                  <div
                    key={r.id}
                    className={`p-3 rounded-lg border space-y-1.5 ${
                      r.resolved
                        ? "bg-[var(--surface-2)]/35 border-[var(--border)] opacity-65"
                        : "bg-[var(--surface-2)]/80 border-[var(--border)]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-[var(--text)]">{r.author}</span>
                      {r.role && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg)] text-[var(--muted)]">
                          {r.role}
                        </span>
                      )}
                      {r.localOnly && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                          本地暂存
                        </span>
                      )}
                      <span className="ml-auto text-[10px] text-[var(--muted)]">
                        {new Date(r.created_at).toLocaleString()}
                      </span>
                    </div>
                    <div
                      className={`text-xs leading-relaxed whitespace-pre-wrap ${
                        r.resolved ? "line-through text-[var(--muted)]" : "text-[var(--text)]"
                      }`}
                    >
                      {r.text}
                    </div>
                    <div className="flex justify-end gap-2 pt-0.5">
                      {!readOnly && (
                        <button
                          onClick={() =>
                            void handlePatch(
                              { toggleReviewResolvedId: r.id },
                              r.resolved ? "已重新打开建议" : "已标记建议为已采纳",
                            )
                          }
                          className="text-[11px] text-emerald-400 hover:underline flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          {r.resolved ? "重新打开" : "标记已处理"}
                        </button>
                      )}
                      {r.localOnly && (
                        <button
                          onClick={() => {
                            setOfflineReviewsMap(deleteOfflineReview(projectId, nodeId, r.id));
                            onToast("已删除暂存建议");
                          }}
                          className="text-[11px] text-rose-400 hover:underline"
                        >
                          删除
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Add Suggestion Form */}
          <form
            onSubmit={handleSubmitReview}
            className="p-3 rounded-lg bg-[var(--surface-2)]/60 border border-[var(--border)] space-y-2.5"
          >
            <div className="text-xs font-semibold text-[var(--text)]">写下你的建议</div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={reviewAuthor}
                onChange={(e) => setReviewAuthor(e.target.value)}
                placeholder="你的称呼（如：赛希 / 张同学）"
                className="rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 text-xs"
              />
              <input
                value={reviewRole}
                onChange={(e) => setReviewRole(e.target.value)}
                placeholder="身份（如：导师 / 学长 / 审阅）"
                className="rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 text-xs"
              />
            </div>
            <textarea
              value={reviewText}
              onChange={(e) => setReviewText(e.target.value)}
              rows={3}
              placeholder="针对本节点的实验设计、指标、参数或下一步写下具体建议..."
              className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-400 resize-y"
            />
            <button
              type="submit"
              disabled={saving || !reviewText.trim()}
              className="w-full py-2 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 font-semibold flex items-center justify-center gap-1.5 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              {readOnly ? "暂存建议（审阅完可一键导出给作者）" : "提交建议（实时同步给作者与 Agent）"}
            </button>
          </form>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* TAB 3: 🤖 编辑 / 反哺 (Author Controls & AI Agent Steering!)        */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      {activeTab === "agent" && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {readOnly ? (
            /* Clean read-only Agent Context tab when opened as exported HTML */
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                  本节点 AI Agent 定向简报
                </span>
                <button
                  onClick={handleCopyScopedContext}
                  className="px-2.5 py-1 rounded-md bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1"
                >
                  {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedPrompt ? "已复制" : "复制给 Agent"}
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] font-mono text-[11px] whitespace-pre-wrap leading-relaxed">
                {scopedBriefingMd || "加载简报中..."}
              </pre>
            </div>
          ) : (
            /* Full Authoring + AI Agent Steering Panel (Live Mode) */
            <>
              {/* Quick Focus + Copy Agent Context + Delete */}
              <div className="flex items-center gap-2">
                <button
                  onClick={handleToggleFocus}
                  disabled={saving}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                    nv.node.active_focus
                      ? "bg-yellow-500/20 border-yellow-400/70 text-yellow-300"
                      : "border-[var(--border)] hover:bg-[var(--surface-2)] text-[var(--text)]"
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  {nv.node.active_focus ? "当前焦点" : "设为焦点"}
                </button>
                <button
                  onClick={handleCopyScopedContext}
                  className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[var(--accent)]/15 hover:bg-[var(--accent)]/25 text-[var(--accent)] border border-[var(--accent)]/35 transition-colors"
                >
                  {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
                  {copiedPrompt ? "已复制定向简报" : "复制此节点 Agent 上下文"}
                </button>
                <button
                  onClick={handleDeleteNode}
                  title="删除节点"
                  className="p-1.5 rounded-md border border-[var(--border)] text-[var(--muted)] hover:text-rose-400 hover:border-rose-500/50 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Status Switcher */}
              <section className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                  进度状态
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {STATUS_OPTIONS.map((opt) => {
                    const active = nv.node.status === opt.value;
                    return (
                      <button
                        key={opt.value}
                        disabled={saving}
                        onClick={() =>
                          void handlePatch(
                            { status: opt.value },
                            `状态已更新为 ${opt.label}`,
                          )
                        }
                        className={`py-1.5 px-2 rounded-md border text-xs font-medium transition-all ${
                          active
                            ? `${opt.color} bg-[var(--surface-2)] ring-1 ring-current`
                            : "border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-2)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                {(nv.node.status === "in_progress" ||
                  nv.node.status === "baseline" ||
                  nv.node.status === "suspended") && (
                  <div className="flex items-center gap-3 pt-1">
                    <span className="text-[var(--muted)] shrink-0">进度 {progress}%</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={progress}
                      onChange={(e) => setProgress(Number(e.target.value))}
                      onMouseUp={() => void handlePatch({ progress })}
                      onTouchEnd={() => void handlePatch({ progress })}
                      className={`flex-1 ${
                        nv.node.status === "suspended"
                          ? "accent-purple-400"
                          : nv.node.status === "baseline"
                            ? "accent-yellow-400"
                            : "accent-sky-400"
                      }`}
                    />
                  </div>
                )}
              </section>

              {/* Tags / Ownership & Sub-Topic Labeling */}
              <section className="p-3 rounded-lg bg-[var(--surface-2)]/55 border border-[var(--border)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text)]">
                    <Tag className="w-3.5 h-3.5 text-sky-400" />
                    <span>课题归属 / 标签 (Tags)</span>
                  </div>
                  {(nv.node.tags?.length ?? 0) > 0 &&
                    (nv.downstreamClosure.length > 0 ||
                      nv.softOut.some((e) => e.type === "spawns")) && (
                      <button
                        disabled={saving}
                        onClick={() =>
                          void handlePatch(
                            {
                              tags: nv.node.tags ?? [],
                              cascadeTagsToDownstream: true,
                            },
                            `已将标签同步至下游子课题节点`,
                          )
                        }
                        className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-[10px] font-medium text-sky-300 transition-colors"
                        title="将本节点的所有标签批量添加到所有下游（depends_on / spawns）子课题节点"
                      >
                        同步到下游子课题
                      </button>
                    )}
                </div>

                {/* Current own tags (removable) */}
                <div className="flex flex-wrap gap-1.5">
                  {(nv.node.tags ?? []).length === 0 ? (
                    <span className="text-[11px] text-[var(--muted)]">
                      暂未打标签（可标记如「我」「学长」「子课题A」以区分交叉线路）
                    </span>
                  ) : (
                    (nv.node.tags ?? []).map((tagId) => {
                      const color = resolveTagColor(tagId, evaluated.doc.tag_defs);
                      const label = resolveTagLabel(tagId, evaluated.doc.tag_defs);
                      return (
                        <span
                          key={tagId}
                          className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full text-[11px] font-semibold text-white"
                          style={{ backgroundColor: color }}
                        >
                          <span>#{label}</span>
                          <button
                            disabled={saving}
                            onClick={() =>
                              void handlePatch(
                                { removeTags: [tagId] },
                                `已移除标签 #${label}`,
                              )
                            }
                            className="p-0.5 rounded-full hover:bg-black/25 transition-colors"
                            title={`移除 #${label}`}
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </span>
                      );
                    })
                  )}
                </div>

                {/* Quick-pick existing project tags */}
                {evaluated.stats.tagSummary.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] text-[var(--muted)]">快速选择已有标签：</div>
                    <div className="flex flex-wrap gap-1">
                      {evaluated.stats.tagSummary.map((t) => {
                        const hasTag = (nv.node.tags ?? []).includes(t.id);
                        return (
                          <button
                            key={t.id}
                            disabled={saving}
                            onClick={() =>
                              void handlePatch(
                                hasTag ? { removeTags: [t.id] } : { addTags: [t.id] },
                                hasTag ? `已移除标签 #${t.label}` : `已添加标签 #${t.label}`,
                              )
                            }
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] border transition-colors ${
                              hasTag
                                ? "opacity-50 border-[var(--border)] text-[var(--muted)]"
                                : "border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--accent)]"
                            }`}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{ backgroundColor: t.color }}
                            />
                            <span>
                              {hasTag ? "✓ " : "+ "}
                              {t.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Add new tag input */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parts = newTagInput
                      .split(/[,，\s]+/)
                      .map((s) => s.trim())
                      .filter(Boolean);
                    if (parts.length === 0) return;
                    setNewTagInput("");
                    void handlePatch(
                      { addTags: parts },
                      `已添加标签 ${parts.map((p) => `#${p}`).join(" ")}`,
                    );
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    placeholder="输入新标签（如 我、学长、子课题B，逗号分隔）"
                    className="flex-1 px-2.5 py-1.5 rounded-md bg-[var(--bg)] border border-[var(--border)] text-xs focus:outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="submit"
                    disabled={saving || !newTagInput.trim()}
                    className="px-2.5 py-1.5 rounded-md bg-[var(--accent)] hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-medium inline-flex items-center gap-1 shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    添加
                  </button>
                </form>
              </section>

              {/* Layer 1 & Layer 2 Presentation Controls (Author chooses how viewers see Tab 1!) */}
              <section className="p-3 rounded-lg bg-[var(--surface-2)]/55 border border-[var(--border)] space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text)]">
                  展示方式设定（控制「展示」页呈现效果）
                </div>

                <div className="space-y-1">
                  <div className="text-[10px] text-[var(--muted)]">第一层：节点格式</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() =>
                        void handlePatch({ display_mode: "structured" }, "已切换为结构化卡片展示")
                      }
                      className={`py-1.5 px-2 rounded-md border text-xs ${
                        displayMode === "structured"
                          ? "bg-[var(--accent)]/18 border-[var(--accent)] text-[var(--text)] font-medium"
                          : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      结构化节点状态
                    </button>
                    <button
                      onClick={() =>
                        void handlePatch({ display_mode: "markdown" }, "已切换为自由 Markdown 展示")
                      }
                      className={`py-1.5 px-2 rounded-md border text-xs ${
                        displayMode === "markdown"
                          ? "bg-[var(--accent)]/18 border-[var(--accent)] text-[var(--text)] font-medium"
                          : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      自由 Markdown 文档
                    </button>
                  </div>
                </div>

                {displayMode === "markdown" && (
                  <div className="space-y-1.5 pt-1">
                    <label className="block space-y-1">
                      <span className="text-[10px] text-[var(--muted)]">
                        绑定主 Markdown 文件（或留空使用下方内联正文）
                      </span>
                      <div className="flex gap-1.5">
                        <input
                          value={markdownFile}
                          onChange={(e) => setMarkdownFile(e.target.value)}
                          placeholder="例如 work/reports/xxx_report.md"
                          className="flex-1 rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs font-mono"
                        />
                        {mdFileCandidates.length > 0 && (
                          <select
                            value=""
                            onChange={(e) => {
                              if (e.target.value) setMarkdownFile(e.target.value);
                            }}
                            className="w-24 rounded bg-[var(--bg)] border border-[var(--border)] px-1.5 py-1 text-[11px]"
                          >
                            <option value="">选择已有</option>
                            {mdFileCandidates.map((c) => (
                              <option key={c.key} value={c.path}>
                                {c.title}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10px] text-[var(--muted)]">
                        或直接填写内联 Markdown 正文（优先级高于文件）
                      </span>
                      <textarea
                        value={markdownBody}
                        onChange={(e) => setMarkdownBody(e.target.value)}
                        rows={3}
                        placeholder="# 标题\n自由编写 Markdown 报告、表格或公式..."
                        className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs font-mono"
                      />
                    </label>
                  </div>
                )}

                <div className="space-y-1">
                  <div className="text-[10px] text-[var(--muted)]">
                    第二层：长代码/JSON 默认状态（MD / 图片 / 视频始终在最下方直出）
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() =>
                        void handlePatch(
                          { content_presentation: "inline" },
                          "全部绑定内容（含代码与 JSON）均默认展开",
                        )
                      }
                      className={`py-1.5 px-2 rounded-md border text-xs ${
                        effectivePresentation === "inline"
                          ? "bg-emerald-500/15 border-emerald-400/60 text-emerald-300 font-medium"
                          : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      含代码全部展开
                    </button>
                    <button
                      onClick={() =>
                        void handlePatch(
                          { content_presentation: "compact" },
                          "MD 与图片/视频直出，长代码/JSON 默认折叠",
                        )
                      }
                      className={`py-1.5 px-2 rounded-md border text-xs ${
                        effectivePresentation === "compact"
                          ? "bg-emerald-500/15 border-emerald-400/60 text-emerald-300 font-medium"
                          : "border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      长代码默认折叠
                    </button>
                  </div>
                </div>
              </section>

              {/* Phased Splice Point Configuration (Stage Split / Multi-HTML Portal) */}
              <section className="p-3 rounded-lg bg-cyan-500/8 border border-cyan-500/30 space-y-2.5">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-[11px] font-semibold text-cyan-300 flex items-center gap-1.5">
                    <Scissors className="w-3.5 h-3.5" />
                    设为阶段切分 / 拼接点 (splice_point)
                  </span>
                  <input
                    type="checkbox"
                    checked={spliceEnabled}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setSpliceEnabled(checked);
                      if (!checked) {
                        void handlePatch({ splice_point: null }, "已取消此节点的阶段切分点标记");
                      } else {
                        void handlePatch(
                          {
                            splice_point: {
                              enabled: true,
                              title: spliceTitle.trim() || `新阶段：${nv.node.title}`,
                              slug: spliceSlug.trim() || undefined,
                              default_downstream_visibility: spliceDefaultVis,
                            },
                          },
                          "已将该节点设为阶段切分/拼接点",
                        );
                      }
                    }}
                    className="w-4 h-4 accent-cyan-400 cursor-pointer"
                  />
                </label>

                {spliceEnabled && (
                  <div className="space-y-2 pt-1 border-t border-cyan-500/20">
                    <label className="block space-y-1">
                      <span className="text-[10px] text-[var(--muted)]">后续新阶段名称</span>
                      <input
                        value={spliceTitle}
                        onChange={(e) => setSpliceTitle(e.target.value)}
                        placeholder={`例如：第二阶段：${nv.node.title} 之后`}
                        className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[10px] text-[var(--muted)]">
                          多 HTML 文件名 (slug)
                        </span>
                        <input
                          value={spliceSlug}
                          onChange={(e) => setSpliceSlug(e.target.value)}
                          placeholder="如 phase2-sandbox"
                          className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs font-mono"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] text-[var(--muted)]">
                          单 HTML 默认后续状态
                        </span>
                        <select
                          value={spliceDefaultVis}
                          onChange={(e) =>
                            setSpliceDefaultVis(e.target.value as SpliceVisibilityMode)
                          }
                          className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs"
                        >
                          <option value="dimmed">默认淡化后续</option>
                          <option value="hidden">默认隐藏后续</option>
                          <option value="visible">默认完整显示</option>
                        </select>
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handlePatch(
                          {
                            splice_point: {
                              enabled: true,
                              title: spliceTitle.trim() || undefined,
                              slug: spliceSlug.trim() || undefined,
                              default_downstream_visibility: spliceDefaultVis,
                            },
                          },
                          "已更新阶段切分点配置",
                        )
                      }
                      className="w-full py-1.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 font-medium"
                    >
                      保存切分点配置
                    </button>
                  </div>
                )}
              </section>

              {/* Human -> AI Agent Steering Box */}
              <section className="space-y-2.5 p-3 rounded-lg bg-sky-500/8 border border-sky-500/30">
                <div className="text-[11px] font-semibold text-sky-400">
                  🧑 反哺 AI Agent 指令与约束
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] text-[var(--muted)]">
                    审阅决策 / 给 Agent 的直接指令 (human_note)
                  </label>
                  <textarea
                    value={humanNote}
                    onChange={(e) => setHumanNote(e.target.value)}
                    rows={2}
                    placeholder="写给 AI Agent 的明确指令或边界约束（st context 将置顶展示）..."
                    className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 text-xs focus:outline-none focus:border-sky-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] text-[var(--muted)]">
                    下一步具体动作 (next_action)
                  </label>
                  <textarea
                    value={nextAction}
                    onChange={(e) => setNextAction(e.target.value)}
                    rows={2}
                    className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] text-rose-400">
                    停点原因 / 避坑记忆 (stop_reason)
                  </label>
                  <textarea
                    value={stopReason}
                    onChange={(e) => setStopReason(e.target.value)}
                    rows={2}
                    className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 text-xs"
                  />
                </div>
              </section>

              {/* Summary & Save */}
              <section className="space-y-2">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-[var(--muted)]">
                    节点结论摘要 (summary)
                  </span>
                  <textarea
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    rows={3}
                    className="w-full rounded-md bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 text-xs"
                  />
                </label>

                {dirty && (
                  <button
                    onClick={() => void handleSaveAuthorFields()}
                    disabled={saving}
                    className="w-full py-2 rounded-md bg-[var(--accent)] hover:opacity-90 text-white font-medium flex items-center justify-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" />
                    保存全部文本与展示配置
                  </button>
                )}
              </section>

              {/* Metrics Editor */}
              <section className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                  管理定量指标 ({metricEntries.length})
                </div>
                {metricEntries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {metricEntries.map(([k, v]) => (
                      <span
                        key={k}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-[var(--surface-2)] border border-[var(--border)] text-[11px]"
                      >
                        <span className="font-mono text-[var(--muted)]">{k}=</span>
                        <span className="font-semibold">{String(v)}</span>
                        <button
                          onClick={() => void handleRemoveMetric(k)}
                          className="text-[var(--muted)] hover:text-rose-400"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <form onSubmit={handleAddMetric} className="flex items-center gap-1.5">
                  <input
                    value={metricKey}
                    onChange={(e) => setMetricKey(e.target.value)}
                    placeholder="指标名"
                    className="w-24 rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs"
                  />
                  <input
                    value={metricVal}
                    onChange={(e) => setMetricVal(e.target.value)}
                    placeholder="数值"
                    className="flex-1 rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs"
                  />
                  <button
                    type="submit"
                    className="p-1.5 rounded bg-[var(--surface-2)] border border-[var(--border)] hover:border-[var(--accent)]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </form>
              </section>

              {/* Content Bindings Manager */}
              <section className="space-y-2 pb-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                    管理绑定内容 ({contentItems.length})
                  </span>
                  <button
                    onClick={() => setShowAddContent((v) => !v)}
                    className="text-[11px] text-[var(--accent)] hover:underline flex items-center gap-0.5"
                  >
                    <Plus className="w-3 h-3" />
                    新增绑定
                  </button>
                </div>

                {showAddContent && (
                  <form
                    onSubmit={handleAddContentBinding}
                    className="p-2.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] space-y-2"
                  >
                    <div className="flex items-center gap-1">
                      {(
                        [
                          ["file", "文件/图/视频"],
                          ["text", "内联文段"],
                          ["url", "外部链接"],
                        ] as const
                      ).map(([m, lbl]) => (
                        <button
                          type="button"
                          key={m}
                          onClick={() => setNewContentMode(m)}
                          className={`px-2 py-0.5 rounded text-[11px] border ${
                            newContentMode === m
                              ? "bg-[var(--accent)]/20 border-[var(--accent)] text-[var(--accent)]"
                              : "border-[var(--border)] text-[var(--muted)]"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <input
                      value={newContentTitle}
                      onChange={(e) => setNewContentTitle(e.target.value)}
                      placeholder="标题（可选）"
                      className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs"
                    />
                    {newContentMode === "text" ? (
                      <textarea
                        value={newContentValue}
                        onChange={(e) => setNewContentValue(e.target.value)}
                        rows={3}
                        placeholder="输入文段 / Markdown 内容..."
                        className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs"
                      />
                    ) : (
                      <input
                        value={newContentValue}
                        onChange={(e) => setNewContentValue(e.target.value)}
                        placeholder={
                          newContentMode === "file"
                            ? "相对路径，如 figures/plot.png 或 clips/demo.mp4"
                            : "https://..."
                        }
                        className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs font-mono"
                      />
                    )}
                    <input
                      value={newContentCaption}
                      onChange={(e) => setNewContentCaption(e.target.value)}
                      placeholder="说明（可选）"
                      className="w-full rounded bg-[var(--bg)] border border-[var(--border)] px-2 py-1 text-xs"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowAddContent(false)}
                        className="px-2 py-1 rounded border border-[var(--border)] text-[var(--muted)]"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        disabled={saving}
                        className="px-2.5 py-1 rounded bg-[var(--accent)] text-white font-medium"
                      >
                        添加
                      </button>
                    </div>
                  </form>
                )}

                {contentItems.length > 0 && (
                  <div className="space-y-1">
                    {contentItems.map((item) => (
                      <div
                        key={item.key}
                        className="px-2.5 py-1.5 rounded bg-[var(--surface-2)]/60 border border-[var(--border)] flex items-center gap-2"
                      >
                        <span className="truncate flex-1 text-[11px]">{item.title}</span>
                        <span className="text-[10px] font-mono text-[var(--muted)]">
                          {item.kind}
                        </span>
                        <button
                          onClick={() => void handleRemoveContentItem(item)}
                          title="移除绑定"
                          className="text-[var(--muted)] hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {nv.node.depends_on && (
                  <div className="pt-2 text-[10px] font-mono text-[var(--muted)] border-t border-[var(--border)]">
                    前置表达式: {formatDepExpr(nv.node.depends_on)}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
