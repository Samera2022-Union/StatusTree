import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addNode,
  buildStandaloneHtml,
  diffEvaluatedTrees,
  evaluateTree,
  extractEmbeddedPayloadFromHtml,
  formatDiffNotification,
  formatDiffTerminal,
  loadTreeSnapshotFromFile,
  parseStatusTreeDoc,
  removeNode,
  startTreeWatcher,
  updateNode,
  type StatusTreeDoc,
  type TreeDiffEvent,
} from "../index.js";

function makeBaseDoc(): StatusTreeDoc {
  return parseStatusTreeDoc({
    version: 1,
    revision: 1,
    project: { id: "watch-demo", name: "Watch Demo" },
    tracks: [
      { id: "main", name: "Main", order: 0 },
      { id: "aux", name: "Aux", order: 1 },
    ],
    nodes: [
      {
        id: "n1",
        track: "main",
        title: "Baseline Training",
        status: "in_progress",
        progress: 40,
        active_focus: true,
        summary: "Running epoch 4",
        metrics: { MAE: 0.045, FPS: 30 },
        artifacts: ["reports/base.md"],
      },
      {
        id: "n2",
        track: "main",
        title: "Downstream Eval",
        status: "planned",
        depends_on: "n1",
      },
      {
        id: "n3",
        track: "aux",
        title: "Side Experiment",
        status: "planned",
      },
    ],
  });
}

