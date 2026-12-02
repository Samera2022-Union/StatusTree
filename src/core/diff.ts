/**
 * Semantic Progress Diff Engine & Exported HTML Snapshot Extractor.
 *
 * Pure isomorphic TypeScript (zero Node/FS dependencies) shared across:
 * - `st watch <file.html | statustree.yaml>` local monitor client
 * - `st serve` live SSE change feed & canvas highlight
 * - Web UI ChangeFeed drawer & Before/After diff cards
 */

import { formatDepExpr } from "./deps.js";
import type { EvaluatedTree, NodeEvalView } from "./engine.js";
import type { DerivedState, MetricValue, ProgressNode } from "./schema.js";

export type DiffSeverity = "alert" | "milestone" | "update";

export interface FieldChange {
  field: string;
  label: string;
  before?: unknown;
  after?: unknown;
  summary: string;
}

export interface NodeDiffEntry {
  nodeId: string;
  title: string;
  track: string;
  changeType: "added" | "removed" | "modified";
  severity: DiffSeverity;
  beforeState?: DerivedState;
  afterState?: DerivedState;
  fields: FieldChange[];
  headline: string;
}

export interface TreeDiffEvent {
  id: string;
  timestamp: string;
  sourceType: "html" | "yaml";
  beforeRevision?: number;
  afterRevision?: number;
  exportedAt?: string;
  severity: DiffSeverity;
  headline: string;
  nodeChanges: NodeDiffEntry[];
  newlyReadyNodeIds: string[];
  focusMovedTo: string[];
  focusClearedFrom: string[];
  newConflictsCount: number;
  resolvedConflictsCount: number;
  changedNodeIds: string[];
  hasChanges: boolean;
}

export interface ExtractedHtmlPayload {
  evaluated: EvaluatedTree;
  exportedAt?: string;
  packageMode?: string;
}

const STATE_ZH: Record<DerivedState, string> = {
  completed: "已完成",
  ended: "已结题",
  baseline: "全局基线",
  in_progress: "进行中",
  suspended: "已暂停",
  waiting_review: "待确认",
  ready: "可推进",
  blocked: "阻塞",
  stopped: "停点",
  deferred: "搁置",
  invalid: "配置异常",
};

const SEVERITY_RANK: Record<DiffSeverity, number> = {
  update: 1,
  milestone: 2,
  alert: 3,
};

function maxSeverity(a: DiffSeverity, b: DiffSeverity): DiffSeverity {
  return SEVERITY_RANK[b] > SEVERITY_RANK[a] ? b : a;
}

