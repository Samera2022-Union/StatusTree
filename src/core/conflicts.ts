/**
 * Multi-Agent / Multi-Harness Concurrency, 3-Way Field Merge,
 * Conflict Queue, and Coordinator / AI Provider Settings Engine.
 *
 * Pure TypeScript (zero Node.js fs dependencies) so both CLI/Server/MCP
 * and the Web UI share the exact same presets, defaults, and merge semantics.
 */

import { formatDepExpr, normalizeDepExpr } from "./deps.js";
import { evaluateTree } from "./engine.js";
import { updateNode, type MutationSummary, type UpdateNodePatch } from "./mutations.js";
import {
  parseDepExprInput,
  type AiProviderPresetId,
  type AiProviderProtocol,
  type ConflictAiSuggestion,
  type ConflictFieldDiff,
  type ConflictRecord,
  type ConflictResolutionMode,
  type ContentPresentation,
  type DisplayMode,
  type ExportPackageMode,
  type MetricValue,
  type ProgressNode,
  type SpliceExportMode,
  type StatusTreeDoc,
} from "./schema.js";

export interface ResolvedStatusTreeSettings {
  export: {
    default_package_mode: ExportPackageMode;
    default_splice_export_mode: SpliceExportMode;
    max_inline_file_mb: number;
    default_display_mode: DisplayMode;
    default_content_presentation: ContentPresentation;
  };
  concurrency: {
    auto_merge_non_overlapping: boolean;
    conflict_resolution_mode: ConflictResolutionMode;
    coordinator_harness: string;
    ai_auto_apply: boolean;
  };
  ai_provider: {
    preset: AiProviderPresetId;
    protocol: AiProviderProtocol;
    base_url: string;
    model: string;
    api_key_env: string;
    temperature: number;
  };
}

export interface AiProviderPreset {
  id: AiProviderPresetId;
  name: string;
  protocol: AiProviderProtocol;
  base_url: string;
  model: string;
  api_key_env: string;
  hint: string;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    protocol: "openai_compatible",
    base_url: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    api_key_env: "DEEPSEEK_API_KEY",
    hint: "高性价比中文/代码合并推荐（deepseek-chat / deepseek-reasoner）",
  },
  {
    id: "openai",
    name: "OpenAI",
    protocol: "openai_compatible",
    base_url: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    api_key_env: "OPENAI_API_KEY",
    hint: "标准 OpenAI Chat Completions 接口",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    protocol: "openai_compatible",
    base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    api_key_env: "GEMINI_API_KEY",
    hint: "Gemini OpenAI 兼容端点",
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    protocol: "anthropic",
    base_url: "https://api.anthropic.com",
    model: "claude-sonnet-4-20250514",
    api_key_env: "ANTHROPIC_API_KEY",
    hint: "Anthropic Messages API",
  },
  {
    id: "ollama",
    name: "Ollama (本地模型)",
    protocol: "openai_compatible",
    base_url: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:14b",
    api_key_env: "",
    hint: "完全本地离线运行，无需 API Key",
  },
  {
    id: "custom",
    name: "自定义 OpenAI 兼容",
    protocol: "openai_compatible",
    base_url: "https://api.example.com/v1",
    model: "your-model-id",
    api_key_env: "STATUSTREE_AI_API_KEY",
    hint: "兼容 OpenRouter、SiliconFlow、vLLM、OneAPI 等任意代理",
  },
];

export const KNOWN_HARNESSES = [
  { id: "antigravity", label: "Google Antigravity" },
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "OpenAI Codex CLI" },
  { id: "deepseek-harness", label: "DeepSeek Harness (dsh)" },
  { id: "cursor", label: "Cursor / Windsurf" },
] as const;

