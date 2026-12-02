/**
 * StatusTree CLI (`st` / `statustree`).
 *
 * Designed for zero-friction use by BOTH AI agents (shell tool) and humans:
 * - `st init`         Scaffold a new statustree.yaml
 * - `st status`       Compact progress & parallel-track dashboard in terminal
 * - `st context`      Anti-amnesia AI agent briefing (global or scoped to --node)
 * - `st next`         Highest-leverage ready frontier (critical path + unlocks)
 * - `st focus <id>`   Move "YOU ARE HERE" focus marker
 * - `st set <id>`     Atomic validated node update (status, progress, metrics, artifacts, notes)
 * - `st add <id>`     Add a new node into the DAG
 * - `st rm <id>`      Remove a node and purge dependency references
 * - `st track-add`    Add a new parallel track
 * - `st doctor`       Check topology health (cycles, broken refs, missing/stale artifacts)
 * - `st export`       Export Mermaid, Markdown report, Standalone HTML, or JSON
 * - `st sync-doc`     Auto-sync live progress block into AGENTS.md / CLAUDE.md / PROGRESS.md
 * - `st serve`        Launch interactive live-reloading Topology Web UI
 * - `st watch`        Monitor an exported HTML or statustree.yaml for live semantic progress changes
 * - `st mcp`          Run Model Context Protocol (MCP) stdio server
 */

import fs from "node:fs";
import path from "node:path";
import { Command } from "commander";
import {
  addNode,
  addTrack,
  applyDocSyncBlock,
  buildAgentBriefing,
  buildBundleZipBuffer,
  buildMultiHtmlZipBuffer,
  buildSingleFileHtmlPackage,
  exportFormattedJson,
  exportMarkdownReport,
  exportMermaid,
  exportSvg,
  findWebDistDir,
  formatBriefingMarkdown,
  formatDiffTerminal,
  evaluateTree,
  generateAiConflictMerge,
  isHtmlTreeFile,
  loadAndEvaluateTree,
  loadInlinedWebBundle,
  loadTreeDoc,
  loadTreeSnapshotFromFile,
  mutateTreeConcurrently,
  parseDepExprString,
  parseStatusTreeDoc,
  recordRevisionSnapshot,
  removeNode,
  resolveConflict,
  resolveSettings,
  resolveTreeFilePath,
  saveTreeDoc,
  setFocusNode,
  startTreeWatcher,
  withTreeLock,
  writeBundleDirectory,
  writeMultiHtmlDirectory,
  type ContextBudget,
  type MetricValue,
  type NodeKind,
  type NodeStatus,
  type Priority,
} from "../core/index.js";
import { startMcpServer } from "../mcp/server.js";
import { startStatusTreeServer } from "../server/app.js";

function parseMetricPairs(pairs: string[] | undefined): Record<string, MetricValue> | undefined {
  if (!pairs || pairs.length === 0) return undefined;
  const out: Record<string, MetricValue> = {};
  for (const raw of pairs) {
    const idx = raw.indexOf("=");
    if (idx <= 0) {
      throw new Error(`Invalid --metric "${raw}", expected key=value`);
    }
    const key = raw.slice(0, idx).trim();
    const valRaw = raw.slice(idx + 1).trim();
    if (valRaw === "true") out[key] = true;
    else if (valRaw === "false") out[key] = false;
    else if (/^-?\d+(\.\d+)?$/.test(valRaw)) out[key] = Number(valRaw);
    else out[key] = valRaw;
  }
  return out;
}

function collectOption(val: string, prev: string[]) {
  return [...prev, val];
}

const program = new Command();

program
  .name("statustree")
  .description("Topology-driven progress graph for parallel research & engineering — visual for humans, native feedback for AI agents.")
  .version("0.1.0");

