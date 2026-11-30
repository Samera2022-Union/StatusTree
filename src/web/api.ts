import type {
  ConflictAiSuggestion,
  ConflictFieldDiff,
  ConflictRecord,
  ContentBinding,
  ContentExcerpt,
  ContentKind,
  ContentPresentation,
  DisplayMode,
  MetricValue,
  NodeKind,
  NodeStatus,
  Priority,
  ReviewComment,
  SpliceExportMode,
  SplicePointConfig,
  SpliceVisibilityMode,
  StatusTreeSettings,
} from "../core/schema.js";
import { inferContentKind } from "../core/schema.js";
import type { ResolvedStatusTreeSettings } from "../core/conflicts.js";
import { resolveSettings } from "../core/conflicts.js";
import type { EvaluatedTree as EvalTree, TagSummaryItem } from "../core/engine.js";
import type { GraphViewModel as GVM, TagMatchMode } from "../core/graphView.js";
import type { AgentBriefing as Briefing, ContextBudget as Budget } from "../core/context.js";
import type {
  ExportedAssetEntry,
  HtmlPackageMode,
  MultiHtmlPageContext,
  MultiHtmlPageEntry,
} from "../core/exporters.js";
import { buildGraphViewModel } from "../core/graphView.js";
import { buildAgentBriefing, formatBriefingMarkdown } from "../core/context.js";
import type {
  DiffSeverity,
  FieldChange,
  NodeDiffEntry,
  TreeDiffEvent,
} from "../core/diff.js";

export interface ProviderSecretStatus {
  hasSecret: boolean;
  source: "env" | "local_file" | "none";
  masked?: string;
  envName?: string;
  secretsFilePath?: string;
}

export type {
  EvalTree as EvaluatedTree,
  GVM as GraphViewModel,
  Briefing as AgentBriefing,
  Budget as ContextBudget,
  ConflictAiSuggestion,
  ConflictFieldDiff,
  ConflictRecord,
  ContentBinding,
  ContentExcerpt,
  ContentKind,
  ContentPresentation,
  DisplayMode,
  ExportedAssetEntry,
  HtmlPackageMode,
  MetricValue,
  MultiHtmlPageContext,
  MultiHtmlPageEntry,
  NodeKind,
  NodeStatus,
  Priority,
  ResolvedStatusTreeSettings,
  ReviewComment,
  SpliceExportMode,
  SplicePointConfig,
  SpliceVisibilityMode,
  StatusTreeSettings,
  DiffSeverity,
  FieldChange,
  NodeDiffEntry,
  TreeDiffEvent,
  TagSummaryItem,
  TagMatchMode,
};

export interface ServerStateResponse {
  filePath?: string;
  rootDir?: string;
  watchMode?: boolean;
  readOnly?: boolean;
  sourceType?: "html" | "yaml";
  recentChanges?: TreeDiffEvent[];
  evaluated: EvalTree;
  graph: GVM;
  briefing: Briefing;
  briefingMarkdown: string;
  mermaid: string;
  resolvedSettings?: ResolvedStatusTreeSettings;
  providerSecretStatus?: ProviderSecretStatus;
  embedded?: boolean;
  packageMode?: HtmlPackageMode;
}

interface EmbeddedPayload {
  embedded: true;
  packageMode?: HtmlPackageMode;
  multiHtmlContext?: MultiHtmlPageContext;
  repositoryUrl?: string;
  evaluated: EvalTree;
  briefing: Briefing;
  briefingMarkdown: string;
  mermaid: string;
  assets?: Record<string, ExportedAssetEntry>;
  exportedAt: string;
}

declare global {
  interface Window {
    __STATUSTREE_EMBEDDED__?: EmbeddedPayload;
    __STATUSTREE_TEXT_CACHE__?: Record<string, { text: string; truncated?: boolean }>;
  }
}

export function isEmbeddedMode(): boolean {
  return Boolean(window.__STATUSTREE_EMBEDDED__);
}

export function getPackageMode(): "live" | HtmlPackageMode {
  if (!window.__STATUSTREE_EMBEDDED__) return "live";
  return window.__STATUSTREE_EMBEDDED__.packageMode ?? "inline";
}

export function getMultiHtmlContext(): MultiHtmlPageContext | null {
  return window.__STATUSTREE_EMBEDDED__?.multiHtmlContext ?? null;
}

export function getEmbeddedAsset(filePath: string): ExportedAssetEntry | undefined {
  return window.__STATUSTREE_EMBEDDED__?.assets?.[filePath];
}

/**
 * Resolve a playable/displayable URL for binary multimedia (image/video/audio/PDF)
 * across Live Server, Single-File Embedded HTML (data URI), and Portable Bundle (`./assets/...`).
 */
