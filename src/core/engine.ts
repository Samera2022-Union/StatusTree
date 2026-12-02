/**
 * Core DAG evaluation & progress analytics engine.
 *
 * Pure isomorphic TypeScript (zero Node/FS dependencies) migrated and evolved
 * from saGraph's `crates/sagraph-core/src/dependency.rs` and `view.rs`.
 */

import {
  collectLeaves,
  exprContainsNot,
  exprHasEmptyGroup,
  isLeafSatisfied,
  isSatisfied,
} from "./deps.js";
import {
  normalizeTagList,
  resolveTagColor,
  resolveTagLabel,
  type DepAccept,
  type DepExpr,
  type DerivedState,
  type NodeRelation,
  type NodeStatus,
  type Priority,
  type ProgressNode,
  type StatusTreeDoc,
  type Track,
} from "./schema.js";

export type InvalidReason =
  | { kind: "missing_reference"; refId: string }
  | { kind: "self_reference" }
  | { kind: "empty_logic_group" }
  | { kind: "missing_track"; trackId: string };

export type NodeWarning =
  | { kind: "cycle"; path: string[] }
  | { kind: "missing_reference"; refId: string }
  | { kind: "self_reference" }
  | { kind: "empty_logic_group" }
  | { kind: "missing_track"; trackId: string }
  | { kind: "prereq_reopened"; prereqId: string }
  | { kind: "prereq_unsatisfied_while_active"; prereqIds: string[] }
  | { kind: "legacy_not" }
  | { kind: "stop_point"; reason?: string }
  | { kind: "ended_has_active_downstream"; activeNodeIds: string[] }
  | { kind: "missing_artifact"; path: string }
  | { kind: "stale_vs_artifact"; path: string; artifactMtime: string }
  | { kind: "conflict"; conflictId: string; incomingActor: string; fields: string[] };

export interface ArtifactCheck {
  path: string;
  resolvedPath: string;
  exists: boolean;
  mtime?: string;
  sizeBytes?: number;
  isNewerThanNode?: boolean;
}

export interface BlockerInfo {
  nodeId: string;
  trackId: string;
  title: string;
  status: NodeStatus;
  accept: DepAccept;
  satisfied: boolean;
}

export interface SoftEdgeRef {
  from: string;
  to: string;
  type: NodeRelation["type"];
  label?: string;
}

export interface NodeEvalView {
  node: ProgressNode;
  derivedState: DerivedState;
  locked: boolean;
  depth: number | null; // null if part of a cycle
  onCriticalPath: boolean;
  blockerSummary: string | null;
  blockers: BlockerInfo[];
  unlocksNodeIds: string[];
  unlocksCount: number;
  predecessors: string[];
  successors: string[];
  upstreamClosure: string[];
  downstreamClosure: string[];
  softOut: SoftEdgeRef[];
  softIn: SoftEdgeRef[];
  warnings: NodeWarning[];
  isObsolete: boolean;
  artifactChecks: ArtifactCheck[];
  /** Effective tags = deduplicated union of track.tags and node.tags */
  effectiveTags: string[];
}

export interface TagSummaryItem {
  id: string;
  label: string;
  color: string;
  count: number;
  nodeIds: string[];
}

export interface TrackEvalView {
  track: Track;
  nodes: NodeEvalView[];
  counts: Record<DerivedState, number>;
  total: number;
  activeCount: number;
  completionRatio: number; // completed / (total - deferred)
  fullyCompleted: boolean;
}

export interface TreeStats {
  total: number;
  counts: Record<DerivedState, number>;
  completionRatio: number;
  activeFocusIds: string[];
  baselineIds: string[];
  inProgressIds: string[];
  suspendedIds: string[];
  waitingReviewIds: string[];
  readyFrontierIds: string[];
  stoppedIds: string[];
  endedIds: string[];
  warningNodeIds: string[];
  openConflictsCount: number;
  cyclePaths: string[][];
  criticalPath: string[];
  maxDepth: number;
  healthy: boolean;
  tagSummary: TagSummaryItem[];
}

export interface EvaluatedTree {
  doc: StatusTreeDoc;
  nodesById: Record<string, NodeEvalView>;
  orderedNodeIds: string[];
  tracks: TrackEvalView[];
  stats: TreeStats;
}

export interface EvaluateOptions {
  /** Optional artifact disk inspection results keyed by node ID. */
  artifactChecksByNode?: Record<string, ArtifactCheck[]>;
}