// ── init ────────────────────────────────────────────────────────────────────
program
  .command("init [dir]")
  .description("Initialize a new statustree.yaml in the target directory")
  .option("--name <name>", "Project display name")
  .option("--id <id>", "Project slug ID")
  .option(
    "-t, --template <type>",
    "Starter template: basic | research | engineering",
    "research",
  )
  .option("--force", "Overwrite existing statustree.yaml")
  .action(
    (
      dir: string | undefined,
      opts: { name?: string; id?: string; template?: string; force?: boolean },
    ) => {
      const targetDir = path.resolve(dir ?? process.cwd());
      const targetFile = path.join(targetDir, "statustree.yaml");
      if (fs.existsSync(targetFile) && !opts.force) {
        console.error(`Error: ${targetFile} already exists (use --force to overwrite).`);
        process.exit(1);
      }
      const baseName = path.basename(targetDir);
      const id = (opts.id ?? baseName).toLowerCase().replace(/[^a-z0-9-_]+/g, "-");
      const now = new Date().toISOString();
      const tpl = opts.template ?? "research";

      let tracks: Array<Record<string, unknown>>;
      let nodes: Array<Record<string, unknown>>;
      let defaultTrack = "main";

      if (tpl === "engineering") {
        defaultTrack = "backend";
        tracks = [
          { id: "design", name: "架构与设计", color: "#6366F1", order: 0 },
          { id: "backend", name: "后端 / 核心引擎", color: "#0EA5E9", order: 1 },
          { id: "frontend", name: "前端 / 交互", color: "#10B981", order: 2 },
          { id: "release", name: "测试与发布", color: "#A855F7", order: 3 },
        ];
        nodes = [
          {
            id: "rfc-spec",
            track: "design",
            title: "技术方案 RFC 与接口定义",
            kind: "milestone",
            status: "completed",
            summary: "已锁定数据模型、API 契约与验收指标。",
            order: 0,
            updated_at: now,
          },
          {
            id: "core-impl",
            track: "backend",
            title: "核心引擎实现与单测",
            kind: "task",
            status: "in_progress",
            progress: 40,
            active_focus: true,
            depends_on: "rfc-spec",
            next_action: "完成核心模块边界测试并接入持久化。",
            order: 0,
            updated_at: now,
          },
          {
            id: "ui-prototype",
            track: "frontend",
            title: "可视化界面原型",
            kind: "task",
            status: "planned",
            depends_on: "rfc-spec",
            next_action: "对接后端接口完成交互联调。",
            order: 0,
            updated_at: now,
          },
          {
            id: "e2e-release",
            track: "release",
            title: "端到端验证与版本发布",
            kind: "milestone",
            status: "planned",
            depends_on: ["core-impl", "ui-prototype"],
            next_action: "跑通完整 CI 测试并打 Tag 发布。",
            order: 0,
            updated_at: now,
          },
        ];
      } else if (tpl === "basic") {
        tracks = [
          { id: "main", name: "主线推进", color: "#6366F1", order: 0 },
          { id: "parallel", name: "并行支线", color: "#10B981", order: 1 },
        ];
        nodes = [
          {
            id: "kickoff",
            track: "main",
            title: "项目立项与基线确认",
            kind: "milestone",
            status: "completed",
            summary: "已初始化 StatusTree 拓扑进度图。",
            order: 0,
            updated_at: now,
          },
          {
            id: "first-milestone",
            track: "main",
            title: "首个核心里程碑",
            kind: "task",
            status: "in_progress",
            progress: 20,
            active_focus: true,
            depends_on: "kickoff",
            next_action: "编辑 statustree.yaml 或使用 st add / st set 添加并行任务。",
            order: 1,
            updated_at: now,
          },
        ];
      } else {
        // research (default)
        defaultTrack = "mainline";
        tracks = [
          { id: "mainline", name: "主线实验", color: "#6366F1", order: 0 },
          { id: "diagnostics", name: "诊断与消融", color: "#0EA5E9", order: 1 },
          { id: "sandbox", name: "小模型快速验证", color: "#10B981", order: 2 },
          { id: "paper", name: "论文与汇报", color: "#A855F7", order: 3 },
        ];
        nodes = [
          {
            id: "problem-setup",
            track: "mainline",
            title: "研究问题与评测协议锁定",
            kind: "milestone",
            status: "completed",
            summary: "确定核心假设、强基线与封存测试集划分。",
            order: 0,
            updated_at: now,
          },
          {
            id: "baseline-eval",
            track: "mainline",
            title: "基线模型复现与量化诊断",
            kind: "experiment",
            status: "in_progress",
            progress: 50,
            active_focus: true,
            depends_on: "problem-setup",
            next_action: "完成 3 种子基线评测并记录主指标。",
            order: 1,
            updated_at: now,
          },
          {
            id: "ablation-plan",
            track: "diagnostics",
            title: "消融方案设计（待导师确认）",
            kind: "decision",
            status: "waiting_review",
            owner: "advisor",
            depends_on: "problem-setup",
            summary: "已起草一页消融设计，待确认后启动集群运行。",
            human_note: "导师确认实验预算后再启动批量消融。",
            order: 0,
            updated_at: now,
          },
          {
            id: "toy-verification",
            track: "sandbox",
            title: "合成沙盒机制快速验证",
            kind: "experiment",
            status: "planned",
            depends_on: "problem-setup",
            next_action: "构造最小反事实场景验证方法有效性。",
            order: 0,
            updated_at: now,
          },
          {
            id: "paper-draft",
            track: "paper",
            title: "实验汇总与初稿撰写",
            kind: "milestone",
            status: "planned",
            depends_on: ["baseline-eval", { or: ["ablation-plan", "toy-verification"] }],
            order: 0,
            updated_at: now,
          },
        ];
      }

      const doc = parseStatusTreeDoc({
        version: 1,
        revision: 1,
        project: {
          id,
          name: opts.name ?? baseName,
          description: "Progress topology graph managed by StatusTree.",
          root_dir: ".",
          default_track: defaultTrack,
          updated_at: now,
        },
        tracks,
        nodes,
      });
      saveTreeDoc(targetFile, doc);
      console.log(`Initialized (${tpl} template) -> ${targetFile}`);
      console.log(`Run: st serve ${targetFile}`);
    },
  );

