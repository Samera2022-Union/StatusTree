import { z } from "zod";

export const NODE_STATUSES = [
  "planned",
  "in_progress",
  "baseline",
  "suspended",
  "waiting_review",
  "completed",
  "ended",
  "stopped",
  "deferred",
] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];

export const DERIVED_STATES = [
  "completed",
  "ended",
  "baseline",
  "in_progress",
  "suspended",
  "waiting_review",
  "ready",
  "blocked",
  "stopped",
  "deferred",
  "invalid",
] as const;
export type DerivedState = (typeof DERIVED_STATES)[number];

export const NODE_KINDS = [
  "milestone",
  "experiment",
  "task",
  "decision",
  "idea",
] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const PRIORITIES = ["critical", "high", "normal", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const DEP_ACCEPTS = ["completed", "settled"] as const;
export type DepAccept = (typeof DEP_ACCEPTS)[number];

export const RELATION_TYPES = [
  "informs",
  "spawns",
  "refutes",
  "supersedes",
] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

export const CONTENT_KINDS = [
  "markdown",
  "text",
  "code",
  "image",
  "video",
  "audio",
  "pdf",
  "link",
  "file",
] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export interface ContentExcerpt {
  start_line?: number;
  end_line?: number;
}

export interface ContentBinding {
  id?: string;
  title?: string;
  kind?: ContentKind;
  path?: string;
  text?: string;
  excerpt?: ContentExcerpt;
  caption?: string;
  url?: string;
}

export function inferContentKind(
  filePath?: string,
  url?: string,
  text?: string,
): ContentKind {
  if (!filePath && url) return "link";
  if (!filePath && text) return "markdown";
  const ext = (filePath ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "avif"].includes(ext)) {
    return "image";
  }
  if (["mp4", "webm", "mov", "m4v", "ogv"].includes(ext)) {
    return "video";
  }
  if (["mp3", "wav", "ogg", "m4a", "flac", "aac"].includes(ext)) {
    return "audio";
  }
  if (ext === "pdf") return "pdf";
  if (["md", "mdx", "markdown"].includes(ext)) return "markdown";
  if (
    [
      "ts",
      "tsx",
      "js",
      "jsx",
      "py",
      "rs",
      "cpp",
      "cc",
      "c",
      "h",
      "hpp",
      "sh",
      "bash",
      "yaml",
      "yml",
      "json",
      "toml",
      "sql",
      "css",
      "html",
    ].includes(ext)
  ) {
    return "code";
  }
  if (["txt", "log", "csv", "tsv"].includes(ext)) return "text";
  return filePath ? "file" : "text";
}

export function inferMimeType(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    svg: "image/svg+xml",
    bmp: "image/bmp",
    avif: "image/avif",
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    m4v: "video/mp4",
    ogv: "video/ogg",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    m4a: "audio/mp4",
    flac: "audio/flac",
    aac: "audio/aac",
    pdf: "application/pdf",
    md: "text/markdown; charset=utf-8",
    markdown: "text/markdown; charset=utf-8",
    txt: "text/plain; charset=utf-8",
    json: "application/json; charset=utf-8",
    yaml: "text/yaml; charset=utf-8",
    yml: "text/yaml; charset=utf-8",
    csv: "text/csv; charset=utf-8",
    html: "text/html; charset=utf-8",
    css: "text/css; charset=utf-8",
    js: "application/javascript; charset=utf-8",
    ts: "text/typescript; charset=utf-8",
    py: "text/x-python; charset=utf-8",
    cpp: "text/x-c++src; charset=utf-8",
    sh: "text/x-shellscript; charset=utf-8",
  };
  return map[ext] ?? "application/octet-stream";
}

export function isBinaryMediaKind(kind: ContentKind): boolean {
  return kind === "image" || kind === "video" || kind === "audio" || kind === "pdf" || kind === "file";
}

export type DepExpr =
  | { kind: "node"; id: string; accept?: DepAccept }
  | { kind: "and"; items: DepExpr[] }
  | { kind: "or"; items: DepExpr[] }
  | { kind: "not"; item: DepExpr };

export interface NodeRelation {
  to: string;
  type: RelationType;
  label?: string;
}

export interface TagDef {
  id: string;
  label?: string;
  color?: string;
  description?: string;
}