describe("HTML Snapshot Extraction & Semantic Diff Engine", () => {
  it("extracts window.__STATUSTREE_EMBEDDED__ cleanly from exported HTML (including LaTeX & </script literals)", () => {
    const doc = parseStatusTreeDoc({
      version: 1,
      revision: 3,
      project: { id: "html-extract", name: "HTML Extract" },
      tracks: [{ id: "main", name: "Main", order: 0 }],
      nodes: [
        {
          id: "m1",
          track: "main",
          title: "Math & Script Test",
          status: "completed",
          summary: "Formula $$E=mc^2$$ and literal </script> tag {braces}",
          metrics: { score: 0.99 },
        },
      ],
    });
    const ev = evaluateTree(doc);
    const html = buildStandaloneHtml(ev);

    const extracted = extractEmbeddedPayloadFromHtml(html);
    expect(extracted).not.toBeNull();
    expect(extracted!.evaluated.doc.project.id).toBe("html-extract");
    expect(extracted!.evaluated.nodesById.m1!.node.summary).toContain("$$E=mc^2$$");
    expect(extracted!.evaluated.nodesById.m1!.node.summary).toContain("</script>");
    expect(extracted!.evaluated.nodesById.m1!.node.metrics?.score).toBe(0.99);

    // Non-StatusTree HTML returns null cleanly
    expect(extractEmbeddedPayloadFromHtml("<html><body>Hello</body></html>")).toBeNull();
  });

  it("computes rich semantic diffs for status transitions, metrics, unlocks, alerts, and add/remove", () => {
    const doc1 = makeBaseDoc();
    const ev1 = evaluateTree(doc1);

    // No-op diff reports hasChanges = false
    const noop = diffEvaluatedTrees(ev1, ev1);
    expect(noop.hasChanges).toBe(false);
    expect(noop.nodeChanges).toHaveLength(0);

    // Complete n1 (unlocks n2!), update metrics, pause n3 -> suspended, add n4 (stopped -> alert!)
    let doc2 = updateNode(doc1, "n1", {
      status: "completed",
      summary: "Converged cleanly",
      metrics: { MAE: 0.031, latency: "1.02x" },
      addArtifacts: ["reports/final.md"],
    }).doc;
    doc2 = updateNode(doc2, "n3", {
      status: "suspended",
      progress: 35,
      summary: "Paused pending GPU",
    }).doc;
    doc2 = addNode(doc2, {
      id: "n4",
      track: "aux",
      title: "Refuted Hypothesis",
      status: "stopped",
      stop_reason: "False positive rate 28%",
    }).doc;
    const ev2 = evaluateTree(doc2);

    const diff = diffEvaluatedTrees(ev1, ev2, { sourceType: "html" });
    expect(diff.hasChanges).toBe(true);
    expect(diff.severity).toBe("alert");
    expect(diff.newlyReadyNodeIds).toEqual(["n2"]);
    expect(diff.focusClearedFrom).toEqual(["n1"]);
    expect(diff.changedNodeIds).toContain("n1");
    expect(diff.changedNodeIds).toContain("n3");
    expect(diff.changedNodeIds).toContain("n4");

    const n1Diff = diff.nodeChanges.find((c) => c.nodeId === "n1")!;
    expect(n1Diff.fields.some((f) => f.field === "status" && f.summary.includes("已完成"))).toBe(true);
    expect(n1Diff.fields.some((f) => f.field === "metrics.MAE" && f.summary.includes("0.045 → 0.031"))).toBe(true);
    expect(n1Diff.fields.some((f) => f.field === "metrics.FPS" && f.summary.includes("- FPS"))).toBe(true);
    expect(n1Diff.fields.some((f) => f.field === "metrics.latency" && f.summary.includes("+ latency=1.02x"))).toBe(true);
    expect(n1Diff.fields.some((f) => f.field === "artifacts")).toBe(true);

    const n3Diff = diff.nodeChanges.find((c) => c.nodeId === "n3")!;
    expect(n3Diff.afterState).toBe("suspended");

    // Formatters produce readable terminal & desktop notification strings
    const term = formatDiffTerminal(diff, { color: false });
    expect(term).toContain("Baseline Training");
    expect(term).toContain("新解锁可推进: n2");

    const notif = formatDiffNotification("Watch Demo", diff);
    expect(notif.title).toContain("Watch Demo");
    expect(notif.urgency).toBe("critical");
    expect(notif.body).toContain("新解锁 1 项");

    // Node removal diff
    const doc3 = removeNode(doc2, "n4").doc;
    const diffDel = diffEvaluatedTrees(ev2, evaluateTree(doc3));
    expect(diffDel.nodeChanges.some((c) => c.nodeId === "n4" && c.changeType === "removed")).toBe(true);
  });

  it("watches an exported .html file on disk and emits semantic diff when overwritten", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "statustree-watch-html-"));
    const htmlPath = path.join(tmpDir, "progress-map.html");
    try {
      const doc1 = makeBaseDoc();
      const ev1 = evaluateTree(doc1);
      fs.writeFileSync(htmlPath, buildStandaloneHtml(ev1), "utf8");

      const loaded = loadTreeSnapshotFromFile(htmlPath);
      expect(loaded.sourceType).toBe("html");
      expect(loaded.evaluated.doc.project.id).toBe("watch-demo");

      let resolveDiff!: (ev: TreeDiffEvent) => void;
      const diffPromise = new Promise<TreeDiffEvent>((resolve) => {
        resolveDiff = resolve;
      });

      const watcher = await startTreeWatcher({
        filePath: htmlPath,
        notify: false,
        stabilityThresholdMs: 80,
        onDiff: (ev) => resolveDiff(ev),
      });

      try {
        // Wait briefly for chokidar to settle, then overwrite HTML with updated progress
        await new Promise((r) => setTimeout(r, 120));
        const doc2 = updateNode(doc1, "n1", {
          status: "completed",
          summary: "Finished all epochs",
          mergeMetrics: { MAE: 0.029 },
        }).doc;
        fs.writeFileSync(htmlPath, buildStandaloneHtml(evaluateTree(doc2)), "utf8");

        const received = await Promise.race([
          diffPromise,
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Timed out waiting for HTML watch diff")), 5000),
          ),
        ]);

        expect(received.sourceType).toBe("html");
        expect(received.hasChanges).toBe(true);
        expect(received.changedNodeIds).toContain("n1");
        expect(received.newlyReadyNodeIds).toEqual(["n2"]);
        expect(watcher.getHistory()).toHaveLength(1);
      } finally {
        await watcher.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