const PRIORITY_WEIGHT: Record<Priority, number> = {
  critical: 4,
  high: 3,
  normal: 2,
  low: 1,
};

function emptyCounts(): Record<DerivedState, number> {
  return {
    completed: 0,
    ended: 0,
    baseline: 0,
    in_progress: 0,
    suspended: 0,
    waiting_review: 0,
    ready: 0,
    blocked: 0,
    stopped: 0,
    deferred: 0,
    invalid: 0,
  };
}

/**
 * Kahn's topological sort + DFS representative cycle extraction.
 * Directly migrated from saGraph `dependency.rs::detect_cycles`.
 */
export function detectCycles(
  nodes: readonly ProgressNode[],
  successors: ReadonlyMap<string, string[]>,
): string[][] {
  const predecessors = new Map<string, string[]>();
  for (const [dep, dependents] of successors.entries()) {
    for (const dependent of dependents) {
      const list = predecessors.get(dependent) ?? [];
      list.push(dep);
      predecessors.set(dependent, list);
    }
  }

  const indegree = new Map<string, number>();
  const queue: string[] = [];
  for (const node of nodes) {
    const deg = predecessors.get(node.id)?.length ?? 0;
    indegree.set(node.id, deg);
    if (deg === 0) queue.push(node.id);
  }

  const removed = new Set<string>();
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    removed.add(cur);
    for (const succ of successors.get(cur) ?? []) {
      const nextDeg = (indegree.get(succ) ?? 1) - 1;
      indegree.set(succ, nextDeg);
      if (nextDeg === 0) queue.push(succ);
    }
  }

  const remaining = new Set<string>(
    nodes.map((n) => n.id).filter((id) => !removed.has(id)),
  );
  if (remaining.size === 0) return [];

  const cycles: string[][] = [];
  const visited = new Set<string>();

  for (const start of remaining) {
    if (visited.has(start)) continue;
    const path = findCycleFrom(start, remaining, successors);
    if (path) {
      for (const id of path) visited.add(id);
      cycles.push(path);
    } else {
      visited.add(start);
    }
  }
  return cycles;
}

function findCycleFrom(
  start: string,
  remaining: ReadonlySet<string>,
  successors: ReadonlyMap<string, string[]>,
): string[] | null {
  const stack: Array<{ cur: string; path: string[] }> = [
    { cur: start, path: [start] },
  ];
  while (stack.length > 0) {
    const { cur, path } = stack.pop()!;
    for (const s of successors.get(cur) ?? []) {
      if (!remaining.has(s)) continue;
      if (s === start) return path;
      if (path.includes(s)) continue;
      stack.push({ cur: s, path: [...path, s] });
    }
  }
  return null;
}

/**
 * Longest-path topological depth from any source node (migrated from saGraph `compute_depths`).
 * Nodes inside cycles get `null`.
 */
export function computeDepths(
  nodes: readonly ProgressNode[],
  predecessors: ReadonlyMap<string, string[]>,
  successors: ReadonlyMap<string, string[]>,
): Map<string, number | null> {
  const depth = new Map<string, number | null>();
  const indegree = new Map<string, number>();
  const queue: string[] = [];

  for (const n of nodes) {
    depth.set(n.id, 0);
    const deg = predecessors.get(n.id)?.length ?? 0;
    indegree.set(n.id, deg);
    if (deg === 0) queue.push(n.id);
  }

  const processed = new Set<string>();
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    processed.add(cur);
    const curDepth = depth.get(cur) ?? 0;
    for (const s of successors.get(cur) ?? []) {
      const prev = depth.get(s) ?? 0;
      if (curDepth + 1 > prev) {
        depth.set(s, curDepth + 1);
      }
      const deg = (indegree.get(s) ?? 1) - 1;
      indegree.set(s, deg);
      if (deg === 0) queue.push(s);
    }
  }

  for (const n of nodes) {
    if (!processed.has(n.id)) {
      depth.set(n.id, null);
    }
  }
  return depth;
}

/**
 * Compute longest unfinished DAG chain (Critical Path) over non-completed, non-deferred nodes.
 */