export const TAG_COLOR_PALETTE = [
  "#38bdf8", // sky
  "#f97316", // orange
  "#a855f7", // purple
  "#10b981", // emerald
  "#f43f5e", // rose
  "#eab308", // yellow
  "#06b6d4", // cyan
  "#ec4899", // pink
  "#84cc16", // lime
  "#6366f1", // indigo
] as const;

export function normalizeTagList(tags?: readonly string[] | null): string[] {
  if (!tags || tags.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

export function resolveTagColor(
  tagId: string,
  tagDefs?: readonly TagDef[],
): string {
  const def = tagDefs?.find((d) => d.id === tagId);
  if (def?.color?.trim()) return def.color.trim();
  let hash = 2166136261;
  for (let i = 0; i < tagId.length; i++) {
    hash ^= tagId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return TAG_COLOR_PALETTE[Math.abs(hash) % TAG_COLOR_PALETTE.length]!;
}

export function resolveTagLabel(
  tagId: string,
  tagDefs?: readonly TagDef[],
): string {
  const def = tagDefs?.find((d) => d.id === tagId);
  return def?.label?.trim() || tagId;
}

export interface Track {
  id: string;
  name: string;
  description?: string;
  color?: string;
  tags?: string[];
  order: number;
  archived?: boolean;
}

export type MetricValue = string | number | boolean;

export const DISPLAY_MODES = ["structured", "markdown"] as const;
export type DisplayMode = (typeof DISPLAY_MODES)[number];

export const CONTENT_PRESENTATIONS = ["inline", "compact"] as const;
export type ContentPresentation = (typeof CONTENT_PRESENTATIONS)[number];

export const EXPORT_PACKAGE_MODES = ["inline", "bundle"] as const;
export type ExportPackageMode = (typeof EXPORT_PACKAGE_MODES)[number];

export const SPLICE_EXPORT_MODES = ["single_html", "multi_html"] as const;
export type SpliceExportMode = (typeof SPLICE_EXPORT_MODES)[number];

export const SPLICE_VISIBILITY_MODES = ["hidden", "dimmed", "visible"] as const;
export type SpliceVisibilityMode = (typeof SPLICE_VISIBILITY_MODES)[number];

export interface SplicePointConfig {
  enabled: boolean;
  /** Human-friendly chapter title for the downstream graph opened from this node */
  title?: string;
  /** Filename stem when exporting Multi-HTML spliced pages (e.g. "phase2-pixel-sandbox") */
  slug?: string;
  /** Default visibility of downstream chapter in single-HTML mode before viewer opens it */
  default_downstream_visibility?: SpliceVisibilityMode;
}

export const CONFLICT_RESOLUTION_MODES = [
  "manual",
  "coordinator_harness",
  "ai_provider",
] as const;
export type ConflictResolutionMode = (typeof CONFLICT_RESOLUTION_MODES)[number];

export const AI_PROVIDER_PRESET_IDS = [
  "deepseek",
  "openai",
  "gemini",
  "anthropic",
  "ollama",
  "custom",
] as const;
export type AiProviderPresetId = (typeof AI_PROVIDER_PRESET_IDS)[number];

export const AI_PROVIDER_PROTOCOLS = ["openai_compatible", "anthropic"] as const;
export type AiProviderProtocol = (typeof AI_PROVIDER_PROTOCOLS)[number];

export interface ExportSettings {
  default_package_mode?: ExportPackageMode;
  default_splice_export_mode?: SpliceExportMode;
  max_inline_file_mb?: number;
  default_display_mode?: DisplayMode;
  default_content_presentation?: ContentPresentation;
}

export interface ConcurrencySettings {
  auto_merge_non_overlapping?: boolean;
  conflict_resolution_mode?: ConflictResolutionMode;
  /** Designated top-level coordinator harness (e.g. antigravity, claude-code, codex, deepseek-harness) */
  coordinator_harness?: string;
  /** When conflict_resolution_mode === "ai_provider", whether to auto-apply AI merge without waiting for manual confirmation */
  ai_auto_apply?: boolean;
}

export interface AiProviderSettings {
  preset?: AiProviderPresetId;
  protocol?: AiProviderProtocol;
  base_url?: string;
  model?: string;
  /** Environment variable name containing the API key (safe to persist in YAML; raw keys are NEVER stored in YAML) */
  api_key_env?: string;
  temperature?: number;
}

export interface StatusTreeSettings {
  export?: ExportSettings;
  concurrency?: ConcurrencySettings;
  ai_provider?: AiProviderSettings;
}

export interface ConflictFieldDiff {
  field: string;
  base?: unknown;
  current?: unknown;
  incoming?: unknown;
}

export interface ConflictAiSuggestion {
  merged_values: Record<string, unknown>;
  rationale: string;
  model: string;
  generated_at: string;
}

export interface ConflictRecord {
  id: string;
  node_id: string;
  node_title: string;
  status: "open" | "resolved";
  created_at: string;
  base_revision: number;
  current_revision: number;
  current_actor: string;
  incoming_actor: string;
  assigned_coordinator?: string;
  fields: ConflictFieldDiff[];
  auto_merged_fields?: string[];
  ai_suggestion?: ConflictAiSuggestion;
  resolved_at?: string;
  resolved_by?: string;
  resolution_note?: string;
}

export interface ReviewComment {
  id: string;
  author: string;
  role?: string;
  text: string;
  created_at: string;
  resolved?: boolean;
}

export interface ProgressNode {
  id: string;
  track: string;
  title: string;
  kind: NodeKind;
  status: NodeStatus;
  progress?: number;
  priority?: Priority;
  owner?: string;
  active_focus?: boolean;
  splice_point?: SplicePointConfig;
  display_mode?: DisplayMode;
  content_presentation?: ContentPresentation;
  markdown?: string;
  markdown_file?: string;
  summary?: string;
  next_action?: string;
  stop_reason?: string;
  human_note?: string;
  reviews?: ReviewComment[];
  metrics?: Record<string, MetricValue>;
  artifacts?: string[];
  contents?: ContentBinding[];
  tags?: string[];
  depends_on?: DepExpr | null;
  relations?: NodeRelation[];
  order: number;
  node_revision?: number;
  last_modified_by?: string;
  created_at?: string;
  updated_at?: string;
}

export interface ProjectMeta {
  id: string;
  name: string;
  description?: string;
  root_dir?: string;
  default_track?: string;
  updated_at?: string;
}

export interface StatusTreeDoc {
  version: number;
  project: ProjectMeta;
  settings?: StatusTreeSettings;
  tag_defs?: TagDef[];
  tracks: Track[];
  nodes: ProgressNode[];
  conflicts?: ConflictRecord[];
  revision: number;
}

// ---------------------------------------------------------------------------
// Flexible DepExpr authoring parser (accepts string, array, shorthand, or canonical)
// ---------------------------------------------------------------------------

export function parseDepExprInput(input: unknown, path = "depends_on"): DepExpr | null {
  if (input === null || input === undefined) {
    return null;
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return null;
    return { kind: "node", id: trimmed };
  }
  if (Array.isArray(input)) {
    const items = input
      .map((item, idx) => parseDepExprInput(item, `${path}[${idx}]`))
      .filter((x): x is DepExpr => x !== null);
    if (items.length === 0) {
      return { kind: "and", items: [] };
    }
    if (items.length === 1) {
      return items[0]!;
    }
    return { kind: "and", items };
  }
  if (typeof input === "object") {
    const obj = input as Record<string, unknown>;

    // Canonical form: { kind: "node" | "and" | "or" | "not", ... }
    if (typeof obj.kind === "string") {
      if (obj.kind === "node" || obj.kind === "task") {
        if (typeof obj.id !== "string" || !obj.id.trim()) {
          throw new Error(`${path}: node dependency requires non-empty string "id"`);
        }
        const accept =
          obj.accept === "settled" || obj.accept === "completed"
            ? obj.accept
            : undefined;
        return accept
          ? { kind: "node", id: obj.id.trim(), accept }
          : { kind: "node", id: obj.id.trim() };
      }
      if (obj.kind === "and" || obj.kind === "or") {
        if (!Array.isArray(obj.items)) {
          throw new Error(`${path}: "${obj.kind}" dependency requires array "items"`);
        }
        const items = obj.items
          .map((item, idx) => parseDepExprInput(item, `${path}.items[${idx}]`))
          .filter((x): x is DepExpr => x !== null);
        return { kind: obj.kind, items };
      }
      if (obj.kind === "not") {
        const inner = parseDepExprInput(obj.item, `${path}.item`);
        if (!inner) {
          throw new Error(`${path}: "not" dependency requires "item"`);
        }
        return { kind: "not", item: inner };
      }
      throw new Error(`${path}: unknown dependency kind "${obj.kind}"`);
    }

    // Shorthand forms: { node: "id", accept?: "settled" }, { and: [...] }, { or: [...] }, { not: ... }
    if (typeof obj.node === "string") {
      const accept =
        obj.accept === "settled" || obj.accept === "completed"
          ? obj.accept
          : undefined;
      return accept
        ? { kind: "node", id: obj.node.trim(), accept }
        : { kind: "node", id: obj.node.trim() };
    }
    if ("and" in obj) {
      if (!Array.isArray(obj.and)) {
        throw new Error(`${path}.and must be an array`);
      }
      const items = obj.and
        .map((item, idx) => parseDepExprInput(item, `${path}.and[${idx}]`))
        .filter((x): x is DepExpr => x !== null);
      return { kind: "and", items };
    }
    if ("or" in obj) {
      if (!Array.isArray(obj.or)) {
        throw new Error(`${path}.or must be an array`);
      }
      const items = obj.or
        .map((item, idx) => parseDepExprInput(item, `${path}.or[${idx}]`))
        .filter((x): x is DepExpr => x !== null);
      return { kind: "or", items };
    }
    if ("not" in obj) {
      const inner = parseDepExprInput(obj.not, `${path}.not`);
      if (!inner) {
        throw new Error(`${path}.not must be a valid dependency expression`);
      }
      return { kind: "not", item: inner };
    }
  }

  throw new Error(`${path}: invalid dependency expression`);
}

/**
 * Serialize canonical DepExpr into clean, compact YAML/JSON authoring form.
 */
export function serializeDepExprCompact(expr: DepExpr | null | undefined): unknown {
  if (!expr) return undefined;
  switch (expr.kind) {
    case "node":
      if (expr.accept && expr.accept !== "completed") {
        return { node: expr.id, accept: expr.accept };
      }
      return expr.id;
    case "and": {
      const serialized = expr.items.map((item) => serializeDepExprCompact(item));
      // Use clean YAML array shorthand when all children are simple or non-array
      const hasNestedArray = serialized.some((s) => Array.isArray(s));
      if (!hasNestedArray && serialized.length > 0) {
        return serialized;
      }
      return { and: serialized };
    }
    case "or":
      return { or: expr.items.map((item) => serializeDepExprCompact(item)) };
    case "not":
      return { not: serializeDepExprCompact(expr.item) };
  }
}

// ---------------------------------------------------------------------------
// Zod Schema for StatusTree documents
// ---------------------------------------------------------------------------

const MetricValueSchema = z.union([z.string(), z.number(), z.boolean()]);

const NodeRelationSchema = z.object({
  to: z.string().min(1),
  type: z.enum(RELATION_TYPES).default("informs"),
  label: z.string().optional(),
});

const ContentBindingSchema = z.object({
  id: z.string().optional(),
  title: z.string().optional(),
  kind: z.enum(CONTENT_KINDS).optional(),
  path: z.string().optional(),
  text: z.string().optional(),
  excerpt: z
    .object({
      start_line: z.number().int().positive().optional(),
      end_line: z.number().int().positive().optional(),
    })
    .optional(),
  caption: z.string().optional(),
  url: z.string().optional(),
});

const TagDefSchema = z.object({
  id: z.string().min(1),
  label: z.string().optional(),
  color: z.string().optional(),
  description: z.string().optional(),
});

const TrackSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  color: z.string().optional(),
  tags: z.array(z.string()).optional(),
  order: z.number().int().default(0),
  archived: z.boolean().optional(),
});

const ReviewCommentSchema = z.object({
  id: z.string().min(1),
  author: z.string().min(1),
  role: z.string().optional(),
  text: z.string().min(1),
  created_at: z.string(),
  resolved: z.boolean().optional(),
});

const RawNodeSchema = z.object({
  id: z.string().min(1),
  track: z.string().min(1),
  title: z.string().min(1),
  kind: z.enum(NODE_KINDS).default("task"),
  status: z.enum(NODE_STATUSES).default("planned"),
  progress: z.number().min(0).max(100).optional(),
  priority: z.enum(PRIORITIES).optional(),
  owner: z.string().optional(),
  active_focus: z.boolean().optional(),
  splice_point: z
    .object({
      enabled: z.boolean().default(true),
      title: z.string().optional(),
      slug: z.string().optional(),
      default_downstream_visibility: z.enum(SPLICE_VISIBILITY_MODES).optional(),
    })
    .optional(),
  display_mode: z.enum(DISPLAY_MODES).optional(),
  content_presentation: z.enum(CONTENT_PRESENTATIONS).optional(),
  markdown: z.string().optional(),
  markdown_file: z.string().optional(),
  summary: z.string().optional(),
  next_action: z.string().optional(),
  stop_reason: z.string().optional(),
  human_note: z.string().optional(),
  reviews: z.array(ReviewCommentSchema).optional(),
  metrics: z.record(z.string(), MetricValueSchema).optional(),
  artifacts: z.array(z.string()).optional(),
  contents: z.array(ContentBindingSchema).optional(),
  tags: z.array(z.string()).optional(),
  depends_on: z.unknown().optional(),
  relations: z.array(NodeRelationSchema).optional(),
  order: z.number().int().default(0),
  node_revision: z.number().int().nonnegative().optional(),
  last_modified_by: z.string().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});

const ProjectMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  root_dir: z.string().optional(),
  default_track: z.string().optional(),
  updated_at: z.string().optional(),
});