export function resolveSettings(doc: StatusTreeDoc): ResolvedStatusTreeSettings {
  const s = doc.settings;
  const presetId: AiProviderPresetId = s?.ai_provider?.preset ?? "deepseek";
  const preset = AI_PROVIDER_PRESETS.find((p) => p.id === presetId) ?? AI_PROVIDER_PRESETS[0]!;

  return {
    export: {
      default_package_mode: s?.export?.default_package_mode ?? "inline",
      default_splice_export_mode: s?.export?.default_splice_export_mode ?? "single_html",
      max_inline_file_mb: s?.export?.max_inline_file_mb ?? 15,
      default_display_mode: s?.export?.default_display_mode ?? "structured",
      default_content_presentation: s?.export?.default_content_presentation ?? "compact",
    },
    concurrency: {
      auto_merge_non_overlapping: s?.concurrency?.auto_merge_non_overlapping ?? true,
      conflict_resolution_mode: s?.concurrency?.conflict_resolution_mode ?? "manual",
      coordinator_harness: s?.concurrency?.coordinator_harness ?? "antigravity",
      ai_auto_apply: s?.concurrency?.ai_auto_apply ?? false,
    },
    ai_provider: {
      preset: presetId,
      protocol: s?.ai_provider?.protocol ?? preset.protocol,
      base_url: s?.ai_provider?.base_url ?? preset.base_url,
      model: s?.ai_provider?.model ?? preset.model,
      api_key_env: s?.ai_provider?.api_key_env ?? preset.api_key_env,
      temperature: s?.ai_provider?.temperature ?? 0.1,
    },
  };
}

export const CONFLICT_FIELD_LABELS: Record<string, string> = {
  title: "标题 (title)",
  track: "所属轨道 (track)",
  kind: "节点类型 (kind)",
  status: "进度状态 (status)",
  progress: "进度百分比 (progress)",
  priority: "优先级 (priority)",
  owner: "审核方 (owner)",
  active_focus: "当前焦点 (active_focus)",
  splice_point: "阶段切分/拼接点 (splice_point)",
  display_mode: "展示模式 (display_mode)",
  content_presentation: "展开策略 (content_presentation)",
  markdown: "内联 Markdown 正文",
  markdown_file: "主 Markdown 文件",
  summary: "进展结论摘要 (summary)",
  next_action: "下一步动作 (next_action)",
  stop_reason: "停点/约束原因 (stop_reason)",
  human_note: "人类审阅批注 (human_note)",
  metrics: "定量指标 (metrics)",
  artifacts: "关联文件 (artifacts)",
  contents: "绑定内容与多媒体 (contents)",
  tags: "标签 (tags)",
  depends_on: "前置依赖 (depends_on)",
  relations: "软关联 (relations)",
};

const MERGEABLE_FIELDS: Array<keyof ProgressNode> = [
  "title",
  "track",
  "kind",
  "status",
  "progress",
  "priority",
  "owner",
  "active_focus",
  "splice_point",
  "display_mode",
  "content_presentation",
  "markdown",
  "markdown_file",
  "summary",
  "next_action",
  "stop_reason",
  "human_note",
  "metrics",
  "artifacts",
  "contents",
  "tags",
  "depends_on",
  "relations",
];

