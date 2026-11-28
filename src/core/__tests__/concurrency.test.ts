import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildAgentBriefing,
  clearLocalProviderApiKey,
  evaluateTree,
  formatBriefingMarkdown,
  formatCoordinatorPrompt,
  loadTreeDoc,
  mutateTreeConcurrently,
  parseStatusTreeDoc,
  recordRevisionSnapshot,
  resolveConflict,
  resolveProviderApiKey,
  resolveSettings,
  saveTreeDoc,
  setLocalProviderApiKey,
  updateSettings,
} from "../index.js";

function withTempHome<T>(fn: (tmpDir: string, treePath: string) => Promise<T>): Promise<T> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "statustree-conc-"));
  const prevHome = process.env.STATUSTREE_HOME;
  process.env.STATUSTREE_HOME = path.join(tmpDir, "home");

  const doc = parseStatusTreeDoc({
    version: 1,
    revision: 1,
    project: { id: "conc-demo", name: "Concurrency Demo" },
    settings: {
      export: {
        default_package_mode: "bundle",
        default_display_mode: "markdown",
        default_content_presentation: "inline",
      },
      concurrency: {
        auto_merge_non_overlapping: true,
        conflict_resolution_mode: "coordinator_harness",
        coordinator_harness: "antigravity",
      },
    },
    tracks: [{ id: "main", name: "Main", order: 0 }],
    nodes: [
      {
        id: "n1",
        track: "main",
        title: "Experiment 1",
        status: "in_progress",
        summary: "Initial baseline",
        metrics: { base_score: 0.5 },
        artifacts: ["base.md"],
      },
      {
        id: "n2",
        track: "main",
        title: "Experiment 2",
        status: "planned",
      },
    ],
  });

  const treePath = path.join(tmpDir, "statustree.yaml");
  saveTreeDoc(treePath, doc);
  recordRevisionSnapshot(treePath, doc);

  return fn(tmpDir, treePath).finally(() => {
    if (prevHome === undefined) delete process.env.STATUSTREE_HOME;
    else process.env.STATUSTREE_HOME = prevHome;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
}

describe("Multi-Agent Concurrent Editing & Conflict Resolution", () => {
  it("auto-merges concurrent edits on DIFFERENT nodes with zero conflict", async () => {
    await withTempHome(async (_tmpDir, treePath) => {
      // Harness A edits n1 from rev #1 -> rev #2
      const rA = await mutateTreeConcurrently(
        treePath,
        "n1",
        { status: "completed", summary: "Claude finished n1" },
        { baseRevision: 1, actor: "claude-code" },
      );
      expect(rA.outcome).toBe("applied");
      expect(rA.revision).toBe(2);

      // Harness B edits n2 from stale rev #1 -> cleanly auto-merged into rev #3!
      const rB = await mutateTreeConcurrently(
        treePath,
        "n2",
        { status: "in_progress", progress: 40 },
        { baseRevision: 1, actor: "codex" },
      );
      expect(rB.outcome).toBe("auto_merged");
      expect(rB.revision).toBe(3);
      expect(rB.doc.conflicts ?? []).toHaveLength(0);

      const finalDoc = loadTreeDoc(treePath);
      expect(finalDoc.nodes.find((n) => n.id === "n1")?.status).toBe("completed");
      expect(finalDoc.nodes.find((n) => n.id === "n2")?.progress).toBe(40);
    });
  });

  it("auto-merges concurrent edits on NON-OVERLAPPING fields & distinct metrics/artifacts of the SAME node", async () => {
    await withTempHome(async (_tmpDir, treePath) => {
      // Harness A updates metrics.MAE and artifacts on n1 from rev #1
      const rA = await mutateTreeConcurrently(
        treePath,
        "n1",
        {
          mergeMetrics: { MAE: 0.043 },
          addArtifacts: ["report_a.md"],
        },
        { baseRevision: 1, actor: "claude-code" },
      );
      expect(rA.outcome).toBe("applied");

      // Harness B concurrently updates next_action, metrics.latency, and adds report_b.md from rev #1
      const rB = await mutateTreeConcurrently(
        treePath,
        "n1",
        {
          next_action: "Run 3 seeds on sealed set",
          mergeMetrics: { latency: "1.03x" },
          addArtifacts: ["report_b.md"],
        },
        { baseRevision: 1, actor: "deepseek-harness" },
      );
      expect(rB.outcome).toBe("auto_merged");
      expect(rB.doc.conflicts ?? []).toHaveLength(0);

      const n1 = loadTreeDoc(treePath).nodes.find((n) => n.id === "n1")!;
      expect(n1.next_action).toBe("Run 3 seeds on sealed set");
      expect(n1.metrics).toEqual({ base_score: 0.5, MAE: 0.043, latency: "1.03x" });
      expect(n1.artifacts).toEqual(["base.md", "report_a.md", "report_b.md"]);
    });
  });

  it("detects SAME-NODE SAME-FIELD conflicts, routes to Coordinator Harness, and resolves cleanly", async () => {
    await withTempHome(async (_tmpDir, treePath) => {
      // Harness A (claude-code) edits n1.status & n1.summary from rev #1
      const rA = await mutateTreeConcurrently(
        treePath,
        "n1",
        { status: "completed", summary: "Claude: passed with MAE=0.04" },
        { baseRevision: 1, actor: "claude-code" },
      );
      expect(rA.outcome).toBe("applied");

      // Harness B (codex) concurrently edits n1.status, n1.summary AND non-overlapping next_action from rev #1
      const rB = await mutateTreeConcurrently(
        treePath,
        "n1",
        {
          status: "stopped",
          summary: "Codex: midair reversal observed at f56",
          next_action: "Verify camera table-shift",
        },
        { baseRevision: 1, actor: "codex" },
      );
      expect(rB.outcome).toBe("conflict");
      expect(rB.conflict).toBeDefined();
      expect(rB.autoMergedFields).toContain("next_action");

      const cfl = rB.conflict!;
      expect(cfl.current_actor).toBe("claude-code");
      expect(cfl.incoming_actor).toBe("codex");
      expect(cfl.assigned_coordinator).toBe("antigravity");
      expect(cfl.fields.map((f) => f.field).sort()).toEqual(["status", "summary"]);
      expect(cfl.fields.find((f) => f.field === "status")?.base).toBe("in_progress");

      // Non-overlapping field already preserved on disk!
      const persisted = loadTreeDoc(treePath);
      expect(persisted.nodes.find((n) => n.id === "n1")?.next_action).toBe(
        "Verify camera table-shift",
      );

      // Agent briefing must prominently surface the conflict & designated Coordinator
      const ev = evaluateTree(persisted);
      expect(ev.stats.openConflictsCount).toBe(1);
      const briefMd = formatBriefingMarkdown(buildAgentBriefing(ev), "standard");
      expect(briefMd).toContain("多 Agent 并发冲突待合并");
      expect(briefMd).toContain("antigravity");
      expect(briefMd).toContain(cfl.id);

      // Coordinator prompt includes exact resolve_conflict handoff
      const coordPrompt = formatCoordinatorPrompt(persisted, cfl);
      expect(coordPrompt).toContain("resolve_conflict");
      expect(coordPrompt).toContain("antigravity");

      // Resolve conflict by semantically merging both findings
      const resolved = resolveConflict(
        persisted,
        cfl.id,
        {
          status: "stopped",
          summary: "MAE=0.04 on subset, but midair reversal observed at f56 — stopped pending check",
        },
        { resolvedBy: "antigravity", resolutionNote: "Combined quantitative metric and stop-point" },
      );
      saveTreeDoc(treePath, resolved.doc);

      const cleanDoc = loadTreeDoc(treePath);
      expect(cleanDoc.conflicts ?? []).toHaveLength(0);
      expect(cleanDoc.nodes.find((n) => n.id === "n1")?.status).toBe("stopped");
      expect(cleanDoc.nodes.find((n) => n.id === "n1")?.last_modified_by).toBe("antigravity");
    });
  });

  it("supports suspended status transitions cleanly across concurrent harnesses and conflict resolution", async () => {
    await withTempHome(async (_tmpDir, treePath) => {
      // Harness A sets n1 progress=65 and pauses it (suspended)
      const rA = await mutateTreeConcurrently(
        treePath,
        "n1",
        { status: "suspended", progress: 65, summary: "Paused while GPU 0 runs ablation" },
        { baseRevision: 1, actor: "antigravity" },
      );
      expect(rA.outcome).toBe("applied");
      expect(loadTreeDoc(treePath).nodes.find((n) => n.id === "n1")?.status).toBe("suspended");

      // Harness B concurrently tries to mark n1 completed from stale rev #1 -> conflict detected
      const rB = await mutateTreeConcurrently(
        treePath,
        "n1",
        { status: "completed" },
        { baseRevision: 1, actor: "codex" },
      );
      expect(rB.outcome).toBe("conflict");
      const cfl = rB.conflict!;
      expect(cfl.fields.find((f) => f.field === "status")?.current).toBe("suspended");
      expect(cfl.fields.find((f) => f.field === "status")?.incoming).toBe("completed");

      // Resolve keeping suspended
      const resolved = resolveConflict(
        loadTreeDoc(treePath),
        cfl.id,
        { status: "suspended" },
        { resolvedBy: "antigravity", resolutionNote: "Keep suspended until GPU run finishes" },
      );
      saveTreeDoc(treePath, resolved.doc);
      expect(loadTreeDoc(treePath).nodes.find((n) => n.id === "n1")?.status).toBe("suspended");
    });
  });

  it("persists project settings in YAML while isolating API keys strictly in local secrets.json", async () => {
    await withTempHome(async (_tmpDir, treePath) => {
      const doc = loadTreeDoc(treePath);
      const updated = updateSettings(doc, {
        export: { default_package_mode: "bundle", max_inline_file_mb: 25 },
        ai_provider: {
          preset: "deepseek",
          base_url: "https://api.deepseek.com/v1",
          model: "deepseek-chat",
          api_key_env: "STATUSTREE_TEST_UNSET_KEY",
        },
      });
      saveTreeDoc(treePath, updated.doc);

      setLocalProviderApiKey("conc-demo", "sk-test-secret-999999");

      // YAML must NEVER contain the raw API key!
      const rawYaml = fs.readFileSync(treePath, "utf8");
      expect(rawYaml).not.toContain("sk-test-secret-999999");
      expect(rawYaml).toContain("default_package_mode: bundle");
      expect(rawYaml).toContain("deepseek-chat");

      const settings = resolveSettings(loadTreeDoc(treePath));
      const { apiKey, status } = resolveProviderApiKey("conc-demo", settings.ai_provider);
      expect(apiKey).toBe("sk-test-secret-999999");
      expect(status.hasSecret).toBe(true);
      expect(status.source).toBe("local_file");
      expect(status.masked).toBe("sk-t••••9999");

      clearLocalProviderApiKey("conc-demo");
      const afterClear = resolveProviderApiKey("conc-demo", settings.ai_provider);
      expect(afterClear.apiKey).toBeNull();
      expect(afterClear.status.hasSecret).toBe(false);
    });
  });
});
