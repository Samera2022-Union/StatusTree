import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  addNode,
  applyDocSyncBlock,
  buildAgentBriefing,
  buildBundleZipBuffer,
  buildGraphViewModel,
  buildMultiHtmlZipBuffer,
  buildSingleFileHtmlPackage,
  buildStandaloneHtml,
  collectDeclaredFilePaths,
  collectGraphTaskChainIds,
  collectTaskChainNodeIds,
  computeChapterPartition,
  computeChapterVisibility,
  evaluateTree,
  exportFormattedJson,
  exportMarkdownReport,
  exportMermaid,
  exportSvg,
  findWebDistDir,
  formatBriefingMarkdown,
  formatDepExpr,
  inferContentKind,
  isSatisfied,
  loadAndEvaluateTree,
  normalizeDepExpr,
  parseDepExprInput,
  parseDepExprString,
  parseStatusTreeDoc,
  purgeNodeRef,
  removeNode,
  saveTreeDoc,
  setFocusNode,
  STATUSTREE_GITHUB_URL,
  updateNode,
  writeBundleDirectory,
  writeMultiHtmlDirectory,
  type DepExpr,
  type NodeStatus,
  type StatusTreeDoc,
} from "../index.js";

function makeDoc(nodes: Array<Record<string, unknown>>, tracks?: Array<Record<string, unknown>>): StatusTreeDoc {
  return parseStatusTreeDoc({
    version: 1,
    project: { id: "demo", name: "Demo Research" },
    tracks: tracks ?? [
      { id: "main", name: "Main Track", order: 0 },
      { id: "aux", name: "Aux Track", order: 1 },
    ],
    nodes,
  });
}

describe("DepExpr algebra (migrated from saGraph)", () => {
  const evalExpr = (expr: DepExpr, statuses: Record<string, NodeStatus>) =>
    isSatisfied(expr, new Map(Object.entries(statuses)));

  it("evaluates AND / OR / NOT / settled accurately", () => {
    const andExpr: DepExpr = {
      kind: "and",
      items: [{ kind: "node", id: "a" }, { kind: "node", id: "b" }],
    };
    expect(evalExpr(andExpr, { a: "completed", b: "completed" })).toBe(true);
    expect(evalExpr(andExpr, { a: "completed", b: "in_progress" })).toBe(false);

    const orExpr: DepExpr = {
      kind: "or",
      items: [{ kind: "node", id: "a" }, { kind: "node", id: "b" }],
    };
    expect(evalExpr(orExpr, { a: "planned", b: "completed" })).toBe(true);
    expect(evalExpr(orExpr, { a: "stopped", b: "planned" })).toBe(false);

    const settledExpr: DepExpr = { kind: "node", id: "a", accept: "settled" };
    expect(evalExpr(settledExpr, { a: "stopped" })).toBe(true);
    expect(evalExpr(settledExpr, { a: "completed" })).toBe(true);
    expect(evalExpr(settledExpr, { a: "in_progress" })).toBe(false);
    expect(evalExpr(settledExpr, { a: "suspended" })).toBe(false);
    expect(evalExpr({ kind: "node", id: "a" }, { a: "suspended" })).toBe(false);

    const notExpr: DepExpr = { kind: "not", item: { kind: "node", id: "a" } };
    expect(evalExpr(notExpr, { a: "planned" })).toBe(true);
    expect(evalExpr(notExpr, { a: "completed" })).toBe(false);
  });

  it("normalizes nested expressions idempotently without changing semantics", () => {
    const nested: DepExpr = {
      kind: "and",
      items: [
        { kind: "and", items: [{ kind: "node", id: "a" }, { kind: "node", id: "b" }] },
        { kind: "not", item: { kind: "not", item: { kind: "node", id: "c" } } },
      ],
    };
    const once = normalizeDepExpr(nested);
    const twice = normalizeDepExpr(once);
    expect(once).toEqual(twice);
    expect(once).toEqual({
      kind: "and",
      items: [
        { kind: "node", id: "a" },
        { kind: "node", id: "b" },
        { kind: "node", id: "c" },
      ],
    });
  });

  it("parses and formats human boolean expressions", () => {
    const expr = parseDepExprString("a:settled AND (b OR NOT c)");
    expect(expr).toEqual({
      kind: "and",
      items: [
        { kind: "node", id: "a", accept: "settled" },
        {
          kind: "or",
          items: [
            { kind: "node", id: "b" },
            { kind: "not", item: { kind: "node", id: "c" } },
          ],
        },
      ],
    });
    expect(formatDepExpr(expr)).toBe("a:settled AND (b OR NOT c)");
  });

  it("purges deleted node references cleanly", () => {
    const expr = parseDepExprInput(["a", "b"])!;
    expect(purgeNodeRef(expr, "a")).toEqual({ kind: "node", id: "b" });
    expect(purgeNodeRef({ kind: "node", id: "a" }, "a")).toBeNull();
  });
});