function canonicalize(value: unknown): string {
  if (value === undefined || value === null) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalize(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return canonicalize(a) === canonicalize(b);
}

function getPatchTouchedFields(patch: UpdateNodePatch): Set<keyof ProgressNode> {
  const touched = new Set<keyof ProgressNode>();
  for (const field of MERGEABLE_FIELDS) {
    if ((patch as Record<string, unknown>)[field] !== undefined) {
      touched.add(field);
    }
  }
  if (patch.mergeMetrics) touched.add("metrics");
  if (patch.addArtifacts) touched.add("artifacts");
  if (patch.addContents) touched.add("contents");
  return touched;
}

function mergeMetricsThreeWay(
  base: Record<string, MetricValue> | undefined,
  current: Record<string, MetricValue> | undefined,
  incoming: Record<string, MetricValue> | undefined,
): { merged: Record<string, MetricValue>; hasConflict: boolean } {
  const b = base ?? {};
  const c = current ?? {};
  const i = incoming ?? {};
  const allKeys = new Set([...Object.keys(b), ...Object.keys(c), ...Object.keys(i)]);
  const merged: Record<string, MetricValue> = {};
  let hasConflict = false;

  for (const k of allKeys) {
    const bv = b[k];
    const cv = c[k];
    const iv = i[k];
    if (deepEqual(bv, iv)) {
      if (cv !== undefined) merged[k] = cv;
    } else if (deepEqual(bv, cv)) {
      if (iv !== undefined) merged[k] = iv;
    } else if (deepEqual(cv, iv)) {
      if (cv !== undefined) merged[k] = cv;
    } else {
      hasConflict = true;
      if (cv !== undefined) merged[k] = cv;
    }
  }
  return { merged, hasConflict };
}

function mergeStringArrayAdditive(
  base: string[] | undefined,
  current: string[] | undefined,
  incoming: string[] | undefined,
): { merged: string[]; ok: boolean } {
  const b = base ?? [];
  const c = current ?? [];
  const i = incoming ?? [];
  const cSet = new Set(c);
  const iSet = new Set(i);
  // Only auto-merge cleanly if neither branch deleted items present in base
  const neitherDeleted = b.every((item) => cSet.has(item) && iSet.has(item));
  if (!neitherDeleted) return { merged: c, ok: false };
  const merged = [...c];
  for (const item of i) {
    if (!cSet.has(item)) merged.push(item);
  }
  return { merged, ok: true };
}

export interface ConcurrentPatchMeta {
  baseRevision?: number;
  actor?: string;
  force?: boolean;
}

export interface ConcurrentPatchResult {
  outcome: "applied" | "auto_merged" | "conflict";
  doc: StatusTreeDoc;
  revision: number;
  changedNodeIds: string[];
  newlyReadyNodeIds: string[];
  autoMergedFields: string[];
  conflict?: ConflictRecord;
}

/**
 * Concurrency-aware node update using field-level 3-way merge.
 *
 * - If no concurrent edits happened (`baseRevision >= currentDoc.revision`) or `force` is set:
 *   applies directly (`outcome: "applied"`).
 * - If concurrent edits touched OTHER nodes or NON-OVERLAPPING fields on the same node:
 *   cleanly 3-way merges (`outcome: "auto_merged"`) with zero conflict!
 * - If two harnesses modified the SAME field on the SAME node to conflicting values:
 *   preserves current values, auto-applies non-overlapping fields, and records a
 *   structured `ConflictRecord` in `doc.conflicts` (`outcome: "conflict"`).
 */
export function applyConcurrentNodePatch(
  currentDoc: StatusTreeDoc,
  baseDoc: StatusTreeDoc | null,
  nodeId: string,
  patch: UpdateNodePatch,
  meta: ConcurrentPatchMeta = {},
): ConcurrentPatchResult {
  const actor = meta.actor?.trim() || "unknown";
  const settings = resolveSettings(currentDoc);

  // Fast path: no concurrent revision advance or forced overwrite
  if (
    meta.force ||
    meta.baseRevision === undefined ||
    meta.baseRevision >= currentDoc.revision
  ) {
    const res = updateNode(currentDoc, nodeId, patch, { actor });
    return {
      outcome: "applied",
      doc: res.doc,
      revision: res.revision,
      changedNodeIds: res.changedNodeIds,
      newlyReadyNodeIds: res.newlyReadyNodeIds,
      autoMergedFields: [],
    };
  }

  const currentNode = currentDoc.nodes.find((n) => n.id === nodeId);
  if (!currentNode) {
    throw new Error(`Node "${nodeId}" does not exist`);
  }

  // Reviews are purely additive/toggleable by ID — apply without triggering field conflicts
  const isReviewOnlyPatch =
    (patch.addReview !== undefined || patch.toggleReviewResolvedId !== undefined) &&
    getPatchTouchedFields(patch).size === 0;
  if (isReviewOnlyPatch) {
    const res = updateNode(currentDoc, nodeId, patch, { actor });
    return {
      outcome: "auto_merged",
      doc: res.doc,
      revision: res.revision,
      changedNodeIds: res.changedNodeIds,
      newlyReadyNodeIds: res.newlyReadyNodeIds,
      autoMergedFields: ["reviews"],
    };
  }

  const baseNode = baseDoc?.nodes.find((n) => n.id === nodeId) ?? null;

  // Case 1: We have the exact base snapshot, and currentNode wasn't changed since base!
  if (baseNode) {
    const currentChangedSinceBase = MERGEABLE_FIELDS.some(
      (f) => !deepEqual(baseNode[f], currentNode[f]),
    );
    if (!currentChangedSinceBase) {
      const res = updateNode(currentDoc, nodeId, patch, { actor });
      return {
        outcome: "auto_merged",
        doc: res.doc,
        revision: res.revision,
        changedNodeIds: res.changedNodeIds,
        newlyReadyNodeIds: res.newlyReadyNodeIds,
        autoMergedFields: [...getPatchTouchedFields(patch)],
      };
    }
  }

  // Compute incoming preview node by applying patch onto baseDoc (if present) or currentDoc
  const previewBaseDoc: StatusTreeDoc = baseDoc ?? currentDoc;
  const incomingNode = updateNode(previewBaseDoc, nodeId, patch, { actor }).doc.nodes.find(
    (n) => n.id === nodeId,
  )!;

  const autoMergeEnabled = settings.concurrency.auto_merge_non_overlapping;
  const touched = getPatchTouchedFields(patch);
  const autoMergedFields: string[] = [];
  const conflictFields: ConflictFieldDiff[] = [];

  const nextDoc: StatusTreeDoc = structuredClone(currentDoc);
  const targetNode = nextDoc.nodes.find((n) => n.id === nodeId)!;

  for (const field of MERGEABLE_FIELDS) {
    if (!touched.has(field)) continue;

    const cVal = currentNode[field];
    const iVal = incomingNode[field];

    if (baseNode) {
      const bVal = baseNode[field];
      if (deepEqual(bVal, iVal)) {
        // Incoming effectively didn't change this field
        continue;
      }
      if (deepEqual(cVal, iVal)) {
        // Both harnesses converged to identical value
        continue;
      }
      if (deepEqual(bVal, cVal) && autoMergeEnabled) {
        // Only incoming modified this field -> safe auto-merge!
        (targetNode as unknown as Record<string, unknown>)[field] = structuredClone(iVal);
        autoMergedFields.push(field);
        continue;
      }
      if (field === "metrics" && autoMergeEnabled) {
        const { merged, hasConflict } = mergeMetricsThreeWay(
          bVal as Record<string, MetricValue> | undefined,
          cVal as Record<string, MetricValue> | undefined,
          iVal as Record<string, MetricValue> | undefined,
        );
        if (!hasConflict) {
          targetNode.metrics = merged;
          autoMergedFields.push("metrics");
          continue;
        }
      }
      if (field === "artifacts" && autoMergeEnabled) {
        const { merged, ok } = mergeStringArrayAdditive(
          bVal as string[] | undefined,
          cVal as string[] | undefined,
          iVal as string[] | undefined,
        );
        if (ok) {
          targetNode.artifacts = merged;
          autoMergedFields.push("artifacts");
          continue;
        }
      }

      conflictFields.push({
        field,
        base: structuredClone(bVal),
        current: structuredClone(cVal),
        incoming: structuredClone(iVal),
      });
    } else {
      // Fallback when historical base snapshot is unavailable (e.g. external YAML edit):
      // Any differing touched field triggers a conflict rather than silently overwriting!
      if (deepEqual(cVal, iVal)) continue;
      if (
        (cVal === undefined || cVal === null || cVal === "") &&
        autoMergeEnabled
      ) {
        (targetNode as unknown as Record<string, unknown>)[field] = structuredClone(iVal);
        autoMergedFields.push(field);
        continue;
      }
      conflictFields.push({
        field,
        base: undefined,
        current: structuredClone(cVal),
        incoming: structuredClone(iVal),
      });
    }
  }

  // Also apply additive reviews if present alongside fields
  if (patch.addReview) {
    targetNode.reviews = [
      ...(targetNode.reviews ?? []),
      {
        id: `rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        author: patch.addReview.author.trim() || "审阅者",
        role: patch.addReview.role?.trim() || undefined,
        text: patch.addReview.text.trim(),
        created_at: new Date().toISOString(),
        resolved: false,
      },
    ];
    autoMergedFields.push("reviews");
  }

  const now = new Date().toISOString();
  const beforeEval = evaluateTree(currentDoc);

  if (conflictFields.length === 0) {
    targetNode.node_revision = (targetNode.node_revision ?? 0) + 1;
    targetNode.last_modified_by = actor;
    targetNode.updated_at = now;
    nextDoc.revision = (currentDoc.revision ?? 0) + 1;
    nextDoc.project.updated_at = now;
    const afterEval = evaluateTree(nextDoc);
    const newlyReadyNodeIds = afterEval.stats.readyFrontierIds.filter(
      (id) => beforeEval.nodesById[id]?.derivedState !== "ready",
    );
    return {
      outcome: "auto_merged",
      doc: nextDoc,
      revision: nextDoc.revision,
      changedNodeIds: [nodeId],
      newlyReadyNodeIds,
      autoMergedFields,
    };
  }

  // True conflict! Record ConflictRecord cleanly on doc.conflicts
  const assignedCoordinator =
    settings.concurrency.conflict_resolution_mode === "coordinator_harness"
      ? settings.concurrency.coordinator_harness
      : undefined;

  const conflict: ConflictRecord = {
    id: `cfl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    node_id: nodeId,
    node_title: currentNode.title,
    status: "open",
    created_at: now,
    base_revision: meta.baseRevision,
    current_revision: currentDoc.revision,
    current_actor: currentNode.last_modified_by ?? "previous-writer",
    incoming_actor: actor,
    assigned_coordinator: assignedCoordinator,
    fields: conflictFields,
    auto_merged_fields: autoMergedFields.length > 0 ? autoMergedFields : undefined,
  };

  if (autoMergedFields.length > 0) {
    targetNode.node_revision = (targetNode.node_revision ?? 0) + 1;
    targetNode.updated_at = now;
  }

  nextDoc.conflicts = [...(nextDoc.conflicts ?? []).filter((c) => c.status === "open"), conflict];
  nextDoc.revision = (currentDoc.revision ?? 0) + 1;
  nextDoc.project.updated_at = now;

  return {
    outcome: "conflict",
    doc: nextDoc,
    revision: nextDoc.revision,
    changedNodeIds: autoMergedFields.length > 0 ? [nodeId] : [],
    newlyReadyNodeIds: [],
    autoMergedFields,
    conflict,
  };
}

/**
 * Attach an AI-generated merge suggestion to an open conflict for review.
 */
export function attachAiSuggestionToConflict(
  doc: StatusTreeDoc,
  conflictId: string,
  suggestion: ConflictAiSuggestion,
): StatusTreeDoc {
  const next = structuredClone(doc);
  const c = (next.conflicts ?? []).find((item) => item.id === conflictId);
  if (!c) throw new Error(`Conflict "${conflictId}" does not exist`);
  c.ai_suggestion = suggestion;
  next.revision = (doc.revision ?? 0) + 1;
  next.project.updated_at = new Date().toISOString();
  return next;
}

/**
 * Resolve an open conflict by applying merged field values onto the target node
 * and removing the conflict from the open queue.
 */
export function resolveConflict(
  doc: StatusTreeDoc,
  conflictId: string,
  mergedFields: Record<string, unknown>,
  options: { resolvedBy?: string; resolutionNote?: string } = {},
): MutationSummary & { resolvedConflict: ConflictRecord } {
  const next = structuredClone(doc);
  const idx = (next.conflicts ?? []).findIndex((c) => c.id === conflictId && c.status === "open");
  if (idx === -1) {
    throw new Error(`Open conflict "${conflictId}" does not exist`);
  }
  const conflict = next.conflicts![idx]!;
  const node = next.nodes.find((n) => n.id === conflict.node_id);
  if (!node) {
    throw new Error(`Conflicted node "${conflict.node_id}" no longer exists`);
  }

  const beforeEval = evaluateTree(doc);

  for (const [field, rawVal] of Object.entries(mergedFields)) {
    if (field === "depends_on") {
      const parsed = parseDepExprInput(rawVal, "depends_on");
      node.depends_on = parsed ? normalizeDepExpr(parsed) : null;
    } else if (rawVal === null || rawVal === undefined || rawVal === "") {
      if (
        field === "summary" ||
        field === "next_action" ||
        field === "stop_reason" ||
        field === "human_note" ||
        field === "markdown" ||
        field === "markdown_file" ||
        field === "owner" ||
        field === "progress"
      ) {
        delete (node as unknown as Record<string, unknown>)[field];
      }
    } else {
      (node as unknown as Record<string, unknown>)[field] = structuredClone(rawVal);
    }
  }

  const now = new Date().toISOString();
  const resolvedBy = options.resolvedBy?.trim() || "human-web";
  node.node_revision = (node.node_revision ?? 0) + 1;
  node.last_modified_by = resolvedBy;
  node.updated_at = now;

  const resolvedConflict: ConflictRecord = {
    ...conflict,
    status: "resolved",
    resolved_at: now,
    resolved_by: resolvedBy,
    resolution_note: options.resolutionNote,
  };

  next.conflicts = (next.conflicts ?? []).filter((c) => c.id !== conflictId);
  if (next.conflicts.length === 0) delete next.conflicts;

  next.revision = (doc.revision ?? 0) + 1;
  next.project.updated_at = now;

  const afterEval = evaluateTree(next);
  const newlyReadyNodeIds = afterEval.stats.readyFrontierIds.filter(
    (id) => beforeEval.nodesById[id]?.derivedState !== "ready",
  );

  return {
    doc: next,
    revision: next.revision,
    changedNodeIds: [node.id],
    newlyReadyNodeIds,
    resolvedConflict,
  };
}

export function formatFieldValueForDisplay(field: string, value: unknown): string {
  if (value === undefined || value === null || value === "") return "(空)";
  if (field === "depends_on" && typeof value === "object") {
    try {
      return formatDepExpr(value as Parameters<typeof formatDepExpr>[0]);
    } catch {
      return JSON.stringify(value);
    }
  }
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value, null, 2);
}

/**
 * Build a structured Markdown handoff prompt for the designated top-level Coordinator Harness.
 */
export function formatCoordinatorPrompt(doc: StatusTreeDoc, conflict: ConflictRecord): string {
  const settings = resolveSettings(doc);
  const coord = conflict.assigned_coordinator || settings.concurrency.coordinator_harness;
  const lines: string[] = [
    `# StatusTree 并发冲突协调合并任务`,
    ``,
    `- **项目**: ${doc.project.name} (\`${doc.project.id}\`)`,
    `- **指派顶层协调者 (Coordinator)**: \`${coord}\``,
    `- **冲突 ID**: \`${conflict.id}\``,
    `- **冲突节点**: \`${conflict.node_id}\` — ${conflict.node_title}`,
    `- **并发来源**: 当前版本 \`${conflict.current_actor}\` (rev #${conflict.current_revision}) vs 传入版本 \`${conflict.incoming_actor}\` (基于 rev #${conflict.base_revision})`,
    ``,
    `## 冲突字段明细 (3-Way Diff)`,
    ``,
  ];

  for (const f of conflict.fields) {
    lines.push(`### 字段 \`${f.field}\` (${CONFLICT_FIELD_LABELS[f.field] ?? f.field})`);
    lines.push(`- **共同基准 (Base)**: ${formatFieldValueForDisplay(f.field, f.base)}`);
    lines.push(`- **当前已落盘 (${conflict.current_actor})**: ${formatFieldValueForDisplay(f.field, f.current)}`);
    lines.push(`- **并发传入 (${conflict.incoming_actor})**: ${formatFieldValueForDisplay(f.field, f.incoming)}`);
    lines.push(``);
  }

  lines.push(`## 请执行协调合并`);
  lines.push(
    `请结合项目上下文语义整合双方有效信息（不要无故丢失任意一方的实验指标或停点结论），然后调用 MCP 工具 \`resolve_conflict\`：`,
  );
  lines.push("```json");
  lines.push(
    JSON.stringify(
      {
        conflict_id: conflict.id,
        harness: coord,
        merged_fields: Object.fromEntries(conflict.fields.map((f) => [f.field, f.current])),
        resolution_note: "说明合并理由",
      },
      null,
      2,
    ),
  );
  lines.push("```");
  return lines.join("\n");
}
