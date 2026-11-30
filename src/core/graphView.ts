/**
 * Topology Graph ViewModel builder.
 *
 * Directly migrated from saGraph's `view.rs::build_graph` + `GraphApp.svelte::filteredNodeIds`,
 * extended with:
 * - Explicit AND / OR / NOT logic gate nodes & edge typing
 * - Soft research/engineering lineage edges (informs / spawns / refutes / supersedes)
 * - Track filtering with automatic upstream external-dependency inclusion (dashed external nodes)
 * - Health diagnostics mode (invalid / cycle / stopped / warnings)
 * - Critical path & "You Are Here" focus markers
 */

import type { EvaluatedTree } from "./engine.js";
import type { DepExpr, DerivedState, NodeKind, RelationType } from "./schema.js";
import { computeChapterPartition, type ChapterPartition } from "./chapters.js";

export type GateKind = "and" | "or" | "not";

export type GraphNodeVM =
  | {
      type: "node";
      id: string; // e.g. "n:step0-consistency"
      nodeId: string;
      trackId: string;
      trackColor?: string;
      label: string;
      kind: NodeKind;
      state: DerivedState;
      progress?: number;
      owner?: string;
      activeFocus: boolean;
      onCriticalPath: boolean;
      external: boolean;
      unlocksCount: number;
      warningCount: number;
      blockerSummary: string | null;
      summary?: string;
      tags: string[];
      ownTags: string[];
      isSplicePoint?: boolean;
      spliceChapterIndex?: number;
      spliceChapterTitle?: string;
      spliceDownstreamCount?: number;
    }
  | {
      type: "gate";
      id: string; // e.g. "g:0"
      gateKind: GateKind;
      label: string;
    };

export type GraphEdgeType =
  | "and"
  | "or"
  | "not"
  | "direct"
  | "settled"
  | "informs"
  | "spawns"
  | "refutes"
  | "supersedes";

export interface GraphEdgeVM {
  id: string;
  from: string;
  to: string;
  edgeType: GraphEdgeType;
  soft: boolean;
  label?: string;
  onCriticalPath: boolean;
}

export interface GraphViewModel {
  nodes: GraphNodeVM[];
  edges: GraphEdgeVM[];
}

export type TagMatchMode = "any" | "all";

export function nodeMatchesTagFilter(
  nodeTags: readonly string[],
  tagIds: readonly string[],
  mode: TagMatchMode = "any",
): boolean {
  if (tagIds.length === 0) return true;
  if (nodeTags.length === 0) return false;
  const set = new Set(nodeTags);
  return mode === "all"
    ? tagIds.every((t) => set.has(t))
    : tagIds.some((t) => set.has(t));
}

export interface GraphFilterOptions {
  trackId?: string | null;
  tagIds?: string[] | null;
  tagMatchMode?: TagMatchMode;
  healthMode?: boolean;
  includeSoftEdges?: boolean;
  hideDeferred?: boolean;
  /** Optional chapter/splice node whitelist: hides nodes outside this set cleanly */
  allowedNodeIds?: Set<string> | string[] | null;
}

const NODE_PREFIX = "n:";
export const toGraphNodeId = (nodeId: string) => `${NODE_PREFIX}${nodeId}`;

