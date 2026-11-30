/**
 * Shared atomic mutation operations for StatusTree documents.
 * Used identically by CLI, HTTP Server API, and MCP Server so all edits
 * maintain valid references, normalized DepExprs, timestamps, and revisions.
 */

import { normalizeDepExpr, purgeNodeRef } from "./deps.js";
import { evaluateTree } from "./engine.js";
import {
  NODE_STATUSES,
  normalizeTagList,
  type ContentBinding,
  type ContentPresentation,
  type DepExpr,
  type DisplayMode,
  type MetricValue,
  type NodeKind,
  type NodeRelation,
  type NodeStatus,
  type Priority,
  type ProgressNode,
  type ReviewComment,
  type SplicePointConfig,
  type StatusTreeDoc,
  type StatusTreeSettings,
  type Track,
} from "./schema.js";

export interface MutationSummary {
  doc: StatusTreeDoc;
  revision: number;
  changedNodeIds: string[];
  newlyReadyNodeIds: string[];
}

function nowIso(): string {
  return new Date().toISOString();
}

function cloneDoc(doc: StatusTreeDoc): StatusTreeDoc {
  return structuredClone(doc);
}

function finalizeMutation(
  before: StatusTreeDoc,
  after: StatusTreeDoc,
  changedNodeIds: string[],
): MutationSummary {
  const beforeEval = evaluateTree(before);
  after.revision = (before.revision ?? 0) + 1;
  after.project.updated_at = nowIso();
  const afterEval = evaluateTree(after);

  const newlyReadyNodeIds = afterEval.stats.readyFrontierIds.filter(
    (id) => beforeEval.nodesById[id]?.derivedState !== "ready",
  );

  return {
    doc: after,
    revision: after.revision,
    changedNodeIds,
    newlyReadyNodeIds,
  };
}

export interface UpdateNodePatch {
  title?: string;
  track?: string;
  kind?: NodeKind;
  status?: NodeStatus;
  progress?: number | null;
  priority?: Priority;
  owner?: string | null;
  active_focus?: boolean;
  splice_point?: SplicePointConfig | null;
  display_mode?: DisplayMode | null;
  content_presentation?: ContentPresentation | null;
  markdown?: string | null;
  markdown_file?: string | null;
  summary?: string | null;
  next_action?: string | null;
  stop_reason?: string | null;
  human_note?: string | null;
  reviews?: ReviewComment[];
  addReview?: { author: string; role?: string; text: string };
  toggleReviewResolvedId?: string;
  metrics?: Record<string, MetricValue>;
  mergeMetrics?: Record<string, MetricValue>;
  artifacts?: string[];
  addArtifacts?: string[];
  contents?: ContentBinding[];
  addContents?: ContentBinding[];
  tags?: string[];
  addTags?: string[];
  removeTags?: string[];
  /** When true, propagates node's tags (or addTags) to all downstream `depends_on` / `spawns` descendants */
  cascadeTagsToDownstream?: boolean;
  depends_on?: DepExpr | null;
  relations?: NodeRelation[];
}