export function resolveMediaUrl(filePath: string): {
  url: string | null;
  omittedReason?: string;
  sizeBytes?: number;
} {
  if (isEmbeddedMode()) {
    const entry = getEmbeddedAsset(filePath);
    if (!entry) {
      return { url: null, omittedReason: "not_included_in_export" };
    }
    if (entry.mode === "omitted") {
      return {
        url: null,
        omittedReason: entry.omittedReason ?? "omitted",
        sizeBytes: entry.sizeBytes,
      };
    }
    return { url: entry.url ?? null, sizeBytes: entry.sizeBytes };
  }
  return {
    url: `/api/artifact?path=${encodeURIComponent(filePath)}&raw=1`,
  };
}

function sliceExcerpt(text: string, excerpt?: ContentExcerpt): string {
  if (!excerpt || (!excerpt.start_line && !excerpt.end_line)) return text;
  const lines = text.split(/\r?\n/);
  const sIdx = Math.max(0, (excerpt.start_line ?? 1) - 1);
  const eIdx = excerpt.end_line ? Math.min(lines.length, excerpt.end_line) : lines.length;
  return lines.slice(sIdx, eIdx).join("\n");
}

/**
 * Load text content for a bound file across all 3 modes:
 * 1. Live Server -> GET /api/artifact
 * 2. Single-File Embedded HTML -> window.__STATUSTREE_EMBEDDED__.assets[path].text
 * 3. Portable Bundle (`index.html` + `assets/`) -> window.__STATUSTREE_TEXT_CACHE__[path] (works over file://!)
 */
export async function fetchArtifactContent(
  artifactPath: string,
  excerpt?: ContentExcerpt,
): Promise<{
  path: string;
  resolvedPath?: string;
  sizeBytes?: number;
  truncated?: boolean;
  content: string;
  omittedReason?: string;
}> {
  if (isEmbeddedMode()) {
    const entry = getEmbeddedAsset(artifactPath);
    const cached = window.__STATUSTREE_TEXT_CACHE__?.[artifactPath];
    if (entry?.text !== undefined) {
      return {
        path: artifactPath,
        sizeBytes: entry.sizeBytes,
        truncated: entry.truncated,
        content: sliceExcerpt(entry.text, excerpt),
      };
    }
    if (cached?.text !== undefined) {
      return {
        path: artifactPath,
        sizeBytes: entry?.sizeBytes,
        truncated: cached.truncated,
        content: sliceExcerpt(cached.text, excerpt),
      };
    }
    if (entry?.url && entry.mode === "external") {
      // Fallback for HTTP-served bundle
      const res = await fetch(entry.url);
      if (res.ok) {
        const txt = await res.text();
        return {
          path: artifactPath,
          sizeBytes: entry.sizeBytes,
          content: sliceExcerpt(txt, excerpt),
        };
      }
    }
    return {
      path: artifactPath,
      sizeBytes: entry?.sizeBytes,
      content: "",
      omittedReason: entry?.omittedReason ?? "not_embedded",
    };
  }

  const qs = new URLSearchParams({ path: artifactPath });
  if (excerpt?.start_line) qs.set("startLine", String(excerpt.start_line));
  if (excerpt?.end_line) qs.set("endLine", String(excerpt.end_line));
  const res = await fetch(`/api/artifact?${qs.toString()}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Failed to load artifact (${res.status})`);
  }
  return (await res.json()) as {
    path: string;
    resolvedPath: string;
    sizeBytes: number;
    truncated: boolean;
    content: string;
  };
}

export interface NormalizedContentItem {
  key: string;
  title: string;
  kind: ContentKind;
  path?: string;
  text?: string;
  excerpt?: ContentExcerpt;
  caption?: string;
  url?: string;
  fromArtifacts?: boolean;
}

/**
 * Merge a node's explicit `contents` and simple `artifacts` into a unified ordered list.
 */
export function collectNodeContentItems(
  contents?: ContentBinding[],
  artifacts?: string[],
): NormalizedContentItem[] {
  const items: NormalizedContentItem[] = [];
  const coveredPaths = new Set<string>();

  (contents ?? []).forEach((c, idx) => {
    const kind = c.kind ?? inferContentKind(c.path, c.url, c.text);
    if (c.path) coveredPaths.add(c.path);
    const defaultTitle = c.path
      ? c.path.split("/").pop() || c.path
      : c.url
        ? c.url
        : `文本片段 #${idx + 1}`;
    items.push({
      key: c.id ?? `content-${idx}-${c.path ?? c.url ?? "text"}`,
      title: c.title ?? defaultTitle,
      kind,
      path: c.path,
      text: c.text,
      excerpt: c.excerpt,
      caption: c.caption,
      url: c.url,
    });
  });

  (artifacts ?? []).forEach((art, idx) => {
    if (coveredPaths.has(art)) return;
    const kind = inferContentKind(art);
    items.push({
      key: `artifact-${idx}-${art}`,
      title: art.split("/").pop() || art,
      kind,
      path: art,
      fromArtifacts: true,
    });
  });

  return items;
}