// ── status ──────────────────────────────────────────────────────────────────
program
  .command("status [file]")
  .description("Show compact overview of overall progress, parallel tracks, active focus, and blockers")
  .option("--json", "Output raw evaluated JSON")
  .action((file: string | undefined, opts: { json?: boolean }) => {
    const treePath = resolveTreeFilePath(file);
    const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
    if (opts.json) {
      console.log(JSON.stringify(evaluated, null, 2));
      return;
    }
    const briefing = buildAgentBriefing(evaluated, { budget: "compact" });
    console.log(formatBriefingMarkdown(briefing, "compact"));
  });

// ── context (THE AI AGENT FEEDBACK COMMAND) ─────────────────────────────────
program
  .command("context [file]")
  .description("Generate anti-amnesia AI agent briefing (global or scoped to a node/track)")
  .option("-n, --node <id>", "Scope briefing to a specific node's causal lineage")
  .option("-t, --track <id>", "Scope briefing to a specific parallel track")
  .option("-b, --budget <level>", "Detail budget: compact | standard | full", "standard")
  .option("--json", "Output structured JSON instead of Markdown")
  .action(
    (
      file: string | undefined,
      opts: { node?: string; track?: string; budget?: string; json?: boolean },
    ) => {
      const treePath = resolveTreeFilePath(file);
      const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
      const budget: ContextBudget =
        opts.budget === "compact" || opts.budget === "full" ? opts.budget : "standard";
      const briefing = buildAgentBriefing(evaluated, {
        focusNodeId: opts.node,
        trackId: opts.track,
        budget,
      });
      if (opts.json) {
        console.log(JSON.stringify(briefing, null, 2));
        return;
      }
      console.log(formatBriefingMarkdown(briefing, budget));
    },
  );

// ── next ────────────────────────────────────────────────────────────────────
program
  .command("next [file]")
  .description("Recommend highest-leverage ready tasks (ranked by critical path, priority & unlocks)")
  .option("--json", "Output JSON")
  .action((file: string | undefined, opts: { json?: boolean }) => {
    const treePath = resolveTreeFilePath(file);
    const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
    const items = evaluated.stats.readyFrontierIds.map((id) => {
      const nv = evaluated.nodesById[id]!;
      return {
        id,
        title: nv.node.title,
        track: nv.node.track,
        priority: nv.node.priority ?? "normal",
        onCriticalPath: nv.onCriticalPath,
        unlocksCount: nv.unlocksCount,
        unlocks: nv.unlocksNodeIds,
        nextAction: nv.node.next_action ?? nv.node.summary ?? "",
      };
    });
    if (opts.json) {
      console.log(JSON.stringify(items, null, 2));
      return;
    }
    if (items.length === 0) {
      console.log("No ready tasks in frontier right now.");
      if (evaluated.stats.suspendedIds.length > 0) {
        console.log(
          `Suspended / paused (${evaluated.stats.suspendedIds.length}): ${evaluated.stats.suspendedIds.join(", ")}`,
        );
      }
      if (evaluated.stats.waitingReviewIds.length > 0) {
        console.log(
          `Waiting on human/external review (${evaluated.stats.waitingReviewIds.length}): ${evaluated.stats.waitingReviewIds.join(", ")}`,
        );
      }
      return;
    }
    console.log(`Actionable Ready Frontier (${items.length}):\n`);
    for (const item of items) {
      const tags = [
        item.onCriticalPath ? "[CRITICAL PATH]" : null,
        item.priority !== "normal" ? `[${item.priority.toUpperCase()}]` : null,
        item.unlocksCount > 0 ? `[unlocks ${item.unlocksCount}]` : null,
      ]
        .filter(Boolean)
        .join(" ");
      console.log(`  ⚡ ${item.id} (${item.track}) — ${item.title} ${tags}`);
      if (item.nextAction) console.log(`     → ${item.nextAction}`);
    }
  });

// ── focus ───────────────────────────────────────────────────────────────────
program
  .command("focus <nodeId> [file]")
  .description("Set the 'YOU ARE HERE' active_focus marker to a node")
  .option("--keep-existing", "Keep other nodes' active_focus enabled")
  .action((nodeId: string, file: string | undefined, opts: { keepExisting?: boolean }) => {
    const treePath = resolveTreeFilePath(file);
    const doc = loadTreeDoc(treePath);
    const result = setFocusNode(doc, nodeId, !opts.keepExisting);
    saveTreeDoc(treePath, result.doc);
    console.log(`🎯 Active focus set to "${nodeId}" (rev #${result.revision})`);
  });

