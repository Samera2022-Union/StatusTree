/**
 * StatusTree MCP (Model Context Protocol) Server.
 *
 * Exposes live progress topology resources and mutation tools over stdio so
 * AI coding/research agents (Claude Code, Antigravity, Cursor, Codex, etc.)
 * can BOTH read anti-amnesia causal context AND write progress updates back
 * directly — closing the human <-> graph <-> agent feedback loop.
 */

import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  CONTENT_KINDS,
  CONTENT_PRESENTATIONS,
  DISPLAY_MODES,
  NODE_KINDS,
  NODE_STATUSES,
  PRIORITIES,
  RELATION_TYPES,
  addNode,
  applyDocSyncBlock,
  buildAgentBriefing,
  exportMermaid,
  formatBriefingMarkdown,
  loadAndEvaluateTree,
  loadTreeDoc,
  mutateTreeConcurrently,
  parseDepExprString,
  recordRevisionSnapshot,
  removeNode,
  resolveConflict,
  resolveSettings,
  resolveTreeFilePath,
  saveTreeDoc,
  setFocusNode,
  withTreeLock,
  type ContextBudget,
} from "../core/index.js";

export async function startMcpServer(defaultTreePath?: string): Promise<void> {
  const resolveFile = (override?: string) =>
    resolveTreeFilePath(override || defaultTreePath || process.env.STATUSTREE_FILE);

  // Per-session revision memory: automatically supplies base_revision for 3-way
  // concurrent conflict detection even when an agent omits base_revision!
  const sessionSeenRevision = new Map<string, number>();
  const rememberRevision = (treePath: string, doc: ReturnType<typeof loadTreeDoc>) => {
    sessionSeenRevision.set(treePath, doc.revision);
    recordRevisionSnapshot(treePath, doc);
  };

  const server = new McpServer({
    name: "statustree",
    version: "0.1.0",
  });

  // ── Resources ─────────────────────────────────────────────────────────────
  server.resource(
    "progress-briefing",
    "statustree://briefing",
    {
      description:
        "Live AI-agent executive briefing of the project's parallel progress topology, active focus, stop-points, waiting-review gates, and ready frontier.",
      mimeType: "text/markdown",
    },
    async () => {
      const file = resolveFile();
      const { evaluated } = loadAndEvaluateTree(file, { checkArtifacts: true });
      rememberRevision(file, evaluated.doc);
      const briefing = buildAgentBriefing(evaluated, { budget: "standard" });
      const md = formatBriefingMarkdown(briefing, "standard");
      return {
        contents: [
          {
            uri: "statustree://briefing",
            mimeType: "text/markdown",
            text: md,
          },
        ],
      };
    },
  );

  server.resource(
    "progress-graph-json",
    "statustree://graph",
    {
      description: "Full evaluated StatusTree DAG JSON (nodes, derived states, metrics, blockers, critical path).",
      mimeType: "application/json",
    },
    async () => {
      const file = resolveFile();
      const { evaluated } = loadAndEvaluateTree(file, { checkArtifacts: true });
      return {
        contents: [
          {
            uri: "statustree://graph",
            mimeType: "application/json",
            text: JSON.stringify(evaluated, null, 2),
          },
        ],
      };
    },
  );

  // ── Tool 1: get_progress_briefing ─────────────────────────────────────────
  server.tool(
    "get_progress_briefing",
    "Get an anti-amnesia progress briefing showing where current work sits in the overall parallel project topology, stop-points, human decisions, waiting-review guardrails, and ready frontier. Call this at the start of a task or before making architectural/experimental decisions.",
    {
      file: z.string().optional().describe("Optional path to statustree.yaml"),
      focus_node: z
        .string()
        .optional()
        .describe("Optional node ID to get deep causal upstream/downstream/sibling context for that specific node"),
      track: z.string().optional().describe("Optional track ID to scope the briefing"),
      budget: z
        .enum(["compact", "standard", "full"])
        .optional()
        .describe("Token detail budget (default: standard)"),
    },
    async ({ file, focus_node, track, budget }) => {
      const treePath = resolveFile(file);
      const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
      rememberRevision(treePath, evaluated.doc);
      const b: ContextBudget = budget ?? "standard";
      const briefing = buildAgentBriefing(evaluated, {
        focusNodeId: focus_node,
        trackId: track,
        budget: b,
      });
      const md = formatBriefingMarkdown(briefing, b);
      return {
        content: [{ type: "text", text: md }],
      };
    },
  );

  // ── Tool 2: get_actionable_frontier ───────────────────────────────────────
  server.tool(
    "get_actionable_frontier",
    "List all currently ready (unblocked) nodes ranked by critical path, priority, and downstream unlock impact, plus waiting-review, suspended (paused), and active-focus items.",
    {
      file: z.string().optional().describe("Optional path to statustree.yaml"),
    },
    async ({ file }) => {
      const treePath = resolveFile(file);
      const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
      rememberRevision(treePath, evaluated.doc);
      const payload = {
        criticalPath: evaluated.stats.criticalPath,
        activeFocus: evaluated.stats.activeFocusIds.map((id) => ({
          id,
          title: evaluated.nodesById[id]!.node.title,
          state: evaluated.nodesById[id]!.derivedState,
          humanNote: evaluated.nodesById[id]!.node.human_note,
          nextAction: evaluated.nodesById[id]!.node.next_action,
        })),
        readyFrontier: evaluated.stats.readyFrontierIds.map((id) => {
          const nv = evaluated.nodesById[id]!;
          return {
            id,
            title: nv.node.title,
            track: nv.node.track,
            priority: nv.node.priority ?? "normal",
            onCriticalPath: nv.onCriticalPath,
            unlocksCount: nv.unlocksCount,
            unlocksNodeIds: nv.unlocksNodeIds,
            nextAction: nv.node.next_action,
            summary: nv.node.summary,
          };
        }),
        suspended: evaluated.stats.suspendedIds.map((id) => {
          const nv = evaluated.nodesById[id]!;
          return {
            id,
            title: nv.node.title,
            track: nv.node.track,
            progress: nv.node.progress,
            owner: nv.node.owner,
            summary: nv.node.summary,
            nextAction: nv.node.next_action,
            humanNote: nv.node.human_note,
          };
        }),
        waitingReview: evaluated.stats.waitingReviewIds.map((id) => {
          const nv = evaluated.nodesById[id]!;
          return {
            id,
            title: nv.node.title,
            owner: nv.node.owner,
            summary: nv.node.summary,
            humanNote: nv.node.human_note,
          };
        }),
      };
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      };
    },
  );

  // ── Tool 3: update_node ───────────────────────────────────────────────────
  server.tool(
    "update_node",
    "Update a progress node's status (including pausing via 'suspended' or safely concluding a research direction's origin node via 'ended'), progress percentage, summary, quantitative metrics, artifacts, next_action, stop_reason, or active_focus. Immediately persists to statustree.yaml and live-reloads the human visualization UI.",
    {
      file: z.string().optional().describe("Optional path to statustree.yaml"),
      node_id: z.string().describe("Target node ID"),
      status: z
        .enum(NODE_STATUSES)
        .optional()
        .describe(
          "Node status: planned | in_progress | baseline (promoted to global objective/baseline, independent non-completed state) | suspended (paused) | waiting_review | completed | ended (topic safely concluded on origin node) | stopped | deferred",
        ),
      progress: z.number().min(0).max(100).optional(),
      summary: z.string().optional(),
      next_action: z.string().optional(),
      stop_reason: z.string().optional(),
      human_note: z.string().optional(),
      owner: z.string().optional(),
      priority: z.enum(PRIORITIES).optional(),
      active_focus: z.boolean().optional(),
      splice_point: z
        .object({
          enabled: z.boolean(),
          title: z.string().optional(),
          slug: z.string().optional(),
          default_downstream_visibility: z.enum(["hidden", "dimmed", "visible"]).optional(),
        })
        .nullable()
        .optional()
        .describe("Mark/unmark this node as a phased splice point separating large graphs into chapters or linked HTML pages"),
      display_mode: z
        .enum(DISPLAY_MODES)
        .optional()
        .describe("Layer 1 display mode in viewer: 'structured' (status card) or 'markdown' (free-form Markdown doc)"),
      content_presentation: z
        .enum(CONTENT_PRESENTATIONS)
        .optional()
        .describe("Layer 2 drawer expansion: 'inline' (expand compiled MD & media in sidebar) or 'compact' (clickable file list)"),
      markdown: z.string().optional().describe("Inline free-form Markdown body when display_mode='markdown'"),
      markdown_file: z
        .string()
        .optional()
        .describe("Primary Markdown file path to render when display_mode='markdown'"),
      merge_metrics: z
        .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
        .optional()
        .describe("Key-value metrics to add/update on this node"),
      add_artifacts: z
        .array(z.string())
        .optional()
        .describe("Relative or absolute file paths of reports/scripts/figures/videos to link"),
      tags: z
        .array(z.string())
        .optional()
        .describe("Replace node tags (e.g. ['我', '学长', '课题B']) to mark ownership or overlapping sub-topics"),
      add_tags: z
        .array(z.string())
        .optional()
        .describe("Append tag(s) to this node without removing existing ones"),
      remove_tags: z
        .array(z.string())
        .optional()
        .describe("Remove specific tag(s) from this node"),
      cascade_tags_to_downstream: z
        .boolean()
        .optional()
        .describe("When true, also apply tags/add_tags/remove_tags to all downstream depends_on/spawns sub-topic nodes"),
      add_contents: z
        .array(
          z.object({
            title: z.string().optional(),
            kind: z.enum(CONTENT_KINDS).optional(),
            path: z.string().optional(),
            text: z.string().optional(),
            caption: z.string().optional(),
            url: z.string().optional(),
          }),
        )
        .optional()
        .describe("Rich content bindings (inline text passages, images, videos, audio, PDFs, or external links)"),
      depends_on: z
        .string()
        .optional()
        .describe("Optional boolean dependency expression string, e.g. 'a AND (b OR c)' or '' to clear"),
      harness: z
        .string()
        .optional()
        .describe("Optional harness/agent identifier (e.g. 'antigravity', 'claude-code', 'codex', 'deepseek-harness') for multi-agent conflict attribution"),
      base_revision: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe("Optional document revision this edit is based on (auto-inferred from session reads if omitted)"),
      force: z
        .boolean()
        .optional()
        .describe("Set true only when explicitly authorized to bypass 3-way conflict checks"),
    },
    async (args) => {
      const treePath = resolveFile(args.file);
      const effectiveBaseRev = args.base_revision ?? sessionSeenRevision.get(treePath);
      const actor = args.harness?.trim() || process.env.STATUSTREE_HARNESS || "mcp-agent";
      const result = await mutateTreeConcurrently(
        treePath,
        args.node_id,
        {
          status: args.status,
          progress: args.progress,
          summary: args.summary,
          next_action: args.next_action,
          stop_reason: args.stop_reason,
          human_note: args.human_note,
          owner: args.owner,
          priority: args.priority,
          active_focus: args.active_focus,
          splice_point: args.splice_point,
          display_mode: args.display_mode,
          content_presentation: args.content_presentation,
          markdown: args.markdown,
          markdown_file: args.markdown_file,
          mergeMetrics: args.merge_metrics,
          addArtifacts: args.add_artifacts,
          addContents: args.add_contents,
          tags: args.tags,
          addTags: args.add_tags,
          removeTags: args.remove_tags,
          cascadeTagsToDownstream: args.cascade_tags_to_downstream,
          depends_on:
            args.depends_on !== undefined
              ? parseDepExprString(args.depends_on)
              : undefined,
        },
        {
          baseRevision: effectiveBaseRev,
          actor,
          force: args.force === true,
        },
      );

      if (result.outcome !== "conflict") {
        sessionSeenRevision.set(treePath, result.revision);
      }

      const settings = resolveSettings(result.doc);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: result.outcome !== "conflict",
                outcome: result.outcome,
                file: treePath,
                revision: result.revision,
                changedNodeIds: result.changedNodeIds,
                newlyReadyNodeIds: result.newlyReadyNodeIds,
                autoMergedFields: result.autoMergedFields,
                aiAutoResolved: result.aiAutoResolved,
                conflict: result.conflict,
                coordinatorHint:
                  result.outcome === "conflict"
                    ? settings.concurrency.conflict_resolution_mode === "coordinator_harness"
                      ? `Conflict queued for designated top-level coordinator "${settings.concurrency.coordinator_harness}". Call list_conflicts / resolve_conflict as the coordinator, or resolve in the Web UI.`
                      : "Conflict queued for manual or AI-assisted merge in StatusTree Web UI (`冲突合并`) or via resolve_conflict."
                    : undefined,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // ── Tool 4: set_focus ─────────────────────────────────────────────────────
  server.tool(
    "set_focus",
    "Move the 'YOU ARE HERE' active_focus marker to a node so both humans and future agent turns immediately see what is being worked on.",
    {
      file: z.string().optional(),
      node_id: z.string(),
      exclusive: z.boolean().optional().default(true),
    },
    async ({ file, node_id, exclusive }) => {
      const treePath = resolveFile(file);
      const doc = loadTreeDoc(treePath);
      const result = setFocusNode(doc, node_id, exclusive);
      saveTreeDoc(treePath, result.doc);
      return {
        content: [
          {
            type: "text",
            text: `Focus set to "${node_id}" (rev #${result.revision}).`,
          },
        ],
      };
    },
  );

  // ── Tool 5: add_node ──────────────────────────────────────────────────────
  server.tool(
    "add_node",
    "Add a new task/experiment/milestone/decision/idea node into the StatusTree DAG.",
    {
      file: z.string().optional(),
      id: z.string().describe("Human-readable slug ID, e.g. 'exp5-continual-matrix'"),
      track: z.string().describe("Existing track ID"),
      title: z.string(),
      kind: z.enum(NODE_KINDS).optional().default("task"),
      status: z.enum(NODE_STATUSES).optional().default("planned"),
      priority: z.enum(PRIORITIES).optional(),
      owner: z.string().optional(),
      summary: z.string().optional(),
      next_action: z.string().optional(),
      depends_on: z
        .string()
        .optional()
        .describe("Optional boolean dependency expression, e.g. 'step0 AND (t1 OR t2)'"),
      artifacts: z.array(z.string()).optional(),
      tags: z.array(z.string()).optional().describe("Optional tags (e.g. ['我', '课题B'])"),
      relations: z
        .array(
          z.object({
            to: z.string(),
            type: z.enum(RELATION_TYPES),
            label: z.string().optional(),
          }),
        )
        .optional(),
    },
    async (args) => {
      const treePath = resolveFile(args.file);
      const doc = loadTreeDoc(treePath);
      const result = addNode(doc, {
        id: args.id,
        track: args.track,
        title: args.title,
        kind: args.kind,
        status: args.status,
        priority: args.priority,
        owner: args.owner,
        summary: args.summary,
        next_action: args.next_action,
        depends_on: args.depends_on ? parseDepExprString(args.depends_on) : null,
        artifacts: args.artifacts,
        tags: args.tags,
        relations: args.relations,
      });
      saveTreeDoc(treePath, result.doc);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              { ok: true, id: args.id, revision: result.revision },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // ── Tool 6: remove_node ───────────────────────────────────────────────────
  server.tool(
    "remove_node",
    "Remove a node from the StatusTree and purge its dependency references.",
    {
      file: z.string().optional(),
      node_id: z.string(),
      strategy: z
        .enum(["remove_references", "delete_downstream"])
        .optional()
        .default("remove_references"),
    },
    async ({ file, node_id, strategy }) => {
      const treePath = resolveFile(file);
      const doc = loadTreeDoc(treePath);
      const result = removeNode(doc, node_id, strategy);
      saveTreeDoc(treePath, result.doc);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              { ok: true, revision: result.revision, changedNodeIds: result.changedNodeIds },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // ── Tool 7: check_health ──────────────────────────────────────────────────
  server.tool(
    "check_health",
    "Run graph diagnostics: cycles, invalid/dangling references, missing artifact files, stale nodes whose linked artifacts changed more recently on disk, and active stop-points.",
    {
      file: z.string().optional(),
    },
    async ({ file }) => {
      const treePath = resolveFile(file);
      const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
      const issues = evaluated.stats.warningNodeIds.map((id) => ({
        nodeId: id,
        title: evaluated.nodesById[id]!.node.title,
        state: evaluated.nodesById[id]!.derivedState,
        warnings: evaluated.nodesById[id]!.warnings,
      }));
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                healthy: evaluated.stats.healthy,
                cyclePaths: evaluated.stats.cyclePaths,
                warningCount: issues.length,
                issues,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // ── Tool 8: sync_agent_doc ────────────────────────────────────────────────
  server.tool(
    "sync_agent_doc",
    "Sync a live compact StatusTree briefing + Mermaid diagram between <!-- STATUSTREE:START --> and <!-- STATUSTREE:END --> markers in a Markdown file (e.g. AGENTS.md, CLAUDE.md, PROGRESS.md).",
    {
      file: z.string().optional().describe("Optional path to statustree.yaml"),
      target_doc: z.string().describe("Path to Markdown file to update/create"),
    },
    async ({ file, target_doc }) => {
      const treePath = resolveFile(file);
      const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
      const absDoc = path.resolve(target_doc);
      const existing = fs.existsSync(absDoc) ? fs.readFileSync(absDoc, "utf8") : "";
      const updated = applyDocSyncBlock(existing, evaluated);
      fs.mkdirSync(path.dirname(absDoc), { recursive: true });
      fs.writeFileSync(absDoc, updated, "utf8");
      return {
        content: [
          {
            type: "text",
            text: `Synced StatusTree briefing & Mermaid graph into ${absDoc} (rev #${evaluated.doc.revision}).`,
          },
        ],
      };
    },
  );

  // ── Tool 9: export_mermaid ────────────────────────────────────────────────
  server.tool(
    "export_mermaid",
    "Export the current progress topology as a Mermaid flowchart (embeddable directly in chat or reports).",
    {
      file: z.string().optional(),
      track: z.string().optional(),
      direction: z.enum(["LR", "TD"]).optional().default("LR"),
    },
    async ({ file, track, direction }) => {
      const treePath = resolveFile(file);
      const { evaluated } = loadAndEvaluateTree(treePath, { checkArtifacts: true });
      const mermaid = exportMermaid(evaluated, {
        trackId: track ?? null,
        direction,
      });
      return {
        content: [{ type: "text", text: "```mermaid\n" + mermaid + "\n```" }],
      };
    },
  );

  // ── Tool 10: list_conflicts ───────────────────────────────────────────────
  server.tool(
    "list_conflicts",
    "List all open multi-agent concurrent edit conflicts on this StatusTree, including 3-way field diffs (base/current/incoming) and the designated top-level Coordinator Harness.",
    {
      file: z.string().optional(),
    },
    async ({ file }) => {
      const treePath = resolveFile(file);
      const doc = loadTreeDoc(treePath);
      rememberRevision(treePath, doc);
      const settings = resolveSettings(doc);
      const openConflicts = (doc.conflicts ?? []).filter((c) => c.status === "open");
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                revision: doc.revision,
                conflictResolutionMode: settings.concurrency.conflict_resolution_mode,
                coordinatorHarness: settings.concurrency.coordinator_harness,
                openConflictCount: openConflicts.length,
                conflicts: openConflicts,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // ── Tool 11: resolve_conflict ─────────────────────────────────────────────
  server.tool(
    "resolve_conflict",
    "Resolve an open multi-agent conflict by supplying merged field values. Intended for the designated top-level Coordinator Harness or an authorized human/agent.",
    {
      file: z.string().optional(),
      conflict_id: z.string().describe("Open conflict ID from list_conflicts"),
      merged_fields: z
        .record(z.string(), z.unknown())
        .describe("Final merged values for each conflicting field (e.g. { status: 'in_progress', summary: '...' })"),
      harness: z
        .string()
        .optional()
        .describe("Identifier of the coordinator harness resolving this conflict"),
      resolution_note: z
        .string()
        .optional()
        .describe("Short rationale explaining how both branches were merged"),
    },
    async ({ file, conflict_id, merged_fields, harness, resolution_note }) => {
      const treePath = resolveFile(file);
      const actor = harness?.trim() || process.env.STATUSTREE_HARNESS || "coordinator";
      const result = await withTreeLock(treePath, () => {
        const doc = loadTreeDoc(treePath);
        const settings = resolveSettings(doc);
        if (
          settings.concurrency.conflict_resolution_mode === "coordinator_harness" &&
          settings.concurrency.coordinator_harness &&
          harness &&
          harness.trim() !== settings.concurrency.coordinator_harness
        ) {
          throw new Error(
            `Only designated coordinator harness "${settings.concurrency.coordinator_harness}" is configured to auto-resolve conflicts (received "${harness}").`,
          );
        }
        const res = resolveConflict(doc, conflict_id, merged_fields, {
          resolvedBy: actor,
          resolutionNote: resolution_note,
        });
        saveTreeDoc(treePath, res.doc);
        recordRevisionSnapshot(treePath, res.doc);
        return res;
      });
      sessionSeenRevision.set(treePath, result.revision);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                revision: result.revision,
                resolvedConflictId: conflict_id,
                nodeId: result.resolvedConflict.node_id,
                resolvedBy: actor,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

// Allow running directly as a standalone executable script
if (process.argv[1] && process.argv[1].endsWith("server.js")) {
  startMcpServer(process.argv[2]).catch((err) => {
    console.error("StatusTree MCP server error:", err);
    process.exit(1);
  });
}