function computeCriticalPath(
  nodes: readonly ProgressNode[],
  predecessors: ReadonlyMap<string, string[]>,
  depths: ReadonlyMap<string, number | null>,
): string[] {
  const activeIds = new Set(
    nodes
      .filter(
        (n) =>
          n.status !== "completed" &&
          n.status !== "deferred" &&
          depths.get(n.id) !== null,
      )
      .map((n) => n.id),
  );
  if (activeIds.size === 0) return [];

  // Process in increasing topological depth order
  const sorted = [...activeIds].sort((a, b) => {
    const da = depths.get(a) ?? 0;
    const db = depths.get(b) ?? 0;
    return da - db || a.localeCompare(b);
  });

  const bestLen = new Map<string, number>();
  const bestPrev = new Map<string, string | null>();
  let endNode: string | null = null;
  let maxLen = 0;

  for (const id of sorted) {
    let len = 1;
    let prev: string | null = null;
    for (const p of predecessors.get(id) ?? []) {
      if (!activeIds.has(p)) continue;
      const cand = (bestLen.get(p) ?? 0) + 1;
      if (cand > len) {
        len = cand;
        prev = p;
      }
    }
    bestLen.set(id, len);
    bestPrev.set(id, prev);
    if (len > maxLen) {
      maxLen = len;
      endNode = id;
    }
  }

  const path: string[] = [];
  let cur = endNode;
  while (cur) {
    path.push(cur);
    cur = bestPrev.get(cur) ?? null;
  }
  path.reverse();
  return path;
}

function transitiveClosure(
  startId: string,
  adjacency: ReadonlyMap<string, string[]>,
): string[] {
  const seen = new Set<string>();
  const order: string[] = [];
  const stack = [startId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const next of adjacency.get(cur) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        order.push(next);
        stack.push(next);
      }
    }
  }
  return order;
}

function buildBlockerSummary(
  node: ProgressNode,
  nodesById: ReadonlyMap<string, ProgressNode>,
  statusById: ReadonlyMap<string, NodeStatus>,
): { summary: string | null; blockers: BlockerInfo[] } {
  const expr = node.depends_on;
  if (!expr) return { summary: null, blockers: [] };

  const titleOf = (id: string) => nodesById.get(id)?.title ?? `已删除节点(${id})`;
  const makeInfo = (id: string, accept: DepAccept): BlockerInfo => {
    const target = nodesById.get(id);
    const st = target?.status ?? "planned";
    return {
      nodeId: id,
      trackId: target?.track ?? "",
      title: titleOf(id),
      status: st,
      accept,
      satisfied: isLeafSatisfied(st, accept),
    };
  };

  const allLeaves = collectLeaves(expr);
  const dedupMap = new Map<string, DepAccept>();
  for (const leaf of allLeaves) {
    if (!dedupMap.has(leaf.id)) {
      dedupMap.set(leaf.id, leaf.accept);
    }
  }

  const unsatisfied = [...dedupMap.entries()]
    .filter(([id, accept]) => !isLeafSatisfied(statusById.get(id), accept))
    .map(([id, accept]) => makeInfo(id, accept));

  if (expr.kind === "node") {
    if (unsatisfied.length === 0) return { summary: null, blockers: [] };
    return {
      summary: `等待「${unsatisfied[0]!.title}」`,
      blockers: unsatisfied,
    };
  }

  if (expr.kind === "and") {
    if (unsatisfied.length === 0) return { summary: null, blockers: [] };
    if (unsatisfied.length === 1) {
      return {
        summary: `等待「${unsatisfied[0]!.title}」`,
        blockers: unsatisfied,
      };
    }
    if (unsatisfied.length === 2) {
      return {
        summary: `等待「${unsatisfied[0]!.title}」和「${unsatisfied[1]!.title}」`,
        blockers: unsatisfied,
      };
    }
    return {
      summary: `等待「${unsatisfied[0]!.title}」和另外 ${unsatisfied.length - 1} 项`,
      blockers: unsatisfied,
    };
  }

  if (expr.kind === "or") {
    if (unsatisfied.length === 0) return { summary: null, blockers: [] };
    if (unsatisfied.length === 1) {
      return {
        summary: `等待「${unsatisfied[0]!.title}」`,
        blockers: unsatisfied,
      };
    }
    return {
      summary: `等待「${unsatisfied[0]!.title}」或「${unsatisfied[1]!.title}」中的任意一项`,
      blockers: unsatisfied,
    };
  }

  // NOT gate
  const blockingNot = [...dedupMap.entries()]
    .filter(([id, accept]) => isLeafSatisfied(statusById.get(id), accept))
    .map(([id, accept]) => makeInfo(id, accept));
  if (blockingNot.length === 0) return { summary: null, blockers: [] };
  const joined = blockingNot.map((b) => `「${b.title}」`).join("、");
  return {
    summary: `被互斥条件阻塞：${joined} 已满足`,
    blockers: blockingNot,
  };
}