// ── set ─────────────────────────────────────────────────────────────────────
program
  .command("set <nodeId> [file]")
  .description("Update fields of a node cleanly with schema validation")
  .option("--title <title>", "Update node title")
  .option("--track <trackId>", "Move node to another track")
  .option("--kind <kind>", "milestone | experiment | task | decision | idea")
  .option("--status <status>", "planned | in_progress | baseline | suspended | waiting_review | completed | ended | stopped | deferred")
  .option("--progress <n>", "Progress percentage (0-100)")
  .option("--priority <p>", "critical | high | normal | low")
  .option("--owner <owner>", "Owner name")
  .option("--summary <text>", "Verified conclusion / status summary")
  .option("--next <text>", "Concrete next action")
  .option("--stop-reason <text>", "Stop-point reason / negative finding constraint")
  .option("--human-note <text>", "Human review decision or feedback for AI agents")
  .option("--metric <k=v>", "Add/update quantitative metric (repeatable)", collectOption, [])
  .option("--artifact <path>", "Add linked artifact path (repeatable)", collectOption, [])
  .option("--tag <tag>", "Replace node tags (repeatable, e.g. --tag 我 --tag 课题B)", collectOption)
  .option("--add-tag <tag>", "Add tag(s) to node (repeatable)", collectOption, [])
  .option("--remove-tag <tag>", "Remove tag(s) from node (repeatable)", collectOption, [])
  .option("--cascade-tags", "Also apply tags/add-tag/remove-tag to all downstream depends_on/spawns descendants")
  .option("--depends <expr>", "Set dependency expression, e.g. 'a AND (b OR c)' (empty to clear)")
  .option("--focus", "Mark node as active_focus")
  .option("--unfocus", "Unmark node as active_focus")
  .option("--base-rev <n>", "Expected document revision for 3-way multi-agent conflict detection")
  .option("--actor <name>", "Harness or author name (e.g. antigravity, claude-code, codex)")
  .option("--force", "Bypass 3-way conflict check and overwrite")
  .action(
    async (
      nodeId: string,
      file: string | undefined,
      opts: {
        title?: string;
        track?: string;
        kind?: NodeKind;
        status?: NodeStatus;
        progress?: string;
        priority?: Priority;
        owner?: string;
        summary?: string;
        next?: string;
        stopReason?: string;
        humanNote?: string;
        metric?: string[];
        artifact?: string[];
        tag?: string[];
        addTag?: string[];
        removeTag?: string[];
        cascadeTags?: boolean;
        depends?: string;
        focus?: boolean;
        unfocus?: boolean;
        baseRev?: string;
        actor?: string;
        force?: boolean;
      },
    ) => {
      const treePath = resolveTreeFilePath(file);
      const result = await mutateTreeConcurrently(
        treePath,
        nodeId,
        {
          title: opts.title,
          track: opts.track,
          kind: opts.kind,
          status: opts.status,
          progress: opts.progress !== undefined ? Number(opts.progress) : undefined,
          priority: opts.priority,
          owner: opts.owner,
          summary: opts.summary,
          next_action: opts.next,
          stop_reason: opts.stopReason,
          human_note: opts.humanNote,
          mergeMetrics: parseMetricPairs(opts.metric),
          addArtifacts: opts.artifact,
          tags: opts.tag,
          addTags: opts.addTag && opts.addTag.length > 0 ? opts.addTag : undefined,
          removeTags: opts.removeTag && opts.removeTag.length > 0 ? opts.removeTag : undefined,
          cascadeTagsToDownstream: Boolean(opts.cascadeTags),
          depends_on:
            opts.depends !== undefined ? parseDepExprString(opts.depends) : undefined,
          active_focus: opts.focus ? true : opts.unfocus ? false : undefined,
        },
        {
          baseRevision: opts.baseRev !== undefined ? Number(opts.baseRev) : undefined,
          actor: opts.actor ?? process.env.STATUSTREE_HARNESS ?? "cli",
          force: Boolean(opts.force),
        },
      );
      if (result.outcome === "conflict" && result.conflict) {
        console.error(
          `⚔️ Conflict detected on "${nodeId}" (conflict=${result.conflict.id}, fields: ${result.conflict.fields.map((f) => f.field).join(", ")}).`,
        );
        console.error(
          `Resolve via Web UI ("冲突合并"), Coordinator Harness MCP \`resolve_conflict\`, or \`st conflicts resolve ${result.conflict.id}\`.`,
        );
        process.exit(2);
      }
      console.log(
        `${result.outcome === "auto_merged" ? "Auto-merged" : "Updated"} "${nodeId}" (rev #${result.revision})`,
      );
      if (result.newlyReadyNodeIds.length > 0) {
        console.log(`Newly unlocked (Ready): ${result.newlyReadyNodeIds.join(", ")}`);
      }
      if (opts.status === "ended") {
        const evaluatedAfter = evaluateTree(result.doc);
        const endedWarn = evaluatedAfter.nodesById[nodeId]?.warnings.find(
          (w) => w.kind === "ended_has_active_downstream",
        );
        if (endedWarn && endedWarn.kind === "ended_has_active_downstream") {
          console.warn(
            `⚠️  Warning: "${nodeId}" is marked ended, but still has non-settled downstream nodes: ${endedWarn.activeNodeIds.join(", ")}`,
          );
        }
      }
    },
  );

