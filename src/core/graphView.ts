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
import { computeChapterPartition } from "./chapters.js";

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

export interface GraphFilterOptions {
  trackId?: string | null;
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
    healthMode = false,
    includeSoftEdges = true,
    hideDeferred = false,
    allowedNodeIds = null,
  } = options;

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
  } else if (!trackId) {
    visibleIds = new Set(allNodes.map((n) => n.id));
  } else {
    // Primary nodes in selected track + transitive upstream hard dependencies (and gates)
    const primary = new Set(
      allNodes
        .filter((n) => n.type === "node" && n.trackId === trackId)
        .map((n) => n.id),
    );
    const dependsOn = new Map<string, string[]>();
    for (const e of allEdges) {
      if (e.soft) continue;
      const list = dependsOn.get(e.to) ?? [];
      list.push(e.from);
      dependsOn.set(e.to, list);
    }
    visibleIds = new Set(primary);
    const queue = [...primary];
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
      if (n.type === "node" && trackId !== null) {
        return { ...n, external: n.trackId !== trackId };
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