export function buildGraphViewModel(
  evaluated: EvaluatedTree,
  options: GraphFilterOptions = {},
): GraphViewModel {
  const {
    trackId = null,
    tagIds = null,
    tagMatchMode = "any",
    healthMode = false,
    includeSoftEdges = true,
    hideDeferred = false,
    allowedNodeIds = null,
  } = options;
  const activeTagIds = tagIds && tagIds.length > 0 ? tagIds : null;

  const allowedRawSet =
    allowedNodeIds === null
      ? null
      : allowedNodeIds instanceof Set
        ? allowedNodeIds
        : new Set(allowedNodeIds);

  const chapterPartition = computeChapterPartition(evaluated);

  const trackColorById = new Map<string, string | undefined>();
  for (const t of evaluated.doc.tracks) {
    trackColorById.set(t.id, t.color);
  }

  const allNodes: GraphNodeVM[] = [];
  const allEdges: GraphEdgeVM[] = [];
  let gateCounter = 0;
  let edgeCounter = 0;

  const criticalSet = new Set(evaluated.stats.criticalPath);

  // 1. Emit primary progress nodes
  for (const id of evaluated.orderedNodeIds) {
    const nv = evaluated.nodesById[id]!;
    if (hideDeferred && nv.derivedState === "deferred") continue;
    const openedChapter = chapterPartition.chapterByAnchorNodeId[id];
    allNodes.push({
      type: "node",
      id: toGraphNodeId(id),
      nodeId: id,
      trackId: nv.node.track,
      trackColor: trackColorById.get(nv.node.track),
      label: nv.node.title,
      kind: nv.node.kind,
      state: nv.derivedState,
      progress: nv.node.progress,
      owner: nv.node.owner,
      activeFocus: Boolean(nv.node.active_focus),
      onCriticalPath: nv.onCriticalPath,
      external: false,
      unlocksCount: nv.unlocksCount,
      warningCount: nv.warnings.length,
      blockerSummary: nv.blockerSummary,
      summary: nv.node.summary,
      tags: nv.effectiveTags,
      ownTags: nv.node.tags ?? [],
      isSplicePoint: Boolean(openedChapter),
      spliceChapterIndex: openedChapter?.index,
      spliceChapterTitle: openedChapter?.title,
      spliceDownstreamCount: openedChapter?.ownNodeIds.length,
    });
  }

  const emittedGraphNodeIds = new Set(allNodes.map((n) => n.id));
  const gateKindMap = new Map<string, GateKind>();

  // 2. Recursively expand DepExpr into explicit Gate nodes + Edges (exact saGraph algorithm)
  function expandExpr(
    expr: DepExpr,
    parentGraphId: string,
    targetNodeId: string,
    inheritedEdgeType: "direct" | "and" | "or" | "not",
  ) {
    switch (expr.kind) {
      case "node": {
        const srcGraphId = toGraphNodeId(expr.id);
        if (!emittedGraphNodeIds.has(srcGraphId)) return;
        const isCrit =
          inheritedEdgeType !== "not" &&
          criticalSet.has(expr.id) &&
          criticalSet.has(targetNodeId);
        const edgeType: GraphEdgeType =
          inheritedEdgeType === "not"
            ? "not"
            : inheritedEdgeType === "or"
              ? "or"
              : expr.accept === "settled"
                ? "settled"
                : inheritedEdgeType === "and"
                  ? "and"
                  : "direct";
        allEdges.push({
          id: `e:${edgeCounter++}`,
          from: srcGraphId,
          to: parentGraphId,
          edgeType,
          soft: false,
          label: expr.accept === "settled" ? "settled" : undefined,
          onCriticalPath: isCrit,
        });
        return;
      }
      case "and":
      case "or": {
        const gateId = `g:${gateCounter++}`;
        const kind: GateKind = expr.kind;
        gateKindMap.set(gateId, kind);
        allNodes.push({
          type: "gate",
          id: gateId,
          gateKind: kind,
          label: kind === "and" ? "AND" : "OR",
        });
        const outEdgeType: GraphEdgeType =
          inheritedEdgeType === "not" ? "not" : kind;
        allEdges.push({
          id: `e:${edgeCounter++}`,
          from: gateId,
          to: parentGraphId,
          edgeType: outEdgeType,
          soft: false,
          onCriticalPath: false,
        });
        for (const item of expr.items) {
          expandExpr(item, gateId, targetNodeId, kind);
        }
        return;
      }
      case "not": {
        const gateId = `g:${gateCounter++}`;
        gateKindMap.set(gateId, "not");
        allNodes.push({
          type: "gate",
          id: gateId,
          gateKind: "not",
          label: "NOT",
        });
        allEdges.push({
          id: `e:${edgeCounter++}`,
          from: gateId,
          to: parentGraphId,
          edgeType: "not",
          soft: false,
          onCriticalPath: false,
        });
        expandExpr(expr.item, gateId, targetNodeId, "not");
        return;
      }
    }
  }

  for (const id of evaluated.orderedNodeIds) {
    const nv = evaluated.nodesById[id]!;
    const targetGraphId = toGraphNodeId(id);
    if (!emittedGraphNodeIds.has(targetGraphId)) continue;
    if (nv.node.depends_on) {
      expandExpr(nv.node.depends_on, targetGraphId, id, "direct");
    }
  }

  // 3. Emit soft lineage edges (informs / spawns / refutes / supersedes)
  if (includeSoftEdges) {
    const SOFT_DEFAULT_LABELS: Record<RelationType, string> = {
      informs: "启发",
      spawns: "派生",
      refutes: "证伪",
      supersedes: "替代",
    };
    for (const id of evaluated.orderedNodeIds) {
      const nv = evaluated.nodesById[id]!;
      const srcGraphId = toGraphNodeId(id);
      if (!emittedGraphNodeIds.has(srcGraphId)) continue;
      for (const rel of nv.softOut) {
        const dstGraphId = toGraphNodeId(rel.to);
        if (!emittedGraphNodeIds.has(dstGraphId)) continue;
        allEdges.push({
          id: `e:${edgeCounter++}`,
          from: srcGraphId,
          to: dstGraphId,
          edgeType: rel.type,
          soft: true,
          label: rel.label ?? SOFT_DEFAULT_LABELS[rel.type],
          onCriticalPath: false,
        });
      }
    }
  }

  // 4. Filter visible graph nodes (migrated from saGraph GraphApp.svelte::filteredNodeIds)
  let visibleIds: Set<string>;
  let primaryNodeIds: Set<string> | null = null;

  if (healthMode) {
    visibleIds = new Set(
      allNodes
        .filter(
          (n) =>
            n.type === "node" &&
            (n.state === "invalid" ||
              n.state === "stopped" ||
              n.warningCount > 0),
        )
        .map((n) => n.id),
    );
  } else if (!trackId && !activeTagIds) {
    visibleIds = new Set(allNodes.map((n) => n.id));
  } else {
    // Primary nodes matching selected track & tags + transitive upstream hard dependencies (and gates)
    primaryNodeIds = new Set(
      allNodes
        .filter((n) => {
          if (n.type !== "node") return false;
          if (trackId && n.trackId !== trackId) return false;
          if (activeTagIds && !nodeMatchesTagFilter(n.tags, activeTagIds, tagMatchMode)) {
            return false;
          }
          return true;
        })
        .map((n) => n.id),
    );
    const dependsOn = new Map<string, string[]>();
    for (const e of allEdges) {
      if (e.soft) continue;
      const list = dependsOn.get(e.to) ?? [];
      list.push(e.from);
      dependsOn.set(e.to, list);
    }
    visibleIds = new Set(primaryNodeIds);
    const queue = [...primaryNodeIds];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++]!;
      for (const src of dependsOn.get(cur) ?? []) {
        if (!visibleIds.has(src)) {
          visibleIds.add(src);
          queue.push(src);
        }
      }
    }
  }

  // 5. Apply optional chapter/splice visibility whitelist while pruning dangling gates
  if (allowedRawSet) {
    for (const n of allNodes) {
      if (n.type === "node" && !allowedRawSet.has(n.nodeId)) {
        visibleIds.delete(n.id);
      }
    }
    // Prune any logic gate whose inputs or outputs are no longer connected inside visibleIds
    let pruned = true;
    while (pruned) {
      pruned = false;
      for (const n of allNodes) {
        if (n.type !== "gate" || !visibleIds.has(n.id)) continue;
        const hasIn = allEdges.some(
          (e) => e.to === n.id && visibleIds.has(e.from),
        );
        const hasOut = allEdges.some(
          (e) => e.from === n.id && visibleIds.has(e.to),
        );
        if (!hasIn || !hasOut) {
          visibleIds.delete(n.id);
          pruned = true;
        }
      }
    }
  }

  const filteredNodes: GraphNodeVM[] = allNodes
    .filter((n) => visibleIds.has(n.id))
    .map((n) => {
      if (n.type === "node" && primaryNodeIds !== null) {
        return { ...n, external: !primaryNodeIds.has(n.id) };
      }
      return n;
    });

  const filteredEdges = allEdges.filter(
    (e) => visibleIds.has(e.from) && visibleIds.has(e.to),
  );

  return {
    nodes: filteredNodes,
    edges: filteredEdges,
  };
}