// ── add ─────────────────────────────────────────────────────────────────────
program
  .command("add <nodeId> [file]")
  .description("Add a new progress node to the DAG")
  .requiredOption("--title <title>", "Node title")
  .requiredOption("--track <trackId>", "Track ID")
  .option("--kind <kind>", "milestone | experiment | task | decision | idea", "task")
  .option("--status <status>", "planned | in_progress | baseline | suspended | waiting_review | completed | ended | stopped | deferred", "planned")
  .option("--priority <p>", "critical | high | normal | low")
  .option("--owner <owner>", "Owner")
  .option("--summary <text>", "Summary")
  .option("--next <text>", "Next action")
  .option("--depends <expr>", "Dependency expression, e.g. 'a AND (b OR c)'")
  .option("--metric <k=v>", "Metric key=value (repeatable)", collectOption, [])
  .option("--artifact <path>", "Artifact path (repeatable)", collectOption, [])
  .option("--tag <tag>", "Tag (repeatable, e.g. --tag 我 --tag 学长)", collectOption, [])
  .action(
    (
      nodeId: string,
      file: string | undefined,
      opts: {
        title: string;
        track: string;
        kind: NodeKind;
        status: NodeStatus;
        priority?: Priority;
        owner?: string;
        summary?: string;
        next?: string;
        depends?: string;
        metric?: string[];
        artifact?: string[];
        tag?: string[];
      },
    ) => {
      const treePath = resolveTreeFilePath(file);
      const doc = loadTreeDoc(treePath);
      const result = addNode(doc, {
        id: nodeId,
        track: opts.track,
        title: opts.title,
        kind: opts.kind,
        status: opts.status,
        priority: opts.priority,
        owner: opts.owner,
        summary: opts.summary,
        next_action: opts.next,
        depends_on: opts.depends ? parseDepExprString(opts.depends) : null,
        metrics: parseMetricPairs(opts.metric),
        artifacts: opts.artifact && opts.artifact.length > 0 ? opts.artifact : undefined,
        tags: opts.tag && opts.tag.length > 0 ? opts.tag : undefined,
      });
      saveTreeDoc(treePath, result.doc);
      console.log(`Added node "${nodeId}" in track "${opts.track}" (rev #${result.revision})`);
    },
  );

// ── rm ──────────────────────────────────────────────────────────────────────
program
  .command("rm <nodeId> [file]")
  .description("Remove a node and purge its references from downstream dependencies")
  .option("--downstream", "Also delete all transitive downstream dependents")
  .action((nodeId: string, file: string | undefined, opts: { downstream?: boolean }) => {
    const treePath = resolveTreeFilePath(file);
    const doc = loadTreeDoc(treePath);
    const result = removeNode(
      doc,
      nodeId,
      opts.downstream ? "delete_downstream" : "remove_references",
    );
    saveTreeDoc(treePath, result.doc);
    console.log(`Removed "${nodeId}" (rev #${result.revision})`);
  });

// ── track-add ───────────────────────────────────────────────────────────────
program
  .command("track-add <trackId> [file]")
  .description("Add a new parallel track")
  .requiredOption("--name <name>", "Track display name")
  .option("--color <hex>", "Accent hex color", "#6366F1")
  .option("--description <text>", "Track description")
  .action(
    (
      trackId: string,
      file: string | undefined,
      opts: { name: string; color?: string; description?: string },
    ) => {
      const treePath = resolveTreeFilePath(file);
      const doc = loadTreeDoc(treePath);
      const result = addTrack(doc, {
        id: trackId,
        name: opts.name,
        color: opts.color,
        description: opts.description,
      });
      saveTreeDoc(treePath, result.doc);
      console.log(`Added track "${trackId}" (rev #${result.revision})`);
    },
  );

// ── doctor ──────────────────────────────────────────────────────────────────
program
  .command("doctor [file]")
  .description("Validate DAG integrity, detect cycles, missing/stale artifacts, and stop-points")
  .action((file: string | undefined) => {
    const treePath = resolveTreeFilePath(file);
    const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
    console.log(
      `StatusTree Doctor — ${evaluated.doc.project.name} (${evaluated.stats.total} nodes, rev #${evaluated.doc.revision})`,
    );
    console.log(`Health: ${evaluated.stats.healthy ? "✅ HEALTHY" : "❌ ISSUES FOUND"}\n`);

    if (evaluated.stats.cyclePaths.length > 0) {
      console.log("Cycles:");
      for (const c of evaluated.stats.cyclePaths) {
        console.log(`  ❌ ${c.join(" -> ")} -> ${c[0]}`);
      }
    }

    if (evaluated.stats.warningNodeIds.length === 0) {
      console.log("No warnings or anomalies found.");
      return;
    }

    for (const id of evaluated.stats.warningNodeIds) {
      const nv = evaluated.nodesById[id]!;
      console.log(`• ${id} (${nv.node.title}) [${nv.derivedState}]`);
      for (const w of nv.warnings) {
        console.log(`    - ${w.kind}: ${JSON.stringify(w)}`);
      }
    }

    if (!evaluated.stats.healthy) {
      process.exit(1);
    }
  });

