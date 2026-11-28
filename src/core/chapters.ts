/**
 * Phased Graph Splicing & Multi-Chapter Partitioning Engine ("阶段性拼接图").
 *
 * Allows marking key milestone/decision nodes as `splice_point` boundaries so
 * large topology graphs can either:
 * 1. Be exported as Multi-HTML linked pages (`index.html`, `<slug>.html`, `all.html`)
 *    where clicking a splice point jumps straight into the next HTML file; OR
 * 2. Live inside a single HTML / Live UI where downstream chapters start hidden
 *    or dimmed, and clicking a splice point cleanly reveals the new phase while
 *    letting the viewer hide, dim, or co-display earlier phases.
 */

import type { EvaluatedTree } from "./engine.js";
import type { SpliceVisibilityMode } from "./schema.js";

export interface ChapterInfo {
  /** 0 = initial root phase; 1..k = phases opened by splice points in topological order */
  index: number;
  id: string;
  title: string;
  filename: string;
  /** The splice-point node ID that opens this chapter (null for Chapter 0) */
  anchorNodeId: string | null;
  /** Chapter index that directly precedes this chapter (null for Chapter 0) */
  parentChapterIndex: number | null;
  /** Nodes strictly belonging to this chapter */
  ownNodeIds: string[];
  /** Nodes visible when viewing ONLY this chapter (entry anchor + own nodes) */
  visibleNodeIds: string[];
  /** Splice-point nodes inside this chapter that open later chapters */
  exitSpliceNodeIds: string[];
  /** Default visibility of this chapter before being opened in single-HTML mode */
  defaultVisibility: SpliceVisibilityMode;
}

export interface ChapterPartition {
  hasSplicePoints: boolean;
  chapters: ChapterInfo[];
  spliceNodeIds: string[];
  chapterIndexByNodeId: Record<string, number>;
  chapterByAnchorNodeId: Record<string, ChapterInfo>;
}

export interface SingleHtmlChapterViewState {
  /** "all" displays every chapter at full clarity; "phased" focuses on `activeChapterIndex` */
  mode: "all" | "phased";
  activeChapterIndex: number;
  /** How chapters BEFORE activeChapterIndex are displayed: hidden | dimmed | visible */
  upstreamVisibility: SpliceVisibilityMode;
  /** Optional explicit override for chapters AFTER activeChapterIndex ("default" uses each splice point's config) */
  downstreamVisibility: "default" | SpliceVisibilityMode;
}

export interface ComputedChapterVisibility {
  /** Node IDs included in GraphViewModel (excludes hidden chapters); null means all nodes */
  allowedNodeIds: Set<string> | null;
  /** Node IDs rendered softly dimmed on canvas */
  dimmedNodeIds: Set<string>;
  /** Currently active/focused chapter's primary node IDs (useful for smart zoom!) */
  focusNodeIds: string[];
}

function sanitizeSlug(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || fallback;
}

/**
 * Compute downstream reachability from a splice node including hard dependencies
 * AND soft `spawns` edges (so spawned spinoff topics cleanly travel into the new phase).
 */
function collectSpliceDownstream(evaluated: EvaluatedTree, startNodeId: string): Set<string> {
  const visited = new Set<string>();
  const queue: string[] = [];

  const enqueueChildren = (id: string) => {
    const nv = evaluated.nodesById[id];
    if (!nv) return;
    for (const succ of nv.successors) {
      if (!visited.has(succ) && succ !== startNodeId) {
        visited.add(succ);
        queue.push(succ);
      }
    }
    for (const soft of nv.softOut) {
      if (soft.type === "spawns" && !visited.has(soft.to) && soft.to !== startNodeId) {
        visited.add(soft.to);
        queue.push(soft.to);
      }
    }
  };

  enqueueChildren(startNodeId);
  let head = 0;
  while (head < queue.length) {
    enqueueChildren(queue[head++]!);
  }
  return visited;
}