export interface TaskChainOptions {
  /** Include soft relations (`spawns` transitively; `informs`/`refutes`/`supersedes` 1-hop). Default: true */
  includeSoftEdges?: boolean;
  /** Include all nodes belonging to the same track as `targetNodeId`. Default: true */
  includeSameTrack?: boolean;
  /** Optional chapter partition: if `targetNodeId` is a splice anchor, include the chapter it opens */
  chapterPartition?: ChapterPartition | null;
}

/**
 * Collect the full task & causal chain around `targetNodeId`:
 * - `targetNodeId` itself
 * - All nodes in the same track (`node.track === target.node.track`)
 * - Full transitive upstream closure (hard `depends_on` + incoming `spawns`)
 * - Full transitive downstream closure (hard `depends_on` + outgoing `spawns`)
 * - Direct 1-hop soft cross-references (`informs` / `refutes` / `supersedes`) without feedback-loop explosion
 * - If `targetNodeId` is a splice-point portal, all nodes of the chapter it opens
 */
export function collectTaskChainNodeIds(
  evaluated: EvaluatedTree,
  targetNodeId: string,
  options: TaskChainOptions = {},
): Set<string> {
  const {
    includeSoftEdges = true,
    includeSameTrack = true,
    chapterPartition = null,
  } = options;

  const target = evaluated.nodesById[targetNodeId];
  if (!target) return new Set<string>();

  const result = new Set<string>([targetNodeId]);

  // 1. Transitive upstream along hard dependencies + incoming `spawns`
  const upQueue: string[] = [targetNodeId];
  const seenUp = new Set<string>([targetNodeId]);
  for (let i = 0; i < upQueue.length; i++) {
    const curId = upQueue[i]!;
    const nv = evaluated.nodesById[curId];
    if (!nv) continue;
    for (const pred of nv.predecessors) {
      if (!seenUp.has(pred)) {
        seenUp.add(pred);
        result.add(pred);
        upQueue.push(pred);
      }
    }
    if (includeSoftEdges) {
      for (const rel of nv.softIn) {
        if (rel.type === "spawns" && !seenUp.has(rel.from)) {
          seenUp.add(rel.from);
          result.add(rel.from);
          upQueue.push(rel.from);
        }
      }
    }
  }

  // 2. Transitive downstream along hard dependencies + outgoing `spawns`
  const downQueue: string[] = [targetNodeId];
  const seenDown = new Set<string>([targetNodeId]);
  for (let i = 0; i < downQueue.length; i++) {
    const curId = downQueue[i]!;
    const nv = evaluated.nodesById[curId];
    if (!nv) continue;
    for (const succ of nv.successors) {
      if (!seenDown.has(succ)) {
        seenDown.add(succ);
        result.add(succ);
        downQueue.push(succ);
      }
    }
    if (includeSoftEdges) {
      for (const rel of nv.softOut) {
        if (rel.type === "spawns" && !seenDown.has(rel.to)) {
          seenDown.add(rel.to);
          result.add(rel.to);
          downQueue.push(rel.to);
        }
      }
    }
  }

  // 3. Direct 1-hop soft cross-references on the target node itself
  if (includeSoftEdges) {
    for (const rel of target.softIn) result.add(rel.from);
    for (const rel of target.softOut) result.add(rel.to);
  }

  // 4. All sibling nodes belonging to the same task track
  if (includeSameTrack) {
    const trackId = target.node.track;
    for (const id of evaluated.orderedNodeIds) {
      if (evaluated.nodesById[id]?.node.track === trackId) {
        result.add(id);
      }
    }
  }

  // 5. If target node is a splice-point boundary, include the chapter it opens
  if (chapterPartition?.hasSplicePoints) {
    const opened = chapterPartition.chapterByAnchorNodeId[targetNodeId];
    if (opened) {
      for (const id of opened.visibleNodeIds) {
        result.add(id);
      }
    }
  }

  return result;
}