// ── conflicts (multi-agent conflict queue & CLI resolution) ─────────────────
const conflictsCmd = program
  .command("conflicts")
  .description("List or resolve multi-agent concurrent edit conflicts");

conflictsCmd
  .command("list [file]")
  .description("List open concurrent edit conflicts")
  .option("--json", "Output JSON")
  .action((file: string | undefined, opts: { json?: boolean }) => {
    const treePath = resolveTreeFilePath(file);
    const doc = loadTreeDoc(treePath);
    const settings = resolveSettings(doc);
    const open = (doc.conflicts ?? []).filter((c) => c.status === "open");
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            revision: doc.revision,
            mode: settings.concurrency.conflict_resolution_mode,
            coordinator: settings.concurrency.coordinator_harness,
            conflicts: open,
          },
          null,
          2,
        ),
      );
      return;
    }
    if (open.length === 0) {
      console.log("✅ No open conflicts.");
      return;
    }
    console.log(
      `⚔️ Open Conflicts (${open.length}) | mode=${settings.concurrency.conflict_resolution_mode} | coordinator=${settings.concurrency.coordinator_harness}\n`,
    );
    for (const c of open) {
      console.log(
        `• ${c.id} — ${c.node_title} (${c.node_id}): ${c.current_actor} vs ${c.incoming_actor}`,
      );
      console.log(`  fields: ${c.fields.map((f) => f.field).join(", ")}`);
    }
  });

conflictsCmd
  .command("resolve <conflictId> [file]")
  .description("Resolve an open conflict using keep_current, take_incoming, or ai")
  .option("-s, --strategy <mode>", "keep_current | take_incoming | ai", "keep_current")
  .option("--actor <name>", "Resolver identity", "cli")
  .action(
    async (
      conflictId: string,
      file: string | undefined,
      opts: { strategy: string; actor: string },
    ) => {
      const treePath = resolveTreeFilePath(file);
      const doc = loadTreeDoc(treePath);
      const conflict = (doc.conflicts ?? []).find(
        (c) => c.id === conflictId && c.status === "open",
      );
      if (!conflict) {
        throw new Error(`Open conflict "${conflictId}" not found`);
      }

      let mergedFields: Record<string, unknown> = {};
      let note = `Resolved via CLI (${opts.strategy})`;
      if (opts.strategy === "ai") {
        const suggestion = await generateAiConflictMerge(doc, conflict);
        mergedFields = suggestion.merged_values;
        note = `AI (${suggestion.model}): ${suggestion.rationale}`;
      } else if (opts.strategy === "take_incoming") {
        for (const f of conflict.fields) mergedFields[f.field] = f.incoming;
      } else {
        for (const f of conflict.fields) mergedFields[f.field] = f.current;
      }

      const res = await withTreeLock(treePath, () => {
        const fresh = loadTreeDoc(treePath);
        const out = resolveConflict(fresh, conflictId, mergedFields, {
          resolvedBy: opts.actor,
          resolutionNote: note,
        });
        saveTreeDoc(treePath, out.doc);
        recordRevisionSnapshot(treePath, out.doc);
        return out;
      });
      console.log(`✅ Resolved conflict ${conflictId} on "${res.resolvedConflict.node_id}" (rev #${res.revision})`);
      console.log(`   Note: ${note}`);
    },
  );