export async function fetchState(params: {
  trackId?: string | null;
  tagIds?: string[] | null;
  tagMatchMode?: TagMatchMode;
  healthMode?: boolean;
  includeSoftEdges?: boolean;
  hideDeferred?: boolean;
}): Promise<ServerStateResponse> {
  if (window.__STATUSTREE_EMBEDDED__) {
    const emb = window.__STATUSTREE_EMBEDDED__;
    const graph = buildGraphViewModel(emb.evaluated, {
      trackId: params.trackId ?? null,
      tagIds: params.tagIds ?? null,
      tagMatchMode: params.tagMatchMode ?? "any",
      healthMode: params.healthMode ?? false,
      includeSoftEdges: params.includeSoftEdges ?? true,
      hideDeferred: params.hideDeferred ?? false,
    });
    return {
      embedded: true,
      packageMode: emb.packageMode ?? "inline",
      evaluated: emb.evaluated,
      graph,
      briefing: emb.briefing,
      briefingMarkdown: emb.briefingMarkdown,
      mermaid: emb.mermaid,
      resolvedSettings: resolveSettings(emb.evaluated.doc),
    };
  }

  const qs = new URLSearchParams();
  if (params.trackId) qs.set("trackId", params.trackId);
  if (params.tagIds && params.tagIds.length > 0) {
    qs.set("tagIds", params.tagIds.join(","));
  }
  if (params.tagMatchMode === "all") qs.set("tagMatchMode", "all");
  if (params.healthMode) qs.set("healthMode", "true");
  if (params.includeSoftEdges === false) qs.set("includeSoftEdges", "false");
  if (params.hideDeferred) qs.set("hideDeferred", "true");

  const res = await fetch(`/api/state?${qs.toString()}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Failed to load state (${res.status})`);
  }
  return (await res.json()) as ServerStateResponse;
}

export async function fetchBriefing(params: {
  node?: string;
  track?: string;
  budget?: Budget;
}): Promise<{ briefing: Briefing; markdown: string }> {
  if (window.__STATUSTREE_EMBEDDED__) {
    const b = params.budget ?? "standard";
    const briefing = buildAgentBriefing(window.__STATUSTREE_EMBEDDED__.evaluated, {
      focusNodeId: params.node,
      trackId: params.track,
      budget: b,
    });
    return {
      briefing,
      markdown: formatBriefingMarkdown(briefing, b),
    };
  }

  const qs = new URLSearchParams();
  if (params.node) qs.set("node", params.node);
  if (params.track) qs.set("track", params.track);
  if (params.budget) qs.set("budget", params.budget);

  const res = await fetch(`/api/briefing?${qs.toString()}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Failed to load briefing (${res.status})`);
  }
  return (await res.json()) as { briefing: Briefing; markdown: string };
}

export interface PatchNodeResponse {
  outcome: "applied" | "auto_merged" | "conflict";
  revision?: number;
  autoMergedFields?: string[];
  conflict?: ConflictRecord;
  aiAutoResolved?: boolean;
}

export async function patchNode(
  nodeId: string,
  patch: Record<string, unknown>,
): Promise<PatchNodeResponse> {
  if (isEmbeddedMode()) {
    throw new Error("当前为静态离线导出模式，仅支持只读浏览。请通过 `st serve` 启动实时服务进行编辑。");
  }
  const res = await fetch(`/api/nodes/${encodeURIComponent(nodeId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const body = (await res.json().catch(() => ({}))) as PatchNodeResponse & { error?: string };
  if (res.status === 409) {
    return {
      outcome: "conflict",
      revision: body.revision,
      autoMergedFields: body.autoMergedFields,
      conflict: body.conflict,
    };
  }
  if (!res.ok) {
    throw new Error(body.error || `Update failed (${res.status})`);
  }
  return {
    outcome: body.outcome ?? "applied",
    revision: body.revision,
    autoMergedFields: body.autoMergedFields,
    aiAutoResolved: body.aiAutoResolved,
  };
}

export async function saveSettingsApi(payload: {
  settings: Partial<StatusTreeSettings>;
  localApiKey?: string;
  clearLocalApiKey?: boolean;
}): Promise<{
  revision: number;
  settings: ResolvedStatusTreeSettings;
  secretStatus: ProviderSecretStatus;
}> {
  if (isEmbeddedMode()) {
    throw new Error("离线快照模式不支持修改设置。");
  }
  const res = await fetch("/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Save settings failed (${res.status})`);
  return body as {
    revision: number;
    settings: ResolvedStatusTreeSettings;
    secretStatus: ProviderSecretStatus;
  };
}