export interface GraphTaskChainIds {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
}

/**
 * Resolve exact GraphViewModel element IDs (`n:...` progress nodes, `g:...` logic gates,
 * and `e:...` edges) belonging to `targetNodeId`'s task chain.
 */
export function collectGraphTaskChainIds(
  evaluated: EvaluatedTree,
  graph: GraphViewModel,
  targetNodeId: string,
  options: TaskChainOptions = {},
): GraphTaskChainIds {
  const rawNodeIds = collectTaskChainNodeIds(evaluated, targetNodeId, options);
  const graphNodeIds = new Set<string>();
  const gateIds = new Set<string>();

  for (const n of graph.nodes) {
    if (n.type === "node") {
      if (rawNodeIds.has(n.nodeId)) {
        graphNodeIds.add(n.id);
      }
    } else {
      gateIds.add(n.id);
    }
  }

  if (gateIds.size > 0) {
    const inMap = new Map<string, string[]>();
    const outMap = new Map<string, string[]>();
    for (const e of graph.edges) {
      if (e.soft) continue;
      const inList = inMap.get(e.to) ?? [];
      inList.push(e.from);
      inMap.set(e.to, inList);

      const outList = outMap.get(e.from) ?? [];
      outList.push(e.to);
      outMap.set(e.from, outList);
    }

    const hasChainInput = new Set<string>();
    let changed = true;
    while (changed) {
      changed = false;
      for (const gid of gateIds) {
        if (hasChainInput.has(gid)) continue;
        const inputs = inMap.get(gid) ?? [];
        if (inputs.some((src) => graphNodeIds.has(src) || hasChainInput.has(src))) {
          hasChainInput.add(gid);
          changed = true;
        }
      }
    }

    const hasChainOutput = new Set<string>();
    changed = true;
    while (changed) {
      changed = false;
      for (const gid of gateIds) {
        if (hasChainOutput.has(gid)) continue;
        const outputs = outMap.get(gid) ?? [];
        if (outputs.some((dst) => graphNodeIds.has(dst) || hasChainOutput.has(dst))) {
          hasChainOutput.add(gid);
          changed = true;
        }
      }
    }

    for (const gid of gateIds) {
      if (hasChainInput.has(gid) && hasChainOutput.has(gid)) {
        graphNodeIds.add(gid);
      }
    }
  }

  const graphEdgeIds = new Set<string>();
  for (const e of graph.edges) {
    if (graphNodeIds.has(e.from) && graphNodeIds.has(e.to)) {
      graphEdgeIds.add(e.id);
    }
  }

  return { nodeIds: graphNodeIds, edgeIds: graphEdgeIds };
}