// ── export ──────────────────────────────────────────────────────────────────
program
  .command("export [file]")
  .description(
    "Export progress topology to html (single-file with embedded media), bundle (HTML+assets folder), zip, svg, markdown, json, or mermaid",
  )
  .option(
    "-f, --format <fmt>",
    "html | bundle | zip | svg | markdown | md | json | json-source | mermaid (defaults to project settings)",
  )
  .option("-o, --out <path>", "Output file or directory (required for bundle/zip)")
  .option("-d, --direction <dir>", "Mermaid direction: LR | TD", "LR")
  .option("-g, --group-by <rule>", "SVG swimlane grouping: track | status", "track")
  .option("--light", "Use light theme for SVG image export")
  .option("--calm", "Dim cross-lane wires in SVG image export")
  .option("--no-embed-media", "Do not embed files/media inside single-file HTML")
  .option("--max-asset-mb <mb>", "Max single asset size in MB for inline HTML")
  .option("-t, --track <id>", "Filter to a single track")
  .action(
    (
      file: string | undefined,
      opts: {
        format?: string;
        out?: string;
        direction?: string;
        groupBy?: string;
        light?: boolean;
        calm?: boolean;
        embedMedia?: boolean;
        maxAssetMb?: string;
        track?: string;
      },
    ) => {
      const treePath = resolveTreeFilePath(file);
      const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
      const webDistDir = findWebDistDir(import.meta.url);
      const exportCfg = resolveSettings(evaluated.doc).export;
      const fmt =
        opts.format ??
        (exportCfg.default_splice_export_mode === "multi_html"
          ? "multi-html-zip"
          : exportCfg.default_package_mode === "bundle"
            ? "zip"
            : "html");

      const htmlFormats = new Set(["html", "bundle", "zip", "multi-html", "multi-html-zip"]);
      if (htmlFormats.has(fmt) && !loadInlinedWebBundle(webDistDir)) {
        console.warn(
          `Warning: Built interactive Web UI bundle not found at "${webDistDir}". Falling back to plain-text HTML preview. Run "pnpm build" inside StatusTree first.`,
        );
      }

      if (fmt === "multi-html") {
        const outDir = opts.out ?? `${evaluated.doc.project.id}-spliced`;
        const res = writeMultiHtmlDirectory(treePath, evaluated, webDistDir, outDir);
        console.log(
          `Exported Multi-HTML spliced chapters (${res.htmlFiles.join(", ")} + ${res.assetCount} shared assets) -> ${res.outDir}`,
        );
        return;
      }

      if (fmt === "multi-html-zip") {
        const outFile = path.resolve(opts.out ?? `${evaluated.doc.project.id}-spliced-html.zip`);
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        const zipBuf = buildMultiHtmlZipBuffer(treePath, evaluated, webDistDir);
        fs.writeFileSync(outFile, zipBuf);
        console.log(
          `Exported Multi-HTML spliced ZIP (${(zipBuf.length / 1024).toFixed(1)} KB) -> ${outFile}`,
        );
        return;
      }

      if (fmt === "bundle") {
        const outDir = opts.out ?? `${evaluated.doc.project.id}-bundle`;
        const res = writeBundleDirectory(treePath, evaluated, webDistDir, outDir);
        console.log(
          `Exported portable bundle (${res.fileCount} files: index.html + assets/) -> ${res.outDir}`,
        );
        return;
      }

      if (fmt === "zip") {
        const outFile = path.resolve(opts.out ?? `${evaluated.doc.project.id}-bundle.zip`);
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        const zipBuf = buildBundleZipBuffer(treePath, evaluated, webDistDir);
        fs.writeFileSync(outFile, zipBuf);
        console.log(
          `Exported portable ZIP bundle (${(zipBuf.length / 1024).toFixed(1)} KB) -> ${outFile}`,
        );
        return;
      }

      let output: string;
      switch (fmt) {
        case "mermaid":
        case "mmd":
          output = exportMermaid(evaluated, {
            direction: opts.direction === "TD" ? "TD" : "LR",
            trackId: opts.track ?? null,
          });
          break;
        case "markdown":
        case "md":
          output = exportMarkdownReport(evaluated);
          break;
        case "svg":
          output = exportSvg(evaluated, {
            groupBy: opts.groupBy === "status" ? "status" : "track",
            trackId: opts.track ?? null,
            dark: !opts.light,
            calmCrossLane: Boolean(opts.calm),
          });
          break;
        case "html": {
          const maxMb = Math.max(
            1,
            opts.maxAssetMb ? Number(opts.maxAssetMb) : exportCfg.max_inline_file_mb,
          );
          output = buildSingleFileHtmlPackage(treePath, evaluated, webDistDir, {
            embedMedia: opts.embedMedia !== false,
            maxInlineFileBytes: maxMb * 1024 * 1024,
          });
          break;
        }
        case "json":
          output = exportFormattedJson(evaluated, { mode: "snapshot" });
          break;
        case "json-source":
          output = exportFormattedJson(evaluated, { mode: "source" });
          break;
        default:
          throw new Error(
            `Unsupported format "${fmt}". Use: html | bundle | zip | svg | markdown | json | json-source | mermaid`,
          );
      }

      if (opts.out) {
        const outPath = path.resolve(opts.out);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, output, "utf8");
        console.log(
          `Exported ${fmt} (${(Buffer.byteLength(output, "utf8") / 1024).toFixed(1)} KB) -> ${outPath}`,
        );
      } else {
        console.log(output);
      }
    },
  );

// ── sync-doc ────────────────────────────────────────────────────────────────
program
  .command("sync-doc <docFile> [file]")
  .description("Inject/update live progress briefing & Mermaid diagram inside AGENTS.md / CLAUDE.md / PROGRESS.md")
  .action((docFile: string, file: string | undefined) => {
    const treePath = resolveTreeFilePath(file);
    const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
    const absDoc = path.resolve(docFile);
    const existing = fs.existsSync(absDoc) ? fs.readFileSync(absDoc, "utf8") : "";
    const updated = applyDocSyncBlock(existing, evaluated);
    fs.mkdirSync(path.dirname(absDoc), { recursive: true });
    fs.writeFileSync(absDoc, updated, "utf8");
    console.log(`Synced StatusTree block into ${absDoc} (rev #${evaluated.doc.revision})`);
  });