export function updateNode(
  doc: StatusTreeDoc,
  nodeId: string,
  patch: UpdateNodePatch,
  options: { actor?: string } = {},
): MutationSummary {
  const next = cloneDoc(doc);
  const node = next.nodes.find((n) => n.id === nodeId);
  if (!node) {
    throw new Error(`Node "${nodeId}" does not exist`);
  }

  if (patch.track !== undefined) {
    if (!next.tracks.some((t) => t.id === patch.track)) {
      throw new Error(`Track "${patch.track}" does not exist`);
    }
    node.track = patch.track;
  }
  if (patch.title !== undefined) node.title = patch.title;
  if (patch.kind !== undefined) node.kind = patch.kind;
  if (patch.status !== undefined) {
    if (!NODE_STATUSES.includes(patch.status)) {
      throw new Error(
        `Invalid status "${String(patch.status)}". Valid statuses: ${NODE_STATUSES.join(", ")}`,
      );
    }
    node.status = patch.status;
    if (patch.status === "completed" || patch.status === "ended") {
      node.progress = 100;
      node.active_focus = false;
    } else if (patch.status === "suspended") {
      node.active_focus = false;
    } else if (patch.status === "planned" && patch.progress === undefined) {
      delete node.progress;
    }
  }
  if (patch.progress !== undefined) {
    if (patch.progress === null) delete node.progress;
    else node.progress = Math.max(0, Math.min(100, Math.round(patch.progress)));
  }
  if (patch.priority !== undefined) node.priority = patch.priority;
  if (patch.owner !== undefined) {
    if (patch.owner === null || patch.owner === "") delete node.owner;
    else node.owner = patch.owner;
  }
  if (patch.active_focus !== undefined) {
    node.active_focus = patch.active_focus;
  }
  if (patch.splice_point !== undefined) {
    if (patch.splice_point === null || !patch.splice_point.enabled) {
      delete node.splice_point;
    } else {
      node.splice_point = {
        enabled: true,
        title: patch.splice_point.title?.trim() || undefined,
        slug: patch.splice_point.slug?.trim() || undefined,
        default_downstream_visibility:
          patch.splice_point.default_downstream_visibility ?? "dimmed",
      };
    }
  }
  if (patch.display_mode !== undefined) {
    if (patch.display_mode === null) delete node.display_mode;
    else node.display_mode = patch.display_mode;
  }
  if (patch.content_presentation !== undefined) {
    if (patch.content_presentation === null) delete node.content_presentation;
    else node.content_presentation = patch.content_presentation;
  }
  if (patch.markdown !== undefined) {
    if (patch.markdown === null || patch.markdown === "") delete node.markdown;
    else node.markdown = patch.markdown;
  }
  if (patch.markdown_file !== undefined) {
    if (patch.markdown_file === null || patch.markdown_file === "") delete node.markdown_file;
    else node.markdown_file = patch.markdown_file;
  }
  if (patch.summary !== undefined) {
    if (patch.summary === null || patch.summary === "") delete node.summary;
    else node.summary = patch.summary;
  }
  if (patch.next_action !== undefined) {
    if (patch.next_action === null || patch.next_action === "") delete node.next_action;
    else node.next_action = patch.next_action;
  }
  if (patch.stop_reason !== undefined) {
    if (patch.stop_reason === null || patch.stop_reason === "") delete node.stop_reason;
    else node.stop_reason = patch.stop_reason;
  }
  if (patch.human_note !== undefined) {
    if (patch.human_note === null || patch.human_note === "") delete node.human_note;
    else node.human_note = patch.human_note;
  }
  if (patch.reviews !== undefined) {
    node.reviews = [...patch.reviews];
  }
  if (patch.addReview) {
    const rev: ReviewComment = {
      id: `rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      author: patch.addReview.author.trim() || "审阅者",
      role: patch.addReview.role?.trim() || undefined,
      text: patch.addReview.text.trim(),
      created_at: nowIso(),
      resolved: false,
    };
    node.reviews = [...(node.reviews ?? []), rev];
  }
  if (patch.toggleReviewResolvedId && node.reviews) {
    node.reviews = node.reviews.map((r) =>
      r.id === patch.toggleReviewResolvedId ? { ...r, resolved: !r.resolved } : r,
    );
  }
  if (patch.metrics !== undefined) {
    node.metrics = { ...patch.metrics };
  }
  if (patch.mergeMetrics !== undefined) {
    node.metrics = { ...(node.metrics ?? {}), ...patch.mergeMetrics };
  }
  if (patch.artifacts !== undefined) {
    node.artifacts = [...patch.artifacts];
  }
  if (patch.addArtifacts && patch.addArtifacts.length > 0) {
    const set = new Set(node.artifacts ?? []);
    for (const a of patch.addArtifacts) set.add(a);
    node.artifacts = [...set];
  }
  if (patch.contents !== undefined) {
    node.contents = [...patch.contents];
  }
  if (patch.addContents && patch.addContents.length > 0) {
    node.contents = [...(node.contents ?? []), ...patch.addContents];
  }
  if (patch.tags !== undefined) {
    const clean = normalizeTagList(patch.tags);
    if (clean.length > 0) node.tags = clean;
    else delete node.tags;
  }
  if (patch.addTags && patch.addTags.length > 0) {
    const merged = normalizeTagList([...(node.tags ?? []), ...patch.addTags]);
    if (merged.length > 0) node.tags = merged;
  }
  if (patch.removeTags && patch.removeTags.length > 0) {
    const removeSet = new Set(normalizeTagList(patch.removeTags));
    const remaining = (node.tags ?? []).filter((t) => !removeSet.has(t));
    if (remaining.length > 0) node.tags = remaining;
    else delete node.tags;
  }
  if (patch.depends_on !== undefined) {
    node.depends_on = patch.depends_on ? normalizeDepExpr(patch.depends_on) : null;
  }
  if (patch.relations !== undefined) {
    node.relations = [...patch.relations];
  }

  const now = nowIso();
  node.node_revision = (node.node_revision ?? 0) + 1;
  if (options.actor) node.last_modified_by = options.actor;
  node.updated_at = now;

  const changedNodeIds = [nodeId];
  if (patch.cascadeTagsToDownstream) {
    const tagsToAdd =
      patch.addTags && patch.addTags.length > 0
        ? normalizeTagList(patch.addTags)
        : normalizeTagList(node.tags);
    const tagsToRemove =
      patch.removeTags && patch.removeTags.length > 0
        ? new Set(normalizeTagList(patch.removeTags))
        : null;

    if (tagsToAdd.length > 0 || (tagsToRemove && tagsToRemove.size > 0)) {
      const ev = evaluateTree(next);
      const visited = new Set<string>();
      const queue: string[] = [];
      const enqueue = (id: string) => {
        const nv = ev.nodesById[id];
        if (!nv) return;
        for (const succ of nv.successors) {
          if (!visited.has(succ) && succ !== nodeId) {
            visited.add(succ);
            queue.push(succ);
          }
        }
        for (const soft of nv.softOut) {
          if (soft.type === "spawns" && !visited.has(soft.to) && soft.to !== nodeId) {
            visited.add(soft.to);
            queue.push(soft.to);
          }
        }
      };
      enqueue(nodeId);
      let head = 0;
      while (head < queue.length) {
        enqueue(queue[head++]!);
      }

      for (const descId of visited) {
        const desc = next.nodes.find((n) => n.id === descId);
        if (!desc) continue;
        let nextTags = normalizeTagList([...(desc.tags ?? []), ...tagsToAdd]);
        if (tagsToRemove) {
          nextTags = nextTags.filter((t) => !tagsToRemove.has(t));
        }
        const prevSerialized = JSON.stringify(desc.tags ?? []);
        const nextSerialized = JSON.stringify(nextTags);
        if (prevSerialized !== nextSerialized) {
          if (nextTags.length > 0) desc.tags = nextTags;
          else delete desc.tags;
          desc.node_revision = (desc.node_revision ?? 0) + 1;
          if (options.actor) desc.last_modified_by = options.actor;
          desc.updated_at = now;
          changedNodeIds.push(descId);
        }
      }
    }
  }

  return finalizeMutation(doc, next, changedNodeIds);
}

export function setFocusNode(
  doc: StatusTreeDoc,
  nodeId: string,
  exclusive = true,
): MutationSummary {
  const next = cloneDoc(doc);
  const target = next.nodes.find((n) => n.id === nodeId);
  if (!target) {
    throw new Error(`Node "${nodeId}" does not exist`);
  }
  const changed: string[] = [];
  if (exclusive) {
    for (const n of next.nodes) {
      if (n.id !== nodeId && n.active_focus) {
        n.active_focus = false;
        changed.push(n.id);
      }
    }
  }
  target.active_focus = true;
  target.updated_at = nowIso();
  changed.push(nodeId);
  return finalizeMutation(doc, next, changed);
}

export interface AddNodeInput {
  id: string;
  track: string;
  title: string;
  kind?: NodeKind;
  status?: NodeStatus;
  progress?: number;
  priority?: Priority;
  owner?: string;
  active_focus?: boolean;
  display_mode?: DisplayMode;
  content_presentation?: ContentPresentation;
  markdown?: string;
  markdown_file?: string;
  summary?: string;
  next_action?: string;
  stop_reason?: string;
  human_note?: string;
  metrics?: Record<string, MetricValue>;
  artifacts?: string[];
  contents?: ContentBinding[];
  tags?: string[];
  depends_on?: DepExpr | null;
  relations?: NodeRelation[];
  actor?: string;
}

export function addNode(doc: StatusTreeDoc, input: AddNodeInput): MutationSummary {
  const next = cloneDoc(doc);
  if (next.nodes.some((n) => n.id === input.id)) {
    throw new Error(`Node "${input.id}" already exists`);
  }
  if (!next.tracks.some((t) => t.id === input.track)) {
    // Auto-create track if missing? Better to fail clearly so agents stay explicit.
    throw new Error(
      `Track "${input.track}" does not exist. Available tracks: ${next.tracks.map((t) => t.id).join(", ")}`,
    );
  }
  if (input.status !== undefined && !NODE_STATUSES.includes(input.status)) {
    throw new Error(
      `Invalid status "${String(input.status)}". Valid statuses: ${NODE_STATUSES.join(", ")}`,
    );
  }
  const now = nowIso();
  const maxOrder = next.nodes
    .filter((n) => n.track === input.track)
    .reduce((acc, n) => Math.max(acc, n.order), -1);

  const exportDefaults = next.settings?.export;
  const node: ProgressNode = {
    id: input.id,
    track: input.track,
    title: input.title,
    kind: input.kind ?? "task",
    status: input.status ?? "planned",
    progress: input.progress,
    priority: input.priority,
    owner: input.owner,
    active_focus: input.active_focus,
    display_mode: input.display_mode ?? exportDefaults?.default_display_mode,
    content_presentation:
      input.content_presentation ?? exportDefaults?.default_content_presentation,
    markdown: input.markdown,
    markdown_file: input.markdown_file,
    summary: input.summary,
    next_action: input.next_action,
    stop_reason: input.stop_reason,
    human_note: input.human_note,
    metrics: input.metrics,
    artifacts: input.artifacts,
    contents: input.contents,
    tags: (() => {
      const clean = normalizeTagList(input.tags);
      return clean.length > 0 ? clean : undefined;
    })(),
    depends_on: input.depends_on ? normalizeDepExpr(input.depends_on) : null,
    relations: input.relations,
    order: maxOrder + 1,
    node_revision: 1,
    last_modified_by: input.actor,
    created_at: now,
    updated_at: now,
  };
  next.nodes.push(node);
  return finalizeMutation(doc, next, [node.id]);
}

export function updateSettings(
  doc: StatusTreeDoc,
  patch: Partial<StatusTreeSettings>,
): MutationSummary {
  const next = cloneDoc(doc);
  next.settings = {
    export: {
      ...(next.settings?.export ?? {}),
      ...(patch.export ?? {}),
    },
    concurrency: {
      ...(next.settings?.concurrency ?? {}),
      ...(patch.concurrency ?? {}),
    },
    ai_provider: {
      ...(next.settings?.ai_provider ?? {}),
      ...(patch.ai_provider ?? {}),
    },
  };
  return finalizeMutation(doc, next, []);
}

export function removeNode(
  doc: StatusTreeDoc,
  nodeId: string,
  strategy: "remove_references" | "delete_downstream" = "remove_references",
): MutationSummary {
  const next = cloneDoc(doc);
  if (!next.nodes.some((n) => n.id === nodeId)) {
    throw new Error(`Node "${nodeId}" does not exist`);
  }

  const toDelete = new Set<string>([nodeId]);
  if (strategy === "delete_downstream") {
    const evalBefore = evaluateTree(doc);
    for (const dn of evalBefore.nodesById[nodeId]?.downstreamClosure ?? []) {
      toDelete.add(dn);
    }
  }

  next.nodes = next.nodes.filter((n) => !toDelete.has(n.id));
  const changed = [...toDelete];

  for (const n of next.nodes) {
    let modified = false;
    if (n.depends_on) {
      let expr: DepExpr | null = n.depends_on;
      for (const delId of toDelete) {
        if (expr) expr = purgeNodeRef(expr, delId);
      }
      if (JSON.stringify(expr) !== JSON.stringify(n.depends_on)) {
        n.depends_on = expr;
        modified = true;
      }
    }
    if (n.relations) {
      const filtered = n.relations.filter((r) => !toDelete.has(r.to));
      if (filtered.length !== n.relations.length) {
        n.relations = filtered;
        modified = true;
      }
    }
    if (modified) {
      n.updated_at = nowIso();
      changed.push(n.id);
    }
  }

  return finalizeMutation(doc, next, changed);
}

export function addTrack(
  doc: StatusTreeDoc,
  track: Omit<Track, "order"> & { order?: number },
): MutationSummary {
  const next = cloneDoc(doc);
  if (next.tracks.some((t) => t.id === track.id)) {
    throw new Error(`Track "${track.id}" already exists`);
  }
  const maxOrder = next.tracks.reduce((acc, t) => Math.max(acc, t.order), -1);
  next.tracks.push({
    ...track,
    order: track.order ?? maxOrder + 1,
  });
  return finalizeMutation(doc, next, []);
}