export async function testAiProviderApi(payload: {
  ai_provider: Partial<ResolvedStatusTreeSettings["ai_provider"]>;
  localApiKey?: string;
}): Promise<{ ok: boolean; model: string; reply: string; latencyMs: number }> {
  const res = await fetch("/api/settings/test-provider", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Provider test failed (${res.status})`);
  return body as { ok: boolean; model: string; reply: string; latencyMs: number };
}

export async function resolveConflictApi(
  conflictId: string,
  payload: {
    mergedFields: Record<string, unknown>;
    resolvedBy?: string;
    resolutionNote?: string;
  },
): Promise<{ revision: number }> {
  const res = await fetch(`/api/conflicts/${encodeURIComponent(conflictId)}/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Resolve conflict failed (${res.status})`);
  return body as { revision: number };
}

export async function requestAiConflictMergeApi(
  conflictId: string,
): Promise<{ suggestion: ConflictAiSuggestion; conflict?: ConflictRecord }> {
  const res = await fetch(`/api/conflicts/${encodeURIComponent(conflictId)}/ai-merge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `AI merge failed (${res.status})`);
  return body as { suggestion: ConflictAiSuggestion; conflict?: ConflictRecord };
}

export async function setFocusApi(nodeId: string, exclusive = true): Promise<void> {
  if (isEmbeddedMode()) return;
  const res = await fetch(`/api/nodes/${encodeURIComponent(nodeId)}/focus`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ exclusive }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Focus update failed (${res.status})`);
  }
}

export async function createNodeApi(payload: Record<string, unknown>): Promise<void> {
  if (isEmbeddedMode()) {
    throw new Error("离线导出模式不支持新增节点。");
  }
  const res = await fetch("/api/nodes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Create node failed (${res.status})`);
  }
}

export async function deleteNodeApi(
  nodeId: string,
  strategy: "remove_references" | "delete_downstream" = "remove_references",
): Promise<void> {
  if (isEmbeddedMode()) return;
  const res = await fetch(
    `/api/nodes/${encodeURIComponent(nodeId)}?strategy=${strategy}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Delete failed (${res.status})`);
  }
}

export function subscribeEvents(
  onUpdate: () => void,
  onStatus?: (connected: boolean) => void,
  onDiff?: (diff: TreeDiffEvent) => void,
): () => void {
  if (isEmbeddedMode()) {
    onStatus?.(false);
    return () => {};
  }
  const es = new EventSource("/api/events");
  es.addEventListener("connected", () => onStatus?.(true));
  es.addEventListener("update", () => onUpdate());
  es.addEventListener("diff", (ev) => {
    try {
      const parsed = JSON.parse((ev as MessageEvent<string>).data) as TreeDiffEvent;
      onDiff?.(parsed);
    } catch {
      // ignore malformed event
    }
  });
  es.onerror = () => onStatus?.(false);
  return () => es.close();
}

// ── Offline Reviewer Drafts (for standalone exported HTML / ZIP bundles) ───
const offlineKey = (projectId: string) => `statustree-offline-reviews:${projectId}`;

export function loadOfflineReviews(projectId: string): Record<string, ReviewComment[]> {
  try {
    const raw = localStorage.getItem(offlineKey(projectId));
    return raw ? (JSON.parse(raw) as Record<string, ReviewComment[]>) : {};
  } catch {
    return {};
  }
}

export function saveOfflineReview(
  projectId: string,
  nodeId: string,
  review: Omit<ReviewComment, "id" | "created_at">,
): Record<string, ReviewComment[]> {
  const all = loadOfflineReviews(projectId);
  const entry: ReviewComment = {
    id: `local-${Date.now().toString(36)}`,
    author: review.author.trim() || "审阅者",
    role: review.role?.trim() || undefined,
    text: review.text.trim(),
    created_at: new Date().toISOString(),
    resolved: false,
  };
  all[nodeId] = [...(all[nodeId] ?? []), entry];
  try {
    localStorage.setItem(offlineKey(projectId), JSON.stringify(all));
  } catch {
    // ignore storage quota
  }
  return all;
}

export function deleteOfflineReview(
  projectId: string,
  nodeId: string,
  reviewId: string,
): Record<string, ReviewComment[]> {
  const all = loadOfflineReviews(projectId);
  all[nodeId] = (all[nodeId] ?? []).filter((r) => r.id !== reviewId);
  if (all[nodeId]!.length === 0) delete all[nodeId];
  try {
    localStorage.setItem(offlineKey(projectId), JSON.stringify(all));
  } catch {
    // ignore
  }
  return all;
}