// ── serve ───────────────────────────────────────────────────────────────────
program
  .command("serve [file]")
  .description("Launch interactive live-reloading Topology Progress Graph Web UI")
  .option("-p, --port <port>", "HTTP port", "4310")
  .option("--host <host>", "Bind host", "127.0.0.1")
  .action(async (file: string | undefined, opts: { port: string; host: string }) => {
    const treePath = resolveTreeFilePath(file);
    const srv = await startStatusTreeServer({
      treeFilePath: treePath,
      port: Number(opts.port),
      host: opts.host,
    });
    console.log(`StatusTree live UI running at ${srv.url}`);
    console.log(`Watching: ${treePath}`);
    console.log("Press Ctrl+C to stop.");

    const shutdown = async () => {
      await srv.close();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });

// ── watch (Live HTML / YAML Progress Monitor Client) ────────────────────────
program
  .command("watch [file]")
  .description(
    "Watch an exported StatusTree .html snapshot (or statustree.yaml) and alert immediately on semantic progress changes",
  )
  .option("--no-notify", "Disable native OS desktop notifications")
  .option("--no-web", "Terminal & desktop notifications only (skip local Web monitor UI)")
  .option("-p, --port <port>", "Local Web monitor UI port", "4312")
  .option("--host <host>", "Bind host for local Web monitor UI", "127.0.0.1")
  .option("--json", "Stream structured TreeDiffEvent objects as NDJSON lines")
  .action(
    async (
      file: string | undefined,
      opts: {
        notify: boolean;
        web: boolean;
        port: string;
        host: string;
        json?: boolean;
      },
    ) => {
      const targetPath =
        file && isHtmlTreeFile(file) ? path.resolve(file) : resolveTreeFilePath(file);
      if (!fs.existsSync(targetPath)) {
        throw new Error(`Watched file not found: ${targetPath}`);
      }

      const initial = loadTreeSnapshotFromFile(targetPath);
      const st = initial.evaluated.stats;
      const pct = Math.round(st.completionRatio * 100);
      const sourceLabel = initial.sourceType === "html" ? "HTML 快照 (只读监视)" : "YAML 进度图";

      const onDiff = (event: Parameters<typeof formatDiffTerminal>[0]) => {
        if (opts.json) {
          console.log(JSON.stringify(event));
        } else {
          console.log(formatDiffTerminal(event, { color: Boolean(process.stdout.isTTY) }));
          console.log("");
        }
      };

      const onWatchError = (err: Error) => {
        if (!opts.json) {
          console.error(`[watch] 读取或解析暂态错误（等待下次写入）: ${err.message}`);
        }
      };

      let closeFn: () => Promise<void>;
      let webUrl: string | null = null;

      if (opts.web) {
        const srv = await startStatusTreeServer({
          treeFilePath: targetPath,
          port: Number(opts.port),
          host: opts.host,
          watchMode: true,
          notify: opts.notify,
          onDiff,
          onWatchError,
        });
        webUrl = srv.url;
        closeFn = srv.close;
      } else {
        const watcher = await startTreeWatcher({
          filePath: targetPath,
          notify: opts.notify,
          onDiff,
          onError: onWatchError,
        });
        closeFn = watcher.close;
      }

      if (!opts.json) {
        console.log(`👁  StatusTree Watch — ${initial.evaluated.doc.project.name}`);
        console.log(`   目标文件: ${targetPath} [${sourceLabel}]`);
        console.log(
          `   当前进度: ${st.counts.completed + st.counts.ended}/${st.total} (${pct}%) · 全局基线 ${st.counts.baseline} · 已结题 ${st.counts.ended} · 进行中 ${st.counts.in_progress} · 已暂停 ${st.counts.suspended} · 待确认 ${st.counts.waiting_review} · 停点 ${st.counts.stopped}`,
        );
        console.log(`   桌面通知: ${opts.notify ? "已开启" : "已关闭"}`);
        if (webUrl) {
          console.log(`   实时看板: ${webUrl}`);
        }
        console.log("   正在监听文件改动，检测到进展变化将立即提醒（Ctrl+C 退出）...\n");
      }

      const shutdown = async () => {
        await closeFn();
        process.exit(0);
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    },
  );

// ── mcp ─────────────────────────────────────────────────────────────────────
program
  .command("mcp [file]")
  .description("Start StatusTree Model Context Protocol (MCP) stdio server for AI agents")
  .action(async (file: string | undefined) => {
    await startMcpServer(file);
  });

program.parseAsync(process.argv).catch((err) => {
  console.error("Error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