const ExportSettingsSchema = z.object({
  default_package_mode: z.enum(EXPORT_PACKAGE_MODES).optional(),
  default_splice_export_mode: z.enum(SPLICE_EXPORT_MODES).optional(),
  max_inline_file_mb: z.number().min(1).max(200).optional(),
  default_display_mode: z.enum(DISPLAY_MODES).optional(),
  default_content_presentation: z.enum(CONTENT_PRESENTATIONS).optional(),
});

const ConcurrencySettingsSchema = z.object({
  auto_merge_non_overlapping: z.boolean().optional(),
  conflict_resolution_mode: z.enum(CONFLICT_RESOLUTION_MODES).optional(),
  coordinator_harness: z.string().optional(),
  ai_auto_apply: z.boolean().optional(),
});

const AiProviderSettingsSchema = z.object({
  preset: z.enum(AI_PROVIDER_PRESET_IDS).optional(),
  protocol: z.enum(AI_PROVIDER_PROTOCOLS).optional(),
  base_url: z.string().optional(),
  model: z.string().optional(),
  api_key_env: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const StatusTreeSettingsSchema = z.object({
  export: ExportSettingsSchema.optional(),
  concurrency: ConcurrencySettingsSchema.optional(),
  ai_provider: AiProviderSettingsSchema.optional(),
});

const ConflictFieldDiffSchema = z.object({
  field: z.string().min(1),
  base: z.unknown().optional(),
  current: z.unknown().optional(),
  incoming: z.unknown().optional(),
});

const ConflictAiSuggestionSchema = z.object({
  merged_values: z.record(z.string(), z.unknown()),
  rationale: z.string(),
  model: z.string(),
  generated_at: z.string(),
});

const ConflictRecordSchema = z.object({
  id: z.string().min(1),
  node_id: z.string().min(1),
  node_title: z.string().min(1),
  status: z.enum(["open", "resolved"]).default("open"),
  created_at: z.string(),
  base_revision: z.number().int().nonnegative(),
  current_revision: z.number().int().nonnegative(),
  current_actor: z.string(),
  incoming_actor: z.string(),
  assigned_coordinator: z.string().optional(),
  fields: z.array(ConflictFieldDiffSchema).default([]),
  auto_merged_fields: z.array(z.string()).optional(),
  ai_suggestion: ConflictAiSuggestionSchema.optional(),
  resolved_at: z.string().optional(),
  resolved_by: z.string().optional(),
  resolution_note: z.string().optional(),
});

const RawStatusTreeDocSchema = z.object({
  version: z.number().int().default(1),
  project: ProjectMetaSchema,
  settings: StatusTreeSettingsSchema.optional(),
  tag_defs: z.array(TagDefSchema).optional(),
  tracks: z.array(TrackSchema).default([]),
  nodes: z.array(RawNodeSchema).default([]),
  conflicts: z.array(ConflictRecordSchema).optional(),
  revision: z.number().int().nonnegative().default(0),
});

export function parseStatusTreeDoc(raw: unknown): StatusTreeDoc {
  const parsed = RawStatusTreeDocSchema.parse(raw);
  const nodes: ProgressNode[] = parsed.nodes.map((n, index) => {
    const dependsOn = parseDepExprInput(n.depends_on, `nodes[${n.id}].depends_on`);
    const tags = normalizeTagList(n.tags);
    return {
      ...n,
      tags: tags.length > 0 ? tags : undefined,
      order: n.order ?? index,
      depends_on: dependsOn,
    };
  });

  return {
    version: parsed.version,
    project: parsed.project,
    settings: parsed.settings,
    tag_defs: parsed.tag_defs && parsed.tag_defs.length > 0 ? parsed.tag_defs : undefined,
    tracks: parsed.tracks.map((t, idx) => {
      const tags = normalizeTagList(t.tags);
      return {
        ...t,
        tags: tags.length > 0 ? tags : undefined,
        order: t.order ?? idx,
      };
    }),
    nodes,
    conflicts: parsed.conflicts?.filter((c) => c.status === "open"),
    revision: parsed.revision,
  };
}

export function serializeStatusTreeDoc(doc: StatusTreeDoc): Record<string, unknown> {
  const cleanObject = <T extends Record<string, unknown>>(obj: T): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v) && v.length === 0) continue;
      if (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0) continue;
      out[k] = v;
    }
    return out;
  };

  const cleanSettings = doc.settings
    ? cleanObject({
        export: doc.settings.export ? cleanObject({ ...doc.settings.export }) : undefined,
        concurrency: doc.settings.concurrency
          ? cleanObject({ ...doc.settings.concurrency })
          : undefined,
        ai_provider: doc.settings.ai_provider
          ? cleanObject({ ...doc.settings.ai_provider })
          : undefined,
      })
    : undefined;

  const openConflicts = (doc.conflicts ?? [])
    .filter((c) => c.status === "open")
    .map((c) => cleanObject({ ...c }));

  return cleanObject({
    version: doc.version,
    revision: doc.revision,
    project: cleanObject({
      id: doc.project.id,
      name: doc.project.name,
      description: doc.project.description,
      root_dir: doc.project.root_dir,
      default_track: doc.project.default_track,
      updated_at: doc.project.updated_at,
    }),
    settings: cleanSettings && Object.keys(cleanSettings).length > 0 ? cleanSettings : undefined,
    tag_defs: doc.tag_defs?.map((td) =>
      cleanObject({
        id: td.id,
        label: td.label,
        color: td.color,
        description: td.description,
      }),
    ),
    tracks: doc.tracks.map((t) =>
      cleanObject({
        id: t.id,
        name: t.name,
        description: t.description,
        color: t.color,
        tags: t.tags,
        order: t.order,
        archived: t.archived ? true : undefined,
      }),
    ),
    nodes: doc.nodes.map((n) =>
      cleanObject({
        id: n.id,
        track: n.track,
        title: n.title,
        kind: n.kind,
        status: n.status,
        progress: n.progress,
        priority: n.priority,
        owner: n.owner,
        active_focus: n.active_focus ? true : undefined,
        splice_point: n.splice_point?.enabled
          ? cleanObject({
              enabled: true,
              title: n.splice_point.title,
              slug: n.splice_point.slug,
              default_downstream_visibility: n.splice_point.default_downstream_visibility,
            })
          : undefined,
        display_mode: n.display_mode,
        content_presentation: n.content_presentation,
        markdown: n.markdown,
        markdown_file: n.markdown_file,
        summary: n.summary,
        next_action: n.next_action,
        stop_reason: n.stop_reason,
        human_note: n.human_note,
        reviews: n.reviews,
        metrics: n.metrics,
        artifacts: n.artifacts,
        contents: n.contents,
        tags: n.tags,
        depends_on: serializeDepExprCompact(n.depends_on),
        relations: n.relations,
        order: n.order,
        node_revision: n.node_revision,
        last_modified_by: n.last_modified_by,
        created_at: n.created_at,
        updated_at: n.updated_at,
      }),
    ),
    conflicts: openConflicts.length > 0 ? openConflicts : undefined,
  });
}