/**
 * Evaluate the complete StatusTree document into a rich read-only view model.
 */
export function evaluateTree(
  doc: StatusTreeDoc,
  options: EvaluateOptions = {},
): EvaluatedTree {
  const nodesByIdRaw = new Map<string, ProgressNode>();
  const statusById = new Map<string, NodeStatus>();
  const tracksById = new Map<string, Track>();

  for (const t of doc.tracks) {
    tracksById.set(t.id, t);
  }
  for (const n of doc.nodes) {
    nodesByIdRaw.set(n.id, n);
    statusById.set(n.id, n.status);
  }

  const predecessors = new Map<string, string[]>();
  const successors = new Map<string, string[]>();
  const softOut = new Map<string, SoftEdgeRef[]>();
  const softIn = new Map<string, SoftEdgeRef[]>();
  const invalidMap = new Map<string, InvalidReason[]>();

  const pushInvalid = (id: string, reason: InvalidReason) => {
    const list = invalidMap.get(id) ?? [];
    list.push(reason);
    invalidMap.set(id, list);
  };

  for (const node of doc.nodes) {
    if (!tracksById.has(node.track)) {
      pushInvalid(node.id, { kind: "missing_track", trackId: node.track });
    }

    if (node.depends_on) {
      const leaves = collectLeaves(node.depends_on);
      const seen = new Set<string>();
      let selfRef = false;
      for (const leaf of leaves) {
        if (leaf.id === node.id) {
          selfRef = true;
          continue;
        }
        if (seen.has(leaf.id)) continue;
        seen.add(leaf.id);
        if (nodesByIdRaw.has(leaf.id)) {
          const pred = predecessors.get(node.id) ?? [];
          pred.push(leaf.id);
          predecessors.set(node.id, pred);

          const succ = successors.get(leaf.id) ?? [];
          succ.push(node.id);
          successors.set(leaf.id, succ);
        } else {
          pushInvalid(node.id, { kind: "missing_reference", refId: leaf.id });
        }
      }
      if (selfRef) {
        pushInvalid(node.id, { kind: "self_reference" });
      }
      if (exprHasEmptyGroup(node.depends_on)) {
        pushInvalid(node.id, { kind: "empty_logic_group" });
      }
    }

    if (node.relations) {
      for (const rel of node.relations) {
        if (rel.to === node.id) continue;
        if (!nodesByIdRaw.has(rel.to)) {
          pushInvalid(node.id, { kind: "missing_reference", refId: rel.to });
          continue;
        }
        const edge: SoftEdgeRef = {
          from: node.id,
          to: rel.to,
          type: rel.type,
          label: rel.label,
        };
        const outList = softOut.get(node.id) ?? [];
        outList.push(edge);
        softOut.set(node.id, outList);

        const inList = softIn.get(rel.to) ?? [];
        inList.push(edge);
        softIn.set(rel.to, inList);
      }
    }
  }

  const cyclePaths = detectCycles(doc.nodes, successors);
  const cycleByNode = new Map<string, string[]>();
  for (const path of cyclePaths) {
    for (const id of path) {
      if (!cycleByNode.has(id)) cycleByNode.set(id, path);
    }
  }

  const depths = computeDepths(doc.nodes, predecessors, successors);
  const criticalPath = computeCriticalPath(doc.nodes, predecessors, depths);
  const criticalPathSet = new Set(criticalPath);

  // Derive effective state per node
  const derivedById = new Map<string, DerivedState>();
  const isNodePrereqSatisfied = (node: ProgressNode): boolean => {
    if (!node.depends_on) return true;
    return isSatisfied(node.depends_on, statusById, new Set());
  };

  for (const node of doc.nodes) {
    const hasInvalid = (invalidMap.get(node.id)?.length ?? 0) > 0;
    let derived: DerivedState;
    if (node.status === "completed") {
      derived = "completed";
    } else if (node.status === "ended") {
      derived = "ended";
    } else if (node.status === "stopped") {
      derived = "stopped";
    } else if (node.status === "deferred") {
      derived = "deferred";
    } else if (hasInvalid) {
      derived = "invalid";
    } else if (node.status === "baseline") {
      derived = "baseline";
    } else if (node.status === "in_progress") {
      derived = "in_progress";
    } else if (node.status === "suspended") {
      derived = "suspended";
    } else if (node.status === "waiting_review") {
      derived = "waiting_review";
    } else {
      // status === "planned": exact saGraph derivation
      derived = isNodePrereqSatisfied(node) ? "ready" : "blocked";
    }
    derivedById.set(node.id, derived);
  }

  // Helper: check obsolete prerequisite (exact saGraph view.rs semantics)
  const isNodeObsolete = (node: ProgressNode): boolean => {
    if (
      node.status === "completed" ||
      node.status === "ended" ||
      node.status === "deferred"
    ) {
      return false;
    }
    const succIds = successors.get(node.id);
    if (!succIds || succIds.length === 0) return false;

    for (const succId of succIds) {
      const succNode = nodesByIdRaw.get(succId);
      if (
        !succNode ||
        succNode.status === "completed" ||
        succNode.status === "ended" ||
        succNode.status === "deferred"
      ) {
        continue;
      }
      if (!succNode.depends_on) continue;

      const sim = new Map(statusById);
      sim.set(node.id, "planned");
      if (isSatisfied(succNode.depends_on, sim, new Set())) {
        continue;
      }
      return false; // still needed by at least one active successor
    }
    return true;
  };

  // Helper: compute direct successors unlocked if `node` becomes completed
  const computeUnlocks = (node: ProgressNode): string[] => {
    if (node.status === "completed" || node.status === "ended") return [];
    const succIds = successors.get(node.id);
    if (!succIds || succIds.length === 0) return [];
    const unlocked: string[] = [];
    for (const sId of succIds) {
      const sNode = nodesByIdRaw.get(sId);
      if (!sNode || derivedById.get(sId) !== "blocked" || !sNode.depends_on) {
        continue;
      }
      const sim = new Map(statusById);
      sim.set(node.id, "completed");
      if (isSatisfied(sNode.depends_on, sim, new Set())) {
        unlocked.push(sId);
      }
    }
    return unlocked;
  };

  const nodesById: Record<string, NodeEvalView> = {};
  const counts = emptyCounts();
  const activeFocusIds: string[] = [];
  const baselineIds: string[] = [];
  const inProgressIds: string[] = [];
  const suspendedIds: string[] = [];
  const waitingReviewIds: string[] = [];
  const readyFrontierIds: string[] = [];
  const stoppedIds: string[] = [];
  const endedIds: string[] = [];
  const warningNodeIds: string[] = [];
  const tagNodeIdsMap = new Map<string, string[]>();
  let maxDepth = 0;

  // Helper: collect all downstream descendants of an `ended` origin node via
  // hard `depends_on` edges AND soft `spawns` edges, and return any that are
  // not safely settled (`completed`, `stopped`, or `ended`).
  const findActiveDownstreamForEnded = (originId: string): string[] => {
    const visited = new Set<string>();
    const queue: string[] = [];
    const enqueue = (id: string) => {
      for (const succ of successors.get(id) ?? []) {
        if (!visited.has(succ) && succ !== originId) {
          visited.add(succ);
          queue.push(succ);
        }
      }
      for (const soft of softOut.get(id) ?? []) {
        if (soft.type === "spawns" && !visited.has(soft.to) && soft.to !== originId) {
          visited.add(soft.to);
          queue.push(soft.to);
        }
      }
    };
    enqueue(originId);
    let head = 0;
    while (head < queue.length) {
      enqueue(queue[head++]!);
    }
    const active: string[] = [];
    for (const descId of visited) {
      const descStatus = statusById.get(descId);
      if (
        descStatus !== "completed" &&
        descStatus !== "stopped" &&
        descStatus !== "ended"
      ) {
        active.push(descId);
      }
    }
    return active;
  };

  for (const node of doc.nodes) {
    const derivedState = derivedById.get(node.id)!;
    counts[derivedState]++;

    const depth = depths.get(node.id) ?? null;
    if (depth !== null && depth > maxDepth) maxDepth = depth;

    const { summary: blockerSummary, blockers } =
      derivedState === "blocked" || derivedState === "invalid"
        ? buildBlockerSummary(node, nodesByIdRaw, statusById)
        : { summary: null, blockers: [] };

    const unlocksNodeIds = computeUnlocks(node);
    const warnings: NodeWarning[] = [];

    // Invalid reasons -> warnings
    for (const r of invalidMap.get(node.id) ?? []) {
      warnings.push(r);
    }

    // Cycle warnings
    const cyclePath = cycleByNode.get(node.id);
    if (cyclePath) {
      warnings.push({ kind: "cycle", path: cyclePath });
    }

    // Prereq anomalies
    if (node.depends_on) {
      const leaves = collectLeaves(node.depends_on);
      if (node.status === "completed" || node.status === "ended") {
        const seen = new Set<string>();
        for (const leaf of leaves) {
          if (leaf.id === node.id || seen.has(leaf.id)) continue;
          seen.add(leaf.id);
          if (nodesByIdRaw.has(leaf.id) && !isLeafSatisfied(statusById.get(leaf.id), leaf.accept)) {
            warnings.push({ kind: "prereq_reopened", prereqId: leaf.id });
          }
        }
      } else if (
        (node.status === "in_progress" ||
          node.status === "baseline" ||
          node.status === "waiting_review") &&
        !isNodePrereqSatisfied(node)
      ) {
        const unsat = leaves
          .filter((l) => !isLeafSatisfied(statusById.get(l.id), l.accept))
          .map((l) => l.id);
        if (unsat.length > 0) {
          warnings.push({
            kind: "prereq_unsatisfied_while_active",
            prereqIds: [...new Set(unsat)],
          });
        }
      }
      if (exprContainsNot(node.depends_on)) {
        warnings.push({ kind: "legacy_not" });
      }
    }

    if (node.status === "stopped") {
      warnings.push({ kind: "stop_point", reason: node.stop_reason });
    }

    if (node.status === "ended") {
      const activeNodeIds = findActiveDownstreamForEnded(node.id);
      if (activeNodeIds.length > 0) {
        warnings.push({
          kind: "ended_has_active_downstream",
          activeNodeIds,
        });
      }
    }

    const nodeConflicts = (doc.conflicts ?? []).filter(
      (c) => c.status === "open" && c.node_id === node.id,
    );
    for (const c of nodeConflicts) {
      warnings.push({
        kind: "conflict",
        conflictId: c.id,
        incomingActor: c.incoming_actor,
        fields: c.fields.map((f) => f.field),
      });
    }

    const artifactChecks = options.artifactChecksByNode?.[node.id] ?? [];
    for (const ac of artifactChecks) {
      if (!ac.exists) {
        warnings.push({ kind: "missing_artifact", path: ac.path });
      } else if (ac.isNewerThanNode && ac.mtime) {
        warnings.push({
          kind: "stale_vs_artifact",
          path: ac.path,
          artifactMtime: ac.mtime,
        });
      }
    }

    if (node.active_focus) activeFocusIds.push(node.id);
    if (derivedState === "baseline") baselineIds.push(node.id);
    if (derivedState === "in_progress") inProgressIds.push(node.id);
    if (derivedState === "suspended") suspendedIds.push(node.id);
    if (derivedState === "waiting_review") waitingReviewIds.push(node.id);
    if (derivedState === "ready") readyFrontierIds.push(node.id);
    if (derivedState === "stopped") stoppedIds.push(node.id);
    if (derivedState === "ended") endedIds.push(node.id);
    if (warnings.length > 0) warningNodeIds.push(node.id);

    const trackTags = tracksById.get(node.track)?.tags ?? [];
    const effectiveTags = normalizeTagList([...trackTags, ...(node.tags ?? [])]);
    for (const tag of effectiveTags) {
      const list = tagNodeIdsMap.get(tag) ?? [];
      list.push(node.id);
      tagNodeIdsMap.set(tag, list);
    }

    nodesById[node.id] = {
      node,
      derivedState,
      locked: derivedState === "blocked" || derivedState === "invalid",
      depth,
      onCriticalPath: criticalPathSet.has(node.id),
      blockerSummary,
      blockers,
      unlocksNodeIds,
      unlocksCount: unlocksNodeIds.length,
      predecessors: predecessors.get(node.id) ?? [],
      successors: successors.get(node.id) ?? [],
      upstreamClosure: transitiveClosure(node.id, predecessors),
      downstreamClosure: transitiveClosure(node.id, successors),
      softOut: softOut.get(node.id) ?? [],
      softIn: softIn.get(node.id) ?? [],
      warnings,
      isObsolete: isNodeObsolete(node),
      artifactChecks,
      effectiveTags,
    };
  }

  // Sort ready frontier by leverage: critical path -> priority -> unlocksCount -> depth
  readyFrontierIds.sort((a, b) => {
    const na = nodesById[a]!;
    const nb = nodesById[b]!;
    if (na.onCriticalPath !== nb.onCriticalPath) return na.onCriticalPath ? -1 : 1;
    const pa = PRIORITY_WEIGHT[na.node.priority ?? "normal"];
    const pb = PRIORITY_WEIGHT[nb.node.priority ?? "normal"];
    if (pa !== pb) return pb - pa;
    if (na.unlocksCount !== nb.unlocksCount) return nb.unlocksCount - na.unlocksCount;
    return (na.depth ?? 9999) - (nb.depth ?? 9999) || na.node.order - nb.node.order;
  });

  // Sort nodes globally foundational-first (exact saGraph sorting)
  const orderedNodeIds = [...doc.nodes]
    .sort((a, b) => {
      const da = depths.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const db = depths.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (da !== db) return da - db;
      if (a.order !== b.order) return a.order - b.order;
      return a.id.localeCompare(b.id);
    })
    .map((n) => n.id);

  // Build track views
  const tracks: TrackEvalView[] = [...doc.tracks]
    .filter((t) => !t.archived)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
    .map((track) => {
      const tNodes = orderedNodeIds
        .map((id) => nodesById[id]!)
        .filter((nv) => nv.node.track === track.id);
      const tCounts = emptyCounts();
      for (const nv of tNodes) {
        tCounts[nv.derivedState]++;
      }
      const denom = Math.max(0, tNodes.length - tCounts.deferred);
      const doneCount = tCounts.completed + tCounts.ended;
      const completionRatio = denom > 0 ? doneCount / denom : 0;
      const activeCount =
        tCounts.in_progress + tCounts.baseline + tCounts.waiting_review + tCounts.ready;
      return {
        track,
        nodes: tNodes,
        counts: tCounts,
        total: tNodes.length,
        activeCount,
        completionRatio,
        fullyCompleted: denom > 0 && doneCount === denom,
      };
    });

  const denomAll = Math.max(0, doc.nodes.length - counts.deferred);
  const completionRatio = denomAll > 0 ? (counts.completed + counts.ended) / denomAll : 0;
  const hasHardErrors =
    counts.invalid > 0 ||
    cyclePaths.length > 0 ||
    warningNodeIds.some((id) =>
      nodesById[id]!.warnings.some(
        (w) =>
          w.kind === "missing_reference" ||
          w.kind === "self_reference" ||
          w.kind === "empty_logic_group" ||
          w.kind === "cycle",
      ),
    );

  const tagDefOrder = new Map<string, number>();
  (doc.tag_defs ?? []).forEach((td, idx) => {
    tagDefOrder.set(td.id, idx);
    if (!tagNodeIdsMap.has(td.id)) {
      tagNodeIdsMap.set(td.id, []);
    }
  });
  const tagSummary: TagSummaryItem[] = [...tagNodeIdsMap.entries()]
    .map(([id, nodeIds]) => ({
      id,
      label: resolveTagLabel(id, doc.tag_defs),
      color: resolveTagColor(id, doc.tag_defs),
      count: nodeIds.length,
      nodeIds,
    }))
    .sort((a, b) => {
      const oa = tagDefOrder.has(a.id) ? tagDefOrder.get(a.id)! : Number.MAX_SAFE_INTEGER;
      const ob = tagDefOrder.has(b.id) ? tagDefOrder.get(b.id)! : Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;
      if (a.count !== b.count) return b.count - a.count;
      return a.id.localeCompare(b.id);
    });

  const openConflictsCount = (doc.conflicts ?? []).filter((c) => c.status === "open").length;
  return {
    doc,
    nodesById,
    orderedNodeIds,
    tracks,
    stats: {
      total: doc.nodes.length,
      counts,
      completionRatio,
      activeFocusIds,
      baselineIds,
      inProgressIds,
      suspendedIds,
      waitingReviewIds,
      readyFrontierIds,
      stoppedIds,
      endedIds,
      warningNodeIds,
      openConflictsCount,
      cyclePaths,
      criticalPath,
      maxDepth,
      healthy: !hasHardErrors,
      tagSummary,
    },
  };
}