function truncateText(val: string, maxLen = 72): string {
  const clean = val.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function formatStateWithProgress(state: DerivedState, progress?: number): string {
  const label = STATE_ZH[state] ?? state;
  if (
    (state === "in_progress" || state === "baseline" || state === "suspended") &&
    progress !== undefined
  ) {
    return `${label} ${progress}%`;
  }
  return label;
}

/**
 * Safely extract `window.__STATUSTREE_EMBEDDED__` JSON payload from an exported
 * StatusTree HTML file using balanced-brace JSON scanning (handles strings,
 * escapes, LaTeX `$$`, and `<\/script` sequences cleanly).
 */
export function extractEmbeddedPayloadFromHtml(html: string): ExtractedHtmlPayload | null {
  const assignRe = /window\.__STATUSTREE_EMBEDDED__\s*=\s*\{/g;
  let match: RegExpExecArray | null;

  while ((match = assignRe.exec(html)) !== null) {
    const startIdx = match.index + match[0].length - 1;

    let depth = 0;
    let inString = false;
    let escaped = false;
    let endIdx = -1;

    for (let i = startIdx; i < html.length; i++) {
      const ch = html[i]!;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }

    if (endIdx === -1) continue;

    // Unescape `<\/script` back to `</script` inside JSON string literals if needed
    const rawJson = html.slice(startIdx, endIdx + 1).replace(/<\\\/script/gi, "</script");
    try {
      const parsed = JSON.parse(rawJson) as {
        embedded?: boolean;
        evaluated?: EvaluatedTree;
        exportedAt?: string;
        packageMode?: string;
      };
      if (
        parsed &&
        typeof parsed === "object" &&
        parsed.evaluated &&
        parsed.evaluated.doc &&
        parsed.evaluated.nodesById &&
        Array.isArray(parsed.evaluated.orderedNodeIds)
      ) {
        return {
          evaluated: parsed.evaluated,
          exportedAt: parsed.exportedAt,
          packageMode: parsed.packageMode,
        };
      }
    } catch {
      // Try next assignment match if any
    }
  }

  return null;
}

function diffMetrics(
  before?: Record<string, MetricValue>,
  after?: Record<string, MetricValue>,
): FieldChange[] {
  const b = before ?? {};
  const a = after ?? {};
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].sort();
  const changes: FieldChange[] = [];

  for (const k of keys) {
    const bv = b[k];
    const av = a[k];
    if (bv === av) continue;
    if (bv === undefined) {
      changes.push({
        field: `metrics.${k}`,
        label: `指标 ${k}`,
        before: undefined,
        after: av,
        summary: `+ ${k}=${String(av)}`,
      });
    } else if (av === undefined) {
      changes.push({
        field: `metrics.${k}`,
        label: `指标 ${k}`,
        before: bv,
        after: undefined,
        summary: `- ${k} (原 ${String(bv)})`,
      });
    } else {
      changes.push({
        field: `metrics.${k}`,
        label: `指标 ${k}`,
        before: bv,
        after: av,
        summary: `${k}: ${String(bv)} → ${String(av)}`,
      });
    }
  }
  return changes;
}

function diffNodePair(beforeNv: NodeEvalView, afterNv: NodeEvalView): NodeDiffEntry | null {
  const b: ProgressNode = beforeNv.node;
  const a: ProgressNode = afterNv.node;
  const fields: FieldChange[] = [];
  let severity: DiffSeverity = "update";

  // 1. Derived state / stored status change
  if (beforeNv.derivedState !== afterNv.derivedState || b.status !== a.status) {
    const beforeLabel = formatStateWithProgress(beforeNv.derivedState, b.progress);
    const afterLabel = formatStateWithProgress(afterNv.derivedState, a.progress);
    fields.push({
      field: "status",
      label: "状态",
      before: beforeNv.derivedState,
      after: afterNv.derivedState,
      summary: `${beforeLabel} → ${afterLabel}`,
    });
    if (
      afterNv.derivedState === "stopped" ||
      afterNv.derivedState === "waiting_review" ||
      afterNv.derivedState === "invalid"
    ) {
      severity = maxSeverity(severity, "alert");
    } else {
      severity = maxSeverity(severity, "milestone");
    }
  } else if (b.progress !== a.progress) {
    // 2. Progress percentage change (when state itself didn't change)
    fields.push({
      field: "progress",
      label: "进度",
      before: b.progress,
      after: a.progress,
      summary: `${b.progress ?? 0}% → ${a.progress ?? 0}%`,
    });
  }

  // 3. Active focus
  if (Boolean(b.active_focus) !== Boolean(a.active_focus)) {
    fields.push({
      field: "active_focus",
      label: "当前焦点",
      before: Boolean(b.active_focus),
      after: Boolean(a.active_focus),
      summary: a.active_focus ? "设为当前焦点 🎯" : "移出当前焦点",
    });
    severity = maxSeverity(severity, "milestone");
  }

  // 4. Stop reason
  if ((b.stop_reason ?? "") !== (a.stop_reason ?? "")) {
    fields.push({
      field: "stop_reason",
      label: "停点原因",
      before: b.stop_reason,
      after: a.stop_reason,
      summary: a.stop_reason ? truncateText(a.stop_reason) : "(已清除停点原因)",
    });
    if (a.stop_reason) severity = maxSeverity(severity, "alert");
  }

  // 5. Title / Track / Owner / Priority
  if (b.title !== a.title) {
    fields.push({
      field: "title",
      label: "标题",
      before: b.title,
      after: a.title,
      summary: `${truncateText(b.title, 28)} → ${truncateText(a.title, 28)}`,
    });
  }
  if (b.track !== a.track) {
    fields.push({
      field: "track",
      label: "轨道",
      before: b.track,
      after: a.track,
      summary: `${b.track} → ${a.track}`,
    });
  }
  if ((b.owner ?? "") !== (a.owner ?? "")) {
    fields.push({
      field: "owner",
      label: "负责/审核方",
      before: b.owner,
      after: a.owner,
      summary: `${b.owner ?? "无"} → ${a.owner ?? "无"}`,
    });
  }
  if ((b.priority ?? "normal") !== (a.priority ?? "normal")) {
    fields.push({
      field: "priority",
      label: "优先级",
      before: b.priority ?? "normal",
      after: a.priority ?? "normal",
      summary: `${b.priority ?? "normal"} → ${a.priority ?? "normal"}`,
    });
  }
  const beforeTags = b.tags ?? [];
  const afterTags = a.tags ?? [];
  if (JSON.stringify(beforeTags) !== JSON.stringify(afterTags)) {
    const added = afterTags.filter((t) => !beforeTags.includes(t));
    const removed = beforeTags.filter((t) => !afterTags.includes(t));
    const parts: string[] = [];
    if (added.length > 0) parts.push(`+${added.map((t) => `#${t}`).join(" ")}`);
    if (removed.length > 0) parts.push(`-${removed.map((t) => `#${t}`).join(" ")}`);
    fields.push({
      field: "tags",
      label: "标签",
      before: beforeTags,
      after: afterTags,
      summary: parts.join(" · ") || "已更新标签",
    });
  }

  // 6. Summary / Next Action / Human Note
  if ((b.summary ?? "") !== (a.summary ?? "")) {
    fields.push({
      field: "summary",
      label: "结论摘要",
      before: b.summary,
      after: a.summary,
      summary: a.summary ? truncateText(a.summary) : "(已清空摘要)",
    });
  }
  if ((b.next_action ?? "") !== (a.next_action ?? "")) {
    fields.push({
      field: "next_action",
      label: "下一步",
      before: b.next_action,
      after: a.next_action,
      summary: a.next_action ? truncateText(a.next_action) : "(已清空下一步)",
    });
  }
  if ((b.human_note ?? "") !== (a.human_note ?? "")) {
    fields.push({
      field: "human_note",
      label: "人类批注",
      before: b.human_note,
      after: a.human_note,
      summary: a.human_note ? truncateText(a.human_note) : "(已清空批注)",
    });
    if (a.human_note) severity = maxSeverity(severity, "milestone");
  }

  // 7. Metrics
  const metricChanges = diffMetrics(b.metrics, a.metrics);
  fields.push(...metricChanges);

  // 8. Artifacts & Contents
  const bArts = new Set(b.artifacts ?? []);
  const aArts = new Set(a.artifacts ?? []);
  const addedArts = [...aArts].filter((x) => !bArts.has(x));
  const removedArts = [...bArts].filter((x) => !aArts.has(x));
  if (addedArts.length > 0 || removedArts.length > 0) {
    const parts: string[] = [];
    if (addedArts.length > 0) parts.push(`+${addedArts.length} 个文件 (${addedArts.slice(0, 2).join(", ")}${addedArts.length > 2 ? "…" : ""})`);
    if (removedArts.length > 0) parts.push(`-${removedArts.length} 个文件`);
    fields.push({
      field: "artifacts",
      label: "关联产物",
      before: b.artifacts,
      after: a.artifacts,
      summary: parts.join(" · "),
    });
  }

  const bContLen = (b.contents ?? []).length;
  const aContLen = (a.contents ?? []).length;
  if (bContLen !== aContLen || JSON.stringify(b.contents ?? []) !== JSON.stringify(a.contents ?? [])) {
    const delta = aContLen - bContLen;
    fields.push({
      field: "contents",
      label: "绑定内容",
      before: bContLen,
      after: aContLen,
      summary: delta > 0 ? `新增 ${delta} 项绑定内容` : delta < 0 ? `移除 ${Math.abs(delta)} 项绑定内容` : "绑定内容已更新",
    });
  }

  // 9. Reviews
  const bReviews = b.reviews ?? [];
  const aReviews = a.reviews ?? [];
  const bRevIds = new Set(bReviews.map((r) => r.id));
  const addedReviews = aReviews.filter((r) => !bRevIds.has(r.id));
  const newlyResolvedReviews = aReviews.filter((r) => {
    const prev = bReviews.find((br) => br.id === r.id);
    return prev && !prev.resolved && r.resolved;
  });
  if (addedReviews.length > 0) {
    const first = addedReviews[0]!;
    fields.push({
      field: "reviews",
      label: "新增审阅建议",
      after: addedReviews.map((r) => `[${r.author}] ${r.text}`),
      summary: `[${first.author}] ${truncateText(first.text, 56)}${addedReviews.length > 1 ? ` (+${addedReviews.length - 1})` : ""}`,
    });
    severity = maxSeverity(severity, "milestone");
  } else if (newlyResolvedReviews.length > 0) {
    fields.push({
      field: "reviews",
      label: "审阅建议",
      summary: `已采纳/关闭 ${newlyResolvedReviews.length} 条建议`,
    });
  }

  // 10. Dependencies
  const bDepStr = formatDepExpr(b.depends_on);
  const aDepStr = formatDepExpr(a.depends_on);
  if (bDepStr !== aDepStr) {
    fields.push({
      field: "depends_on",
      label: "前置依赖",
      before: bDepStr || "(无)",
      after: aDepStr || "(无)",
      summary: `${bDepStr || "无"} → ${aDepStr || "无"}`,
    });
  }

  if (fields.length === 0) return null;

  const primary = fields[0]!;
  const headline =
    fields.length === 1
      ? `${primary.label}: ${primary.summary}`
      : `${primary.label}: ${primary.summary}（另有 ${fields.length - 1} 处更新）`;

  return {
    nodeId: a.id,
    title: a.title,
    track: a.track,
    changeType: "modified",
    severity,
    beforeState: beforeNv.derivedState,
    afterState: afterNv.derivedState,
    fields,
    headline,
  };
}

/**
 * Compute a structured semantic diff between two `EvaluatedTree` snapshots.
 */
export function diffEvaluatedTrees(
  before: EvaluatedTree,
  after: EvaluatedTree,
  meta: {
    sourceType?: "html" | "yaml";
    exportedAt?: string;
    timestamp?: string;
  } = {},
): TreeDiffEvent {
  const timestamp = meta.timestamp ?? new Date().toISOString();
  const sourceType = meta.sourceType ?? "yaml";

  const nodeChanges: NodeDiffEntry[] = [];
  let overallSeverity: DiffSeverity = "update";

  const beforeIds = new Set(Object.keys(before.nodesById));
  const afterIds = new Set(Object.keys(after.nodesById));

  // Added nodes
  for (const id of after.orderedNodeIds) {
    if (beforeIds.has(id)) continue;
    const nv = after.nodesById[id]!;
    const sev: DiffSeverity =
      nv.derivedState === "stopped" || nv.derivedState === "waiting_review" || nv.derivedState === "invalid"
        ? "alert"
        : "milestone";
    overallSeverity = maxSeverity(overallSeverity, sev);
    nodeChanges.push({
      nodeId: id,
      title: nv.node.title,
      track: nv.node.track,
      changeType: "added",
      severity: sev,
      afterState: nv.derivedState,
      fields: [
        {
          field: "status",
          label: "新增节点",
          after: nv.derivedState,
          summary: `新增（${formatStateWithProgress(nv.derivedState, nv.node.progress)}）`,
        },
      ],
      headline: `新增节点（${formatStateWithProgress(nv.derivedState, nv.node.progress)}）`,
    });
  }

  // Removed nodes
  for (const id of before.orderedNodeIds) {
    if (afterIds.has(id)) continue;
    const nv = before.nodesById[id]!;
    overallSeverity = maxSeverity(overallSeverity, "milestone");
    nodeChanges.push({
      nodeId: id,
      title: nv.node.title,
      track: nv.node.track,
      changeType: "removed",
      severity: "milestone",
      beforeState: nv.derivedState,
      fields: [
        {
          field: "status",
          label: "删除节点",
          before: nv.derivedState,
          summary: `已移除（原状态 ${STATE_ZH[nv.derivedState]}）`,
        },
      ],
      headline: `已移除（原状态 ${STATE_ZH[nv.derivedState]}）`,
    });
  }

  // Modified nodes
  for (const id of after.orderedNodeIds) {
    if (!beforeIds.has(id)) continue;
    const entry = diffNodePair(before.nodesById[id]!, after.nodesById[id]!);
    if (entry) {
      overallSeverity = maxSeverity(overallSeverity, entry.severity);
      nodeChanges.push(entry);
    }
  }

  // Sort changes: alerts first, then milestones, then updates
  nodeChanges.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);

  // Newly unlocked ready frontier nodes (existed before and became ready now)
  const newlyReadyNodeIds = after.stats.readyFrontierIds.filter(
    (id) => beforeIds.has(id) && before.nodesById[id]?.derivedState !== "ready",
  );

  // Focus transitions
  const beforeFocus = new Set(before.stats.activeFocusIds);
  const afterFocus = new Set(after.stats.activeFocusIds);
  const focusMovedTo = [...afterFocus].filter((id) => !beforeFocus.has(id));
  const focusClearedFrom = [...beforeFocus].filter((id) => !afterFocus.has(id));

  // Open conflict delta
  const beforeConflicts = new Set(
    (before.doc.conflicts ?? []).filter((c) => c.status === "open").map((c) => c.id),
  );
  const afterConflicts = new Set(
    (after.doc.conflicts ?? []).filter((c) => c.status === "open").map((c) => c.id),
  );
  const newConflictsCount = [...afterConflicts].filter((id) => !beforeConflicts.has(id)).length;
  const resolvedConflictsCount = [...beforeConflicts].filter((id) => !afterConflicts.has(id)).length;
  if (newConflictsCount > 0) {
    overallSeverity = "alert";
  }

  const hasChanges =
    nodeChanges.length > 0 || newConflictsCount > 0 || resolvedConflictsCount > 0;

  // Build concise 1-line headline
  let headline = "无进展变动";
  if (nodeChanges.length === 1) {
    const only = nodeChanges[0]!;
    headline = `「${only.title}」${only.headline}`;
  } else if (nodeChanges.length > 1) {
    const preview = nodeChanges
      .slice(0, 2)
      .map((c) =>
        c.changeType === "added"
          ? `+${c.title}`
          : c.changeType === "removed"
            ? `-${c.title}`
            : `${c.title}(${c.afterState ? STATE_ZH[c.afterState] : "更新"})`,
      )
      .join("、");
    const extra = nodeChanges.length > 2 ? ` 等 ${nodeChanges.length} 项` : "";
    headline = `${preview}${extra}发生变动`;
  } else if (newConflictsCount > 0) {
    headline = `检测到 ${newConflictsCount} 处新的多 Agent 并发冲突`;
  } else if (resolvedConflictsCount > 0) {
    headline = `已解决 ${resolvedConflictsCount} 处并发冲突`;
  }

  if (newlyReadyNodeIds.length > 0 && hasChanges) {
    headline += ` · 新解锁 ${newlyReadyNodeIds.length} 项`;
  }

  const changedNodeIds = nodeChanges.map((c) => c.nodeId);

  return {
    id: `diff-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp,
    sourceType,
    beforeRevision: before.doc.revision,
    afterRevision: after.doc.revision,
    exportedAt: meta.exportedAt,
    severity: overallSeverity,
    headline,
    nodeChanges,
    newlyReadyNodeIds,
    focusMovedTo,
    focusClearedFrom,
    newConflictsCount,
    resolvedConflictsCount,
    changedNodeIds,
    hasChanges,
  };
}

/**
 * Format a `TreeDiffEvent` for crisp terminal streaming output.
 */
export function formatDiffTerminal(
  event: TreeDiffEvent,
  options: { color?: boolean } = {},
): string {
  const c = options.color !== false;
  const reset = c ? "\x1b[0m" : "";
  const bold = c ? "\x1b[1m" : "";
  const dim = c ? "\x1b[2m" : "";
  const cyan = c ? "\x1b[36m" : "";
  const green = c ? "\x1b[32m" : "";
  const red = c ? "\x1b[31m" : "";
  const yellow = c ? "\x1b[33m" : "";

  const time = event.timestamp.slice(11, 19);
  const sevIcon =
    event.severity === "alert" ? "🔴" : event.severity === "milestone" ? "🟢" : "🔵";
  const sevColor =
    event.severity === "alert" ? red : event.severity === "milestone" ? green : cyan;
  const revTag =
    event.beforeRevision !== undefined &&
    event.afterRevision !== undefined &&
    event.beforeRevision !== event.afterRevision
      ? ` ${dim}(rev #${event.beforeRevision} → #${event.afterRevision})${reset}`
      : "";

  const lines: string[] = [];
  lines.push(
    `${dim}[${time}]${reset} ${sevIcon} ${bold}${sevColor}${event.headline}${reset}${revTag}`,
  );

  for (const nc of event.nodeChanges) {
    const tag =
      nc.changeType === "added"
        ? `${green}+ADD${reset}`
        : nc.changeType === "removed"
          ? `${red}-DEL${reset}`
          : `${cyan}~MOD${reset}`;
    lines.push(`   ${tag} ${bold}${nc.title}${reset} ${dim}(${nc.nodeId} · ${nc.track})${reset}`);
    for (const f of nc.fields) {
      lines.push(`        • ${dim}${f.label}:${reset} ${f.summary}`);
    }
  }

  if (event.newlyReadyNodeIds.length > 0) {
    lines.push(
      `   ${yellow}⚡ 新解锁可推进:${reset} ${event.newlyReadyNodeIds.join(", ")}`,
    );
  }
  if (event.newConflictsCount > 0) {
    lines.push(`   ${red}⚔️ 新增 ${event.newConflictsCount} 处并发冲突${reset}`);
  }

  return lines.join("\n");
}

/**
 * Format a `TreeDiffEvent` for native OS desktop notifications.
 */
export function formatDiffNotification(
  projectName: string,
  event: TreeDiffEvent,
): { title: string; body: string; urgency: "critical" | "normal" | "low" } {
  const icon =
    event.severity === "alert" ? "⚠️" : event.severity === "milestone" ? "✨" : "🔔";
  const title = `${icon} StatusTree · ${projectName}`;

  const bodyLines: string[] = [event.headline];
  for (const nc of event.nodeChanges.slice(0, 3)) {
    const details = nc.fields
      .slice(0, 2)
      .map((f) => `${f.label}: ${f.summary}`)
      .join(" | ");
    if (event.nodeChanges.length > 1 || nc.fields.length > 1) {
      bodyLines.push(`• ${nc.title} — ${details}`);
    }
  }
  if (event.nodeChanges.length > 3) {
    bodyLines.push(`… 其余 ${event.nodeChanges.length - 3} 项变动`);
  }

  const urgency: "critical" | "normal" | "low" =
    event.severity === "alert" ? "critical" : event.severity === "milestone" ? "normal" : "low";

  return {
    title,
    body: bodyLines.join("\n"),
    urgency,
  };
}