describe("DAG evaluation engine", () => {
  it("derives ready / blocked / completed / stopped / invalid states", () => {
    const doc = makeDoc([
      { id: "a", track: "main", title: "Step A", status: "completed" },
      { id: "b", track: "main", title: "Step B", status: "planned", depends_on: "a" },
      { id: "c", track: "main", title: "Step C", status: "planned", depends_on: "b" },
      { id: "d", track: "main", title: "Broken", status: "planned", depends_on: "missing-id" },
      { id: "e", track: "main", title: "Stopped", status: "stopped", stop_reason: "FPR 25.3%" },
      {
        id: "f",
        track: "main",
        title: "Pivot after Stop",
        status: "planned",
        depends_on: { node: "e", accept: "settled" },
      },
    ]);

    const ev = evaluateTree(doc);
    expect(ev.nodesById.a!.derivedState).toBe("completed");
    expect(ev.nodesById.b!.derivedState).toBe("ready");
    expect(ev.nodesById.b!.unlocksCount).toBe(1);
    expect(ev.nodesById.c!.derivedState).toBe("blocked");
    expect(ev.nodesById.c!.blockerSummary).toContain("Step B");
    expect(ev.nodesById.d!.derivedState).toBe("invalid");
    expect(ev.nodesById.e!.derivedState).toBe("stopped");
    expect(ev.nodesById.f!.derivedState).toBe("ready");
  });

  it("detects cycles without crashing and surfaces cycle warnings", () => {
    const doc = makeDoc([
      { id: "a", track: "main", title: "A", status: "planned", depends_on: "b" },
      { id: "b", track: "aux", title: "B", status: "planned", depends_on: "a" },
    ]);
    const ev = evaluateTree(doc);
    expect(ev.stats.cyclePaths.length).toBe(1);
    expect(ev.nodesById.a!.derivedState).toBe("blocked");
    expect(ev.nodesById.a!.depth).toBeNull();
    expect(ev.nodesById.a!.warnings.some((w) => w.kind === "cycle")).toBe(true);
    expect(ev.stats.healthy).toBe(false);
  });

  it("computes longest-path topological depths and critical path", () => {
    const doc = makeDoc([
      { id: "root", track: "main", title: "Root", status: "completed" },
      { id: "p1", track: "main", title: "P1", status: "in_progress", depends_on: "root" },
      { id: "p2", track: "main", title: "P2", status: "planned", depends_on: "p1" },
      { id: "p3", track: "main", title: "P3", status: "planned", depends_on: "p2" },
      { id: "short", track: "aux", title: "Short", status: "planned", depends_on: "root" },
    ]);
    const ev = evaluateTree(doc);
    expect(ev.nodesById.root!.depth).toBe(0);
    expect(ev.nodesById.p1!.depth).toBe(1);
    expect(ev.nodesById.p3!.depth).toBe(3);
    expect(ev.stats.criticalPath).toEqual(["p1", "p2", "p3"]);
  });

  it("derives suspended state cleanly, keeps downstream blocked, preserves progress on pause, and surfaces in briefing & exports", () => {
    let doc = makeDoc([
      { id: "root", track: "main", title: "Root Setup", status: "completed" },
      {
        id: "exp-paused",
        track: "main",
        title: "Paused Training Run",
        status: "in_progress",
        progress: 55,
        active_focus: true,
        depends_on: "root",
        summary: "Checkpoint saved at epoch 12",
        next_action: "Resume from epoch 12 after GPU frees up",
      },
      {
        id: "after-paused",
        track: "main",
        title: "Eval After Paused Run",
        status: "planned",
        depends_on: "exp-paused",
      },
      {
        id: "after-settled",
        track: "aux",
        title: "Pivot After Settled",
        status: "planned",
        depends_on: { node: "exp-paused", accept: "settled" },
      },
      {
        id: "broken-paused",
        track: "aux",
        title: "Suspended With Broken Dep",
        status: "suspended",
        depends_on: "non-existent",
      },
    ]);

    // Pausing preserves progress and clears active_focus by default
    const paused = updateNode(doc, "exp-paused", {
      status: "suspended",
      summary: "Paused at epoch 12 due to GPU contention",
    });
    doc = paused.doc;
    const pausedNode = doc.nodes.find((n) => n.id === "exp-paused")!;
    expect(pausedNode.status).toBe("suspended");
    expect(pausedNode.progress).toBe(55);
    expect(pausedNode.active_focus).toBe(false);

    // Invalid status throws a clear error
    expect(() =>
      updateNode(doc, "exp-paused", { status: "bogus" as NodeStatus }),
    ).toThrow(/Invalid status/);

    const ev = evaluateTree(doc);
    expect(ev.nodesById["exp-paused"]!.derivedState).toBe("suspended");
    expect(ev.nodesById["exp-paused"]!.locked).toBe(false);
    expect(ev.nodesById["exp-paused"]!.warnings).toHaveLength(0);
    expect(ev.nodesById["exp-paused"]!.unlocksNodeIds).toContain("after-paused");
    // Suspended does NOT satisfy normal or :settled dependencies
    expect(ev.nodesById["after-paused"]!.derivedState).toBe("blocked");
    expect(ev.nodesById["after-settled"]!.derivedState).toBe("blocked");
    // Invalid dependency still flags invalid even when status is suspended
    expect(ev.nodesById["broken-paused"]!.derivedState).toBe("invalid");

    expect(ev.stats.counts.suspended).toBe(1);
    expect(ev.stats.suspendedIds).toEqual(["exp-paused"]);
    expect(ev.stats.criticalPath).toContain("exp-paused");
    // Suspended stays in completion denominator (1 completed out of 5 total, 0 deferred)
    expect(ev.stats.completionRatio).toBeCloseTo(1 / 5);

    // Briefing surfaces suspended count & dedicated section
    const briefing = buildAgentBriefing(ev);
    expect(briefing.progress.suspended).toBe(1);
    expect(briefing.suspended.map((n) => n.id)).toEqual(["exp-paused"]);
    const briefMd = formatBriefingMarkdown(briefing, "standard");
    expect(briefMd).toContain("已暂停 **1**");
    expect(briefMd).toContain("已暂停任务");
    expect(briefMd).toContain("Paused Training Run");
    expect(briefMd).toContain("55%");
    expect(briefMd).toContain("Resume from epoch 12 after GPU frees up");

    // Mermaid & SVG exports render suspended styling & progress
    const mermaid = exportMermaid(ev);
    expect(mermaid).toContain("classDef suspended");
    expect(mermaid).toContain("class n_exp_paused suspended;");
    expect(mermaid).toContain("Paused Training Run (55%)");

    const svg = exportSvg(ev, { groupBy: "track", dark: true });
    expect(svg).toContain("已暂停 55%");
    expect(svg).toContain("已暂停 1");
    expect(svg).toContain("#a855f7");

    // Resuming back to in_progress preserves progress
    const resumed = updateNode(doc, "exp-paused", { status: "in_progress" });
    expect(resumed.doc.nodes.find((n) => n.id === "exp-paused")?.progress).toBe(55);
  });

  it("supports ended status on topic origin node with downstream validation across engine, briefing, and exports", () => {
    let doc = makeDoc([
      {
        id: "topic-root",
        track: "main",
        title: "Topic Origin",
        status: "completed",
        active_focus: true,
        summary: "Origin of research direction",
      },
      {
        id: "exp-1",
        track: "main",
        title: "Experiment 1",
        status: "completed",
        depends_on: "topic-root",
      },
      {
        id: "exp-2",
        track: "main",
        title: "Experiment 2 (Refuted)",
        status: "stopped",
        stop_reason: "Negative control confirmed boundary",
        depends_on: { kind: "node", id: "exp-1" },
      },
    ]);

    // Mark origin node as ended when all downstream nodes are completed or stopped
    doc = updateNode(doc, "topic-root", {
      status: "ended",
      summary: "Direction safely wrapped up",
    }).doc;

    const rootNode = doc.nodes.find((n) => n.id === "topic-root")!;
    expect(rootNode.status).toBe("ended");
    expect(rootNode.progress).toBe(100);
    expect(rootNode.active_focus).toBe(false);

    const evClean = evaluateTree(doc);
    expect(evClean.nodesById["topic-root"]!.derivedState).toBe("ended");
    expect(evClean.nodesById["topic-root"]!.warnings).toHaveLength(0);
    // Downstream completed node should NOT trigger prereq_reopened when origin is ended
    expect(evClean.nodesById["exp-1"]!.warnings).toHaveLength(0);
    expect(evClean.stats.counts.ended).toBe(1);
    expect(evClean.stats.endedIds).toEqual(["topic-root"]);
    // Completion ratio includes ended + completed = 2 / 3
    expect(evClean.stats.completionRatio).toBeCloseTo(2 / 3);

    // Briefing, Mermaid, and SVG exports render ended cleanly
    const cleanBriefing = buildAgentBriefing(evClean);
    expect(cleanBriefing.progress.ended).toBe(1);
    expect(cleanBriefing.alerts).toHaveLength(0);
    const cleanMd = formatBriefingMarkdown(cleanBriefing, "standard");
    expect(cleanMd).toContain("已结题 **1**");

    const mermaid = exportMermaid(evClean);
    expect(mermaid).toContain("classDef ended");
    expect(mermaid).toContain("class n_topic_root ended;");

    const svg = exportSvg(evClean, { groupBy: "track", dark: true });
    expect(svg).toContain("已结题 1");
    expect(svg).toContain("#0d9488");

    // Extending a new active node via depends_on triggers ended_has_active_downstream warning
    doc = addNode(doc, {
      id: "exp-3-new",
      track: "main",
      title: "New Follow-up Experiment",
      status: "planned",
      depends_on: { kind: "node", id: "exp-1" },
    }).doc;

    // Also test soft `spawns` extension from a settled descendant
    doc = addNode(doc, {
      id: "spinoff-new",
      track: "aux",
      title: "New Spawned Branch",
      status: "in_progress",
    }).doc;
    doc = updateNode(doc, "exp-2", {
      relations: [{ to: "spinoff-new", type: "spawns", label: "spawns follow-up" }],
    }).doc;

    const evExtended = evaluateTree(doc);
    const endedWarn = evExtended.nodesById["topic-root"]!.warnings.find(
      (w) => w.kind === "ended_has_active_downstream",
    );
    expect(endedWarn).toBeDefined();
    if (endedWarn && endedWarn.kind === "ended_has_active_downstream") {
      expect(endedWarn.activeNodeIds).toEqual(
        expect.arrayContaining(["exp-3-new", "spinoff-new"]),
      );
    }

    const extendedBriefing = buildAgentBriefing(evExtended);
    expect(
      extendedBriefing.alerts.some(
        (a) => a.includes("topic-root") && a.includes("exp-3-new") && a.includes("spinoff-new"),
      ),
    ).toBe(true);
  });

  it("supports multi-line overlapping tags, track tag inheritance, intersection filtering, cascade tagging, and SVG/Mermaid tag rendering", () => {
    let doc = parseStatusTreeDoc({
      version: 1,
      project: { id: "tag-demo", name: "Overlapping Research Lines" },
      tag_defs: [
        { id: "我", label: "我的主线", color: "#38bdf8" },
        { id: "学长", label: "学长主线", color: "#f97316" },
      ],
      tracks: [
        { id: "shared", name: "共享底座", order: 0 },
        { id: "sub-mine", name: "我的子课题", order: 1, tags: ["子课题A"] },
        { id: "sub-senior", name: "学长副课题", order: 2 },
      ],
      nodes: [
        { id: "base", track: "shared", title: "公共底座", status: "completed", tags: ["我", "学长"] },
        { id: "mine-1", track: "sub-mine", title: "我的实验1", status: "in_progress", depends_on: "base", tags: ["我"] },
        { id: "mine-2", track: "sub-mine", title: "我的实验2", status: "planned", depends_on: "mine-1" },
        { id: "senior-1", track: "sub-senior", title: "学长实验1", status: "completed", depends_on: "base", tags: ["学长"] },
      ],
    });

    // Track tag inheritance + node tag union
    let ev = evaluateTree(doc);
    expect(ev.nodesById["mine-1"]!.effectiveTags).toEqual(["子课题A", "我"]);
    expect(ev.nodesById["mine-2"]!.effectiveTags).toEqual(["子课题A"]);
    expect(ev.stats.tagSummary.find((t) => t.id === "我")).toMatchObject({
      label: "我的主线",
      color: "#38bdf8",
      count: 2,
    });

    // Cascade tagging from mine-1 propagates "我" to downstream mine-2
    const cascaded = updateNode(doc, "mine-1", {
      addTags: ["我"],
      cascadeTagsToDownstream: true,
    });
    doc = cascaded.doc;
    expect(cascaded.changedNodeIds).toEqual(expect.arrayContaining(["mine-1", "mine-2"]));
    ev = evaluateTree(doc);
    expect(ev.nodesById["mine-2"]!.effectiveTags).toEqual(["子课题A", "我"]);

    // Filter mode: intersection ("all") of ["我", "学长"] isolates only the shared node `base`
    const intersectGraph = buildGraphViewModel(ev, {
      tagIds: ["我", "学长"],
      tagMatchMode: "all",
    });
    const intersectNodes = intersectGraph.nodes.filter((n) => n.type === "node");
    expect(intersectNodes.map((n) => n.nodeId)).toEqual(["base"]);

    // Filter mode: ["学长"] includes base + senior-1, excludes mine-1 / mine-2
    const seniorGraph = buildGraphViewModel(ev, {
      tagIds: ["学长"],
      tagMatchMode: "any",
    });
    const seniorNodes = seniorGraph.nodes.filter((n) => n.type === "node");
    expect(seniorNodes.map((n) => n.nodeId)).toEqual(["base", "senior-1"]);

    // Mermaid & SVG exports render tags visibly
    const mermaid = exportMermaid(ev);
    expect(mermaid).toContain("[#我 #学长]");
    const svg = exportSvg(ev, { groupBy: "track", dark: true });
    expect(svg).toContain("#我的主线");
    expect(svg).toContain("#学长主线");
    expect(svg).toContain("#38bdf8");
    expect(svg).toContain("#f97316");
  });

  it("supports baseline status as an independent non-completed global objective state", () => {
    let doc = makeDoc([
      { id: "init", track: "main", title: "Init", status: "completed" },
      {
        id: "new-baseline",
        track: "main",
        title: "SpatialJet Global Baseline",
        status: "in_progress",
        progress: 60,
        active_focus: true,
        depends_on: "init",
      },
      {
        id: "downstream",
        track: "main",
        title: "Downstream Eval",
        status: "planned",
        depends_on: "new-baseline",
      },
      {
        id: "downstream-settled",
        track: "main",
        title: "Downstream Settled",
        status: "planned",
        depends_on: { node: "new-baseline", accept: "settled" },
      },
    ]);

    doc = updateNode(doc, "new-baseline", {
      status: "baseline",
      summary: "Promoted to global baseline",
    }).doc;

    const node = doc.nodes.find((n) => n.id === "new-baseline")!;
    expect(node.status).toBe("baseline");
    // Does NOT force progress=100 or clear active_focus
    expect(node.progress).toBe(60);
    expect(node.active_focus).toBe(true);

    const ev = evaluateTree(doc);
    expect(ev.nodesById["new-baseline"]!.derivedState).toBe("baseline");
    expect(ev.stats.counts.baseline).toBe(1);
    expect(ev.stats.baselineIds).toEqual(["new-baseline"]);
    // Independent non-completed state: does NOT satisfy completed or settled dependencies
    expect(ev.nodesById["downstream"]!.derivedState).toBe("blocked");
    expect(ev.nodesById["downstream-settled"]!.derivedState).toBe("blocked");
    // Does NOT count as completed in completionRatio (1 completed out of 4)
    expect(ev.stats.completionRatio).toBeCloseTo(1 / 4);

    // Briefing, Mermaid, and SVG highlight baseline prominently
    const briefing = buildAgentBriefing(ev);
    expect(briefing.progress.baseline).toBe(1);
    expect(briefing.baselines.map((b) => b.id)).toEqual(["new-baseline"]);
    const md = formatBriefingMarkdown(briefing, "standard");
    expect(md).toContain("全局基线 **1**");

    const mermaid = exportMermaid(ev);
    expect(mermaid).toContain("classDef baseline");
    expect(mermaid).toContain("class n_new_baseline baseline;");
    expect(mermaid).toContain("⭐ SpatialJet Global Baseline (60%)");

    const svg = exportSvg(ev, { groupBy: "track", dark: true });
    expect(svg).toContain("全局基线 1");
    expect(svg).toContain("⭐ 全局基线 60%");
    expect(svg).toContain("#facc15");
  });

  it("marks incomplete OR branch as obsolete when alternative succeeded", () => {
    const doc = makeDoc([
      { id: "opt1", track: "main", title: "Option 1", status: "planned" },
      { id: "opt2", track: "main", title: "Option 2", status: "completed" },
      {
        id: "final",
        track: "main",
        title: "Final",
        status: "planned",
        depends_on: { or: ["opt1", "opt2"] },
      },
    ]);
    const ev = evaluateTree(doc);
    expect(ev.nodesById.final!.derivedState).toBe("ready");
    expect(ev.nodesById.opt1!.isObsolete).toBe(true);
  });
});