export function computeChapterPartition(evaluated: EvaluatedTree): ChapterPartition {
  const spliceNodes = evaluated.orderedNodeIds
    .map((id) => evaluated.nodesById[id]!)
    .filter((nv) => nv.node.splice_point?.enabled);

  if (spliceNodes.length === 0) {
    const allIds = [...evaluated.orderedNodeIds];
    const rootChapter: ChapterInfo = {
      index: 0,
      id: "root",
      title: evaluated.doc.project.name || "完整进度图",
      filename: "index.html",
      anchorNodeId: null,
      parentChapterIndex: null,
      ownNodeIds: allIds,
      visibleNodeIds: allIds,
      exitSpliceNodeIds: [],
      defaultVisibility: "visible",
    };
    const chapterIndexByNodeId: Record<string, number> = {};
    for (const id of allIds) chapterIndexByNodeId[id] = 0;
    return {
      hasSplicePoints: false,
      chapters: [rootChapter],
      spliceNodeIds: [],
      chapterIndexByNodeId,
      chapterByAnchorNodeId: {},
    };
  }

  // Sort splice points topologically (depth ascending -> order -> id)
  spliceNodes.sort((a, b) => {
    const da = a.depth ?? 9999;
    const db = b.depth ?? 9999;
    if (da !== db) return da - db;
    if (a.node.order !== b.node.order) return a.node.order - b.node.order;
    return a.node.id.localeCompare(b.node.id);
  });

  const downstreamBySpliceIdx = spliceNodes.map((nv) =>
    collectSpliceDownstream(evaluated, nv.node.id),
  );

  // Assign each node to the deepest (highest-index) splice chapter whose downstream contains it.
  // Note: A splice node S_i itself is NOT in its own downstream, so S_i stays in its preceding
  // chapter as the exit portal, AND is also included in Chapter i's `visibleNodeIds` as the entry bridge!
  const chapterIndexByNodeId: Record<string, number> = {};
  for (const id of evaluated.orderedNodeIds) {
    let assigned = 0;
    for (let i = 0; i < spliceNodes.length; i++) {
      if (downstreamBySpliceIdx[i]!.has(id)) {
        assigned = i + 1;
      }
    }
    chapterIndexByNodeId[id] = assigned;
  }

  const usedFilenames = new Set<string>(["index.html", "all.html"]);
  const chapters: ChapterInfo[] = [];

  // Chapter 0 (Root / Phase 1)
  const rootOwn = evaluated.orderedNodeIds.filter((id) => chapterIndexByNodeId[id] === 0);
  chapters.push({
    index: 0,
    id: "phase-1",
    title: "第一阶段（起始主线）",
    filename: "index.html",
    anchorNodeId: null,
    parentChapterIndex: null,
    ownNodeIds: rootOwn,
    visibleNodeIds: [...rootOwn],
    exitSpliceNodeIds: [],
    defaultVisibility: "visible",
  });

  const chapterByAnchorNodeId: Record<string, ChapterInfo> = {};

  spliceNodes.forEach((nv, idx) => {
    const chapterIndex = idx + 1;
    const cfg = nv.node.splice_point!;
    const baseSlug = sanitizeSlug(cfg.slug || nv.node.id, `phase-${chapterIndex + 1}`);
    let filename = `${baseSlug}.html`;
    let suffix = 2;
    while (usedFilenames.has(filename)) {
      filename = `${baseSlug}-${suffix++}.html`;
    }
    usedFilenames.add(filename);

    const ownNodeIds = evaluated.orderedNodeIds.filter(
      (id) => chapterIndexByNodeId[id] === chapterIndex,
    );
    const parentChapterIndex = chapterIndexByNodeId[nv.node.id] ?? 0;
    // Include the anchor splice node as the entry bridge at the start of this chapter
    const visibleNodeIds = ownNodeIds.includes(nv.node.id)
      ? [...ownNodeIds]
      : [nv.node.id, ...ownNodeIds];

    const info: ChapterInfo = {
      index: chapterIndex,
      id: baseSlug,
      title: cfg.title?.trim() || `第 ${chapterIndex + 1} 阶段：${nv.node.title}`,
      filename,
      anchorNodeId: nv.node.id,
      parentChapterIndex,
      ownNodeIds,
      visibleNodeIds,
      exitSpliceNodeIds: [],
      defaultVisibility: cfg.default_downstream_visibility ?? "dimmed",
    };

    chapters.push(info);
    chapterByAnchorNodeId[nv.node.id] = info;

    // Register this splice node as an exit portal in its parent chapter
    const parentChapter = chapters[parentChapterIndex];
    if (parentChapter) {
      parentChapter.exitSpliceNodeIds.push(nv.node.id);
    }
  });

  return {
    hasSplicePoints: true,
    chapters,
    spliceNodeIds: spliceNodes.map((nv) => nv.node.id),
    chapterIndexByNodeId,
    chapterByAnchorNodeId,
  };
}

/**
 * Resolve which nodes are included vs dimmed in Single-HTML / Live UI phased reveal mode.
 */
export function computeChapterVisibility(
  partition: ChapterPartition,
  state: SingleHtmlChapterViewState,
): ComputedChapterVisibility {
  if (!partition.hasSplicePoints || state.mode === "all") {
    return {
      allowedNodeIds: null,
      dimmedNodeIds: new Set<string>(),
      focusNodeIds: partition.chapters.flatMap((c) => c.ownNodeIds),
    };
  }

  const activeIdx = Math.max(
    0,
    Math.min(partition.chapters.length - 1, state.activeChapterIndex),
  );
  const activeChapter = partition.chapters[activeIdx]!;

  const allowed = new Set<string>();
  const dimmed = new Set<string>();

  for (const ch of partition.chapters) {
    let vis: SpliceVisibilityMode;
    if (ch.index === activeIdx) {
      vis = "visible";
    } else if (ch.index < activeIdx) {
      vis = state.upstreamVisibility;
    } else {
      vis =
        state.downstreamVisibility === "default"
          ? ch.defaultVisibility
          : state.downstreamVisibility;
    }

    if (vis === "hidden") continue;

    for (const id of ch.ownNodeIds) {
      allowed.add(id);
      if (vis === "dimmed") {
        dimmed.add(id);
      }
    }
  }

  // Always include the active chapter's entry anchor node at full visibility so the
  // splice boundary stays crisp even when upstream phases are hidden or dimmed!
  if (activeChapter.anchorNodeId) {
    allowed.add(activeChapter.anchorNodeId);
    dimmed.delete(activeChapter.anchorNodeId);
  }

  return {
    allowedNodeIds: allowed,
    dimmedNodeIds: dimmed,
    focusNodeIds: activeChapter.visibleNodeIds,
  };
}