describe("GraphViewModel & Track Filtering", () => {
  it("expands AND/OR/NOT gates and marks cross-track upstream as external", () => {
    const doc = makeDoc([
      { id: "m1", track: "main", title: "Main 1", status: "completed" },
      { id: "m2", track: "main", title: "Main 2", status: "completed" },
      {
        id: "a1",
        track: "aux",
        title: "Aux 1",
        status: "planned",
        depends_on: { or: ["m1", "m2"] },
      },
    ]);
    const ev = evaluateTree(doc);
    const fullGraph = buildGraphViewModel(ev);
    expect(fullGraph.nodes.some((n) => n.type === "gate" && n.gateKind === "or")).toBe(true);

    const auxFiltered = buildGraphViewModel(ev, { trackId: "aux" });
    const m1Node = auxFiltered.nodes.find((n) => n.type === "node" && n.nodeId === "m1");
    expect(m1Node && m1Node.type === "node" && m1Node.external).toBe(true);
    const a1Node = auxFiltered.nodes.find((n) => n.type === "node" && n.nodeId === "a1");
    expect(a1Node && a1Node.type === "node" && a1Node.external).toBe(false);
  });

  it("collects full task chain (multi-hop upstream/downstream, same track, gates, and splice portals) without feedback explosion", () => {
    const doc = makeDoc(
      [
        { id: "root", track: "main", title: "Root", status: "completed" },
        { id: "m1", track: "main", title: "Main Sibling", status: "planned" },
        {
          id: "t1",
          track: "taskA",
          title: "Task A Step 1",
          status: "completed",
          depends_on: "root",
        },
        {
          id: "t1-sib",
          track: "taskA",
          title: "Task A Parallel Sibling",
          status: "planned",
          depends_on: "root",
        },
        {
          id: "t2",
          track: "taskA",
          title: "Task A Step 2",
          status: "in_progress",
          depends_on: "t1",
          relations: [{ to: "root", type: "informs", label: "feedback" }],
        },
        {
          id: "t3",
          track: "taskB",
          title: "Task B Merge",
          status: "planned",
          depends_on: ["t2", "other-branch"],
        },
        {
          id: "t4",
          track: "taskB",
          title: "Task B Final",
          status: "planned",
          depends_on: "t3",
        },
        {
          id: "other-branch",
          track: "other",
          title: "Unrelated Branch",
          status: "completed",
          depends_on: "root",
        },
        {
          id: "other-leaf",
          track: "other",
          title: "Unrelated Leaf",
          status: "planned",
          depends_on: "other-branch",
        },
      ],
      [
        { id: "main", name: "Main", order: 0 },
        { id: "taskA", name: "Task A", order: 1 },
        { id: "taskB", name: "Task B", order: 2 },
        { id: "other", name: "Other", order: 3 },
      ],
    );

    const ev = evaluateTree(doc);
    const graph = buildGraphViewModel(ev);

    // Selecting t2 highlights: t2, upstream (t1, root), multi-hop downstream (t3, t4),
    // and same-track sibling (t1-sib), while NOT leaking via feedback `informs -> root` into `other-branch` / `other-leaf` / `m1`!
    const chainNodes = collectTaskChainNodeIds(ev, "t2");
    expect([...chainNodes].sort()).toEqual(["root", "t1", "t1-sib", "t2", "t3", "t4"]);

    const graphChain = collectGraphTaskChainIds(ev, graph, "t2");
    expect(graphChain.nodeIds.has("n:t2")).toBe(true);
    expect(graphChain.nodeIds.has("n:t4")).toBe(true);
    expect(graphChain.nodeIds.has("n:t1-sib")).toBe(true);
    expect(graphChain.nodeIds.has("n:other-branch")).toBe(false);
    // The AND gate feeding `n:t3` connects `n:t2 -> g:0 -> n:t3`, so `g:0` MUST be in graphChain.nodeIds,
    // while the edge `n:other-branch -> g:0` MUST NOT be in graphChain.edgeIds!
    const andGate = graph.nodes.find((n) => n.type === "gate" && n.gateKind === "and");
    expect(andGate).toBeDefined();
    expect(graphChain.nodeIds.has(andGate!.id)).toBe(true);
    const edgeFromT2 = graph.edges.find((e) => e.from === "n:t2" && e.to === andGate!.id);
    const edgeFromOther = graph.edges.find(
      (e) => e.from === "n:other-branch" && e.to === andGate!.id,
    );
    expect(graphChain.edgeIds.has(edgeFromT2!.id)).toBe(true);
    expect(graphChain.edgeIds.has(edgeFromOther!.id)).toBe(false);
  });
});

describe("AI Agent Feedback (Briefing, Scoped Context, Doc Sync, Mutations)", () => {
  it("produces high-signal global and scoped briefings with stop-points & human notes", () => {
    const doc = makeDoc([
      {
        id: "base",
        track: "main",
        title: "Base Exp",
        status: "completed",
        summary: "MAE = 0.0099",
        metrics: { MAE: 0.0099 },
        artifacts: ["report.md"],
      },
      {
        id: "pitfall",
        track: "main",
        title: "Pitfall Exp",
        status: "stopped",
        stop_reason: "3D-VAE GroupNorm leaks across frames",
        relations: [{ to: "next", type: "informs", label: "避坑" }],
      },
      {
        id: "review",
        track: "aux",
        title: "Waiting Advisor",
        status: "waiting_review",
        human_note: "Confirmed n=6 seeds, proceed after Friday",
      },
      {
        id: "next",
        track: "main",
        title: "Next Exp",
        status: "in_progress",
        active_focus: true,
        progress: 40,
        depends_on: "base",
        next_action: "Run 3 seeds on sealed test set",
      },
    ]);

    const ev = evaluateTree(doc);
    const globalBrief = buildAgentBriefing(ev);
    const globalMd = formatBriefingMarkdown(globalBrief, "standard");
    expect(globalMd).toContain("YOU ARE HERE");
    expect(globalMd).toContain("3D-VAE GroupNorm leaks across frames");
    expect(globalMd).toContain("Confirmed n=6 seeds");
    expect(globalMd).toContain("Waiting Advisor");

    const scoped = buildAgentBriefing(ev, { focusNodeId: "next" });
    const scopedMd = formatBriefingMarkdown(scoped, "standard");
    expect(scopedMd).toContain("Target Node: `next`");
    expect(scopedMd).toContain("Base Exp");
    expect(scopedMd).toContain("Pitfall Exp");

    const mermaid = exportMermaid(ev);
    expect(mermaid).toContain("flowchart LR");
    expect(mermaid).toContain("n_next");

    const synced = applyDocSyncBlock("# AGENTS\n\nExisting rules.", ev);
    expect(synced).toContain("<!-- STATUSTREE:START -->");
    expect(synced).toContain("<!-- STATUSTREE:END -->");
    const resynced = applyDocSyncBlock(synced, ev);
    expect(resynced.match(/STATUSTREE:START/g)?.length).toBe(1);

    // Multi-format exporters + GitHub attribution verification
    const jsonSnap = exportFormattedJson(ev, { mode: "snapshot" });
    const parsedSnap = JSON.parse(jsonSnap);
    expect(parsedSnap.generator.repository).toBe(STATUSTREE_GITHUB_URL);
    expect(parsedSnap.nodes.length).toBe(4);

    const mdReport = exportMarkdownReport(ev);
    expect(mdReport).toContain(STATUSTREE_GITHUB_URL);
    expect(mdReport).toContain("## 全部节点状态与指标明细");

    const svg = exportSvg(ev, { groupBy: "track", dark: true });
    expect(svg).toContain("<svg ");
    expect(svg).toContain(STATUSTREE_GITHUB_URL);
    expect(svg).toContain("Next Exp");

    const html = buildStandaloneHtml(ev);
    expect(html).toContain(STATUSTREE_GITHUB_URL);
    expect(html).toContain("window.__STATUSTREE_EMBEDDED__");
  });

  it("handles mutations cleanly and reports newly ready nodes", () => {
    let doc = makeDoc([
      { id: "a", track: "main", title: "A", status: "in_progress" },
      { id: "b", track: "main", title: "B", status: "planned", depends_on: "a" },
    ]);

    const res1 = updateNode(doc, "a", { status: "completed", summary: "Done!" });
    expect(res1.newlyReadyNodeIds).toEqual(["b"]);
    doc = res1.doc;

    const res2 = setFocusNode(doc, "b");
    expect(res2.doc.nodes.find((n) => n.id === "b")?.active_focus).toBe(true);
    doc = res2.doc;

    const res3 = addNode(doc, { id: "c", track: "main", title: "C", depends_on: { kind: "node", id: "b" } });
    expect(res3.doc.nodes.length).toBe(3);
    doc = res3.doc;

    const res4 = removeNode(doc, "b", "remove_references");
    expect(res4.doc.nodes.find((n) => n.id === "c")?.depends_on).toBeNull();
  });

  it("packages bound text, image, and video in BOTH inline single-HTML and portable bundle/ZIP modes", () => {
    expect(inferContentKind("demo.mp4")).toBe("video");
    expect(inferContentKind("fig.png")).toBe("image");
    expect(inferContentKind("notes.md")).toBe("markdown");
    expect(inferContentKind("audio.wav")).toBe("audio");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "statustree-pkg-"));
    try {
      // Create sample bound report, 1x1 PNG, and tiny binary clip
      fs.writeFileSync(path.join(tmpDir, "notes.md"), "# Experiment Note\nLine 2\nLine 3\n", "utf8");
      const tinyPng = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );
      fs.writeFileSync(path.join(tmpDir, "fig.png"), tinyPng);
      fs.writeFileSync(path.join(tmpDir, "clip.mp4"), Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]));

      const doc = parseStatusTreeDoc({
        version: 1,
        project: { id: "media-demo", name: "Media Demo", root_dir: "." },
        tracks: [{ id: "main", name: "Main", order: 0 }],
        nodes: [
          {
            id: "n1",
            track: "main",
            title: "Node with Media",
            status: "completed",
            artifacts: ["notes.md"],
            contents: [
              { title: "Inline Passage", kind: "markdown", text: "Key derivation snippet" },
              { title: "Figure", path: "fig.png" },
              { title: "Video", path: "clip.mp4" },
            ],
          },
        ],
      });
      const treePath = path.join(tmpDir, "statustree.yaml");
      saveTreeDoc(treePath, doc);
      const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });

      // Mode 2: Single-file HTML with embedded inline assets
      const inlineHtml = buildSingleFileHtmlPackage(treePath, evaluated, path.join(tmpDir, "no-dist"));
      expect(inlineHtml).toContain("packageMode\":\"inline\"");
      expect(inlineHtml).toContain("data:image/png;base64,");
      expect(inlineHtml).toContain("data:video/mp4;base64,");
      expect(inlineHtml).toContain("# Experiment Note");
      expect(inlineHtml).toContain(STATUSTREE_GITHUB_URL);

      // Mode 1A: Portable bundle folder (index.html + assets/ + assets/text-cache.js)
      const bundleDir = path.join(tmpDir, "out-bundle");
      const dirRes = writeBundleDirectory(treePath, evaluated, path.join(tmpDir, "no-dist"), bundleDir);
      expect(dirRes.fileCount).toBe(5); // index.html + text-cache.js + 3 assets
      expect(fs.existsSync(path.join(bundleDir, "index.html"))).toBe(true);
      expect(fs.existsSync(path.join(bundleDir, "assets", "text-cache.js"))).toBe(true);
      const bundleHtml = fs.readFileSync(path.join(bundleDir, "index.html"), "utf8");
      expect(bundleHtml).toContain("packageMode\":\"bundle\"");
      expect(bundleHtml).toContain("./assets/text-cache.js");
      expect(bundleHtml).not.toContain("data:video/mp4;base64,");

      // Mode 1B: Portable ZIP archive (starts with PK\x03\x04 local header signature)
      const zipBuf = buildBundleZipBuffer(treePath, evaluated, path.join(tmpDir, "no-dist"));
      expect(zipBuf.readUInt32LE(0)).toBe(0x04034b50);
      expect(zipBuf.toString("latin1")).toContain("media-demo/index.html");
      expect(zipBuf.toString("latin1")).toContain("media-demo/assets/text-cache.js");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports free-form markdown display_mode, content_presentation, markdown_file packaging, and review feedback loop", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "statustree-md-rev-"));
    try {
      fs.writeFileSync(path.join(tmpDir, "spec.md"), "# Freeform Spec\n\nFormula: $v_- = v_+/e$\n", "utf8");
      let doc = parseStatusTreeDoc({
        version: 1,
        project: { id: "review-demo", name: "Review Demo", root_dir: "." },
        tracks: [{ id: "main", name: "Main", order: 0 }],
        nodes: [
          {
            id: "doc-node",
            track: "main",
            title: "Freeform Markdown Node",
            status: "waiting_review",
            display_mode: "markdown",
            content_presentation: "inline",
            markdown_file: "spec.md",
          },
        ],
      });

      // markdown_file must be automatically included in whitelisted declared paths
      expect(collectDeclaredFilePaths(doc)).toContain("spec.md");

      // Reviewer leaves a suggestion -> feeds into AI Agent briefing
      const r1 = updateNode(doc, "doc-node", {
        addReview: { author: "Advisor", role: "导师", text: "Use v+=4.0 m/s and f1=42" },
      });
      doc = r1.doc;
      const revId = doc.nodes[0]!.reviews![0]!.id;

      const treePath = path.join(tmpDir, "statustree.yaml");
      saveTreeDoc(treePath, doc);
      const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });

      const briefing = buildAgentBriefing(evaluated);
      const briefingMd = formatBriefingMarkdown(briefing, "standard");
      expect(briefingMd).toContain("Use v+=4.0 m/s and f1=42");
      expect(briefingMd).toContain("Advisor");

      // Single-file HTML packages markdown_file content transparently
      const inlineHtml = buildSingleFileHtmlPackage(treePath, evaluated, path.join(tmpDir, "no-dist"));
      expect(inlineHtml).toContain("# Freeform Spec");
      expect(inlineHtml).toContain("display_mode\":\"markdown\"");

      // Marking review resolved clears it from active unresolved humanDecisions
      const r2 = updateNode(doc, "doc-node", { toggleReviewResolvedId: revId });
      const evResolved = evaluateTree(r2.doc);
      const briefingAfter = formatBriefingMarkdown(buildAgentBriefing(evResolved), "standard");
      expect(briefingAfter).not.toContain("Use v+=4.0 m/s and f1=42");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("partitions phased splice points and supports both Single-HTML hide/dim/all and Multi-HTML linked export", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "statustree-splice-"));
    try {
      fs.writeFileSync(path.join(tmpDir, "phase2.md"), "# Phase 2 Report\n", "utf8");
      const doc = parseStatusTreeDoc({
        version: 1,
        project: { id: "splice-demo", name: "Splice Demo", root_dir: "." },
        tracks: [{ id: "main", name: "Main", order: 0 }],
        nodes: [
          { id: "p1-a", track: "main", title: "Phase 1 Start", status: "completed" },
          {
            id: "gate",
            track: "main",
            title: "Milestone Gate",
            status: "completed",
            depends_on: "p1-a",
            splice_point: {
              enabled: true,
              title: "Phase 2 Sandbox",
              slug: "phase2-sandbox",
              default_downstream_visibility: "hidden",
            },
          },
          {
            id: "p2-a",
            track: "main",
            title: "Phase 2 Exp",
            status: "in_progress",
            depends_on: "gate",
            artifacts: ["phase2.md"],
            relations: [{ to: "p2-idea", type: "spawns", label: "派生" }],
          },
          { id: "p2-idea", track: "main", title: "Spawned Idea", status: "planned" },
        ],
      });

      const treePath = path.join(tmpDir, "statustree.yaml");
      saveTreeDoc(treePath, doc);
      const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });

      const partition = computeChapterPartition(evaluated);
      expect(partition.hasSplicePoints).toBe(true);
      expect(partition.chapters).toHaveLength(2);
      expect(partition.chapters[0]!.ownNodeIds).toEqual(["p1-a", "gate"]);
      expect(partition.chapters[1]!.filename).toBe("phase2-sandbox.html");
      expect([...partition.chapters[1]!.ownNodeIds].sort()).toEqual(["p2-a", "p2-idea"]);
      expect([...partition.chapters[1]!.visibleNodeIds].sort()).toEqual(["gate", "p2-a", "p2-idea"]);

      // Single-HTML initial view: Phase 2 is hidden by default
      const visInitial = computeChapterVisibility(partition, {
        mode: "phased",
        activeChapterIndex: 0,
        upstreamVisibility: "dimmed",
        downstreamVisibility: "default",
      });
      expect([...(visInitial.allowedNodeIds ?? [])]).toEqual(["p1-a", "gate"]);

      // Single-HTML reveal Phase 2 while hiding old graph
      const visHideOld = computeChapterVisibility(partition, {
        mode: "phased",
        activeChapterIndex: 1,
        upstreamVisibility: "hidden",
        downstreamVisibility: "default",
      });
      expect([...(visHideOld.allowedNodeIds ?? [])].sort()).toEqual(["gate", "p2-a", "p2-idea"]);
      expect(visHideOld.dimmedNodeIds.size).toBe(0);

      // Single-HTML reveal Phase 2 while dimming old graph
      const visDimOld = computeChapterVisibility(partition, {
        mode: "phased",
        activeChapterIndex: 1,
        upstreamVisibility: "dimmed",
        downstreamVisibility: "default",
      });
      expect(visDimOld.dimmedNodeIds.has("p1-a")).toBe(true);
      expect(visDimOld.dimmedNodeIds.has("gate")).toBe(false);
      expect(visDimOld.dimmedNodeIds.has("p2-a")).toBe(false);

      // Multi-HTML Directory & ZIP Export
      const outDir = path.join(tmpDir, "multi-out");
      const dirRes = writeMultiHtmlDirectory(treePath, evaluated, path.join(tmpDir, "no-dist"), outDir);
      expect(dirRes.htmlFiles).toEqual(["index.html", "phase2-sandbox.html", "all.html"]);
      expect(fs.existsSync(path.join(outDir, "index.html"))).toBe(true);
      expect(fs.existsSync(path.join(outDir, "phase2-sandbox.html"))).toBe(true);
      expect(fs.existsSync(path.join(outDir, "all.html"))).toBe(true);
      expect(fs.existsSync(path.join(outDir, "assets", "text-cache.js"))).toBe(true);

      const p1Html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
      expect(p1Html).toContain('"currentChapterIndex":0');
      expect(p1Html).toContain("phase2-sandbox.html");

      const p2Html = fs.readFileSync(path.join(outDir, "phase2-sandbox.html"), "utf8");
      expect(p2Html).toContain('"currentChapterIndex":1');

      const zipBuf = buildMultiHtmlZipBuffer(treePath, evaluated, path.join(tmpDir, "no-dist"));
      expect(zipBuf.readUInt32LE(0)).toBe(0x04034b50);
      expect(zipBuf.toString("latin1")).toContain("splice-demo/phase2-sandbox.html");
      expect(zipBuf.toString("latin1")).toContain("splice-demo/all.html");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("finds built dist/web from nested dist/cli/cli/index.js regardless of cwd and ignores src/web", () => {
    const tmpPkg = fs.mkdtempSync(path.join(os.tmpdir(), "statustree-dist-"));
    const otherCwd = fs.mkdtempSync(path.join(os.tmpdir(), "statustree-cwd-"));
    const prevCwd = process.cwd();
    try {
      // Simulate both unbuilt src/web/index.html and built dist/web/index.html + assets/
      fs.mkdirSync(path.join(tmpPkg, "src", "web"), { recursive: true });
      fs.writeFileSync(path.join(tmpPkg, "src", "web", "index.html"), "<html>src</html>");
      fs.mkdirSync(path.join(tmpPkg, "src", "cli"), { recursive: true });
      fs.writeFileSync(path.join(tmpPkg, "src", "cli", "index.ts"), "");

      fs.mkdirSync(path.join(tmpPkg, "dist", "web", "assets"), { recursive: true });
      fs.writeFileSync(path.join(tmpPkg, "dist", "web", "index.html"), "<html>built</html>");
      fs.mkdirSync(path.join(tmpPkg, "dist", "cli", "cli"), { recursive: true });
      fs.writeFileSync(path.join(tmpPkg, "dist", "cli", "cli", "index.js"), "");
      fs.writeFileSync(path.join(tmpPkg, "dist", "cli", "chunk-ABC.js"), "");

      const expected = fs.realpathSync(path.join(tmpPkg, "dist", "web"));
      process.chdir(otherCwd);

      expect(findWebDistDir(pathToFileURL(path.join(tmpPkg, "dist", "cli", "cli", "index.js")).href)).toBe(expected);
      expect(findWebDistDir(pathToFileURL(path.join(tmpPkg, "dist", "cli", "chunk-ABC.js")).href)).toBe(expected);
      expect(findWebDistDir(pathToFileURL(path.join(tmpPkg, "src", "cli", "index.ts")).href)).toBe(expected);
    } finally {
      process.chdir(prevCwd);
      fs.rmSync(tmpPkg, { recursive: true, force: true });
      fs.rmSync(otherCwd, { recursive: true, force: true });
    }
  });

  it("preserves LaTeX $$ and special replacement sequences when injecting embedded payload into interactive HTML", () => {
    const doc = makeDoc([
      {
        id: "math-node",
        track: "main",
        title: "Physics Law",
        status: "completed",
        summary: "Formula $$E = mc^2$$ and literal $& and $' tokens",
      },
    ]);
    const ev = evaluateTree(doc);
    const mockInlined = {
      html: '<!DOCTYPE html><html><head><title>App</title><script type="module">const s="</head>";</script></head><body><div id="root"></div></body></html>',
    };
    const html = buildStandaloneHtml(ev, mockInlined);
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain("$$E = mc^2$$");
    expect(html).toContain("$&");
    expect(html).toContain("$'");
    // Payload must be injected before the real closing </head>, not inside the script literal
    expect(html.indexOf("window.__STATUSTREE_EMBEDDED__")).toBeGreaterThan(
      html.indexOf('const s="</head>";'),
    );
    expect(html.indexOf("window.__STATUSTREE_EMBEDDED__")).toBeLessThan(html.lastIndexOf("</head>"));
  });
});
