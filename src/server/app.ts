/**
 * Local HTTP + SSE live-reload server for StatusTree.
 *
 * Bridges humans (interactive Topology Web UI) and AI agents (CLI / MCP / direct YAML edits):
 * - Watches `statustree.yaml` via chokidar and broadcasts SSE updates to connected browsers
 * - Exposes REST endpoints for live editing (status, focus, human review notes, metrics, new nodes)
 * - Safely serves whitelisted project artifact files for in-app preview
 * - Serves compiled Web UI from `dist/web/`
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  addNode,
  addTrack,
  attachAiSuggestionToConflict,
  buildAgentBriefing,
  buildBundleZipBuffer,
  buildGraphViewModel,
  buildMultiHtmlZipBuffer,
  buildSingleFileHtmlPackage,
  clearLocalProviderApiKey,
  collectDeclaredFilePaths,
  exportFormattedJson,
  exportMarkdownReport,
  exportMermaid,
  exportSvg,
  findWebDistDir,
  formatBriefingMarkdown,
  generateAiConflictMerge,
  inferContentKind,
  inferMimeType,
  isBinaryMediaKind,
  isHtmlTreeFile,
  loadAndEvaluateTree,
  loadTreeDoc,
  mutateTreeConcurrently,
  parseDepExprInput,
  recordRevisionSnapshot,
  removeNode,
  resolveConflict,
  resolveProviderApiKey,
  resolveSettings,
  saveTreeDoc,
  setFocusNode,
  setLocalProviderApiKey,
  startTreeWatcher,
  testAiProviderConnection,
  updateSettings,
  withTreeLock,
  type ContextBudget,
  type LoadedTreeSnapshot,
  type StatusTreeSettings,
  type TreeDiffEvent,
  type UpdateNodePatch,
} from "../core/index.js";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, data: unknown) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

export interface StartServerOptions {
  treeFilePath: string;
  port?: number;
  host?: string;
  watchMode?: boolean;
  notify?: boolean;
  onDiff?: (event: TreeDiffEvent, snapshot: LoadedTreeSnapshot) => void;
  onWatchError?: (err: Error) => void;
}

export interface RunningServer {
  url: string;
  port: number;
  sourceType: "html" | "yaml";
  close: () => Promise<void>;
}

export async function startStatusTreeServer(
  options: StartServerOptions,
): Promise<RunningServer> {
  const treeFilePath = path.resolve(options.treeFilePath);
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4310;
  const webDistDir = findWebDistDir(import.meta.url);
  const htmlSource = isHtmlTreeFile(treeFilePath);
  const watchMode = Boolean(options.watchMode || htmlSource);
  const readOnly = htmlSource;

  const sseClients = new Set<http.ServerResponse>();

  const broadcastSse = (eventName: string, data: unknown) => {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const broadcastUpdate = (reason: string) => {
    broadcastSse("update", { reason, ts: Date.now() });
  };

  // Watch the tree YAML/JSON or exported HTML file for external changes & compute semantic diffs
  const watcher = await startTreeWatcher({
    filePath: treeFilePath,
    notify: options.notify ?? false,
    onDiff: (diff, snapshot) => {
      broadcastSse("diff", diff);
      broadcastUpdate("file_changed");
      options.onDiff?.(diff, snapshot);
    },
    onError: (err) => {
      options.onWatchError?.(err);
    },
  });

  const loadCurrentEvaluated = () => {
    if (htmlSource) {
      const snap = watcher.getCurrentSnapshot();
      return { evaluated: snap.evaluated, rootDir: snap.rootDir };
    }
    const { evaluated, rootDir } = loadAndEvaluateTree(treeFilePath, {
      checkArtifacts: true,
    });
    recordRevisionSnapshot(treeFilePath, evaluated.doc);
    return { evaluated, rootDir };
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? `${host}:${port}`}`);
      const pathname = decodeURIComponent(url.pathname);
      const method = req.method ?? "GET";

      if (readOnly && method !== "GET" && pathname.startsWith("/api/")) {
        return sendJson(res, 403, {
          error: "当前处于 HTML 实时监视模式（只读），不支持直接修改节点。",
        });
      }

      // ── SSE stream ──────────────────────────────────────────────────
      if (method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write(
          `event: connected\ndata: ${JSON.stringify({ filePath: treeFilePath, watchMode, sourceType: htmlSource ? "html" : "yaml" })}\n\n`,
        );
        sseClients.add(res);
        const heartbeat = setInterval(() => {
          try {
            res.write(`: heartbeat\n\n`);
          } catch {
            clearInterval(heartbeat);
            sseClients.delete(res);
          }
        }, 25000);
        req.on("close", () => {
          clearInterval(heartbeat);
          sseClients.delete(res);
        });
        return;
      }

      // ── GET /api/changes ────────────────────────────────────────────
      if (method === "GET" && pathname === "/api/changes") {
        return sendJson(res, 200, {
          watchMode,
          sourceType: htmlSource ? "html" : "yaml",
          changes: watcher.getHistory(),
        });
      }

      // ── GET /api/state ──────────────────────────────────────────────
      if (method === "GET" && pathname === "/api/state") {
        const { evaluated, rootDir } = loadCurrentEvaluated();
        const trackId = url.searchParams.get("trackId") || null;
        const tagIdsRaw = url.searchParams.get("tagIds");
        const tagIds = tagIdsRaw
          ? tagIdsRaw
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : null;
        const tagMatchMode =
          url.searchParams.get("tagMatchMode") === "all" ? "all" : "any";
        const healthMode = url.searchParams.get("healthMode") === "true";
        const includeSoftEdges = url.searchParams.get("includeSoftEdges") !== "false";
        const hideDeferred = url.searchParams.get("hideDeferred") === "true";

        const graph = buildGraphViewModel(evaluated, {
          trackId,
          tagIds,
          tagMatchMode,
          healthMode,
          includeSoftEdges,
          hideDeferred,
        });
        const briefing = buildAgentBriefing(evaluated, { budget: "standard" });
        const briefingMarkdown = formatBriefingMarkdown(briefing, "standard");
        const mermaid = exportMermaid(evaluated, { direction: "LR" });
        const resolvedSettings = resolveSettings(evaluated.doc);
        const { status: providerSecretStatus } = resolveProviderApiKey(
          evaluated.doc.project.id,
          resolvedSettings.ai_provider,
        );

        return sendJson(res, 200, {
          filePath: treeFilePath,
          rootDir,
          watchMode,
          readOnly,
          sourceType: htmlSource ? "html" : "yaml",
          recentChanges: watcher.getHistory(),
          evaluated,
          graph,
          briefing,
          briefingMarkdown,
          mermaid,
          resolvedSettings,
          providerSecretStatus,
        });
      }

      // ── GET /api/briefing ───────────────────────────────────────────
      if (method === "GET" && pathname === "/api/briefing") {
        const { evaluated } = loadCurrentEvaluated();
        const focusNodeId = url.searchParams.get("node") || undefined;
        const trackId = url.searchParams.get("track") || undefined;
        const budgetRaw = url.searchParams.get("budget");
        const budget: ContextBudget =
          budgetRaw === "compact" || budgetRaw === "full" ? budgetRaw : "standard";

        const briefing = buildAgentBriefing(evaluated, {
          focusNodeId,
          trackId,
          budget,
        });
        const markdown = formatBriefingMarkdown(briefing, budget);
        return sendJson(res, 200, { briefing, markdown });
      }

      // ── PATCH /api/nodes/:id (Concurrency-Safe 3-Way Merge) ─────────
      const patchMatch = pathname.match(/^\/api\/nodes\/([^/]+)$/);
      if (method === "PATCH" && patchMatch) {
        const nodeId = patchMatch[1]!;
        const body = await readJsonBody(req);
        const baseRevision =
          typeof body.base_revision === "number" ? body.base_revision : undefined;
        const actor = typeof body.actor === "string" ? body.actor : "human-web";
        const force = body.force === true;
        const rawPatch: Record<string, unknown> = { ...body };
        delete rawPatch.base_revision;
        delete rawPatch.actor;
        delete rawPatch.force;

        const patch: UpdateNodePatch = rawPatch as UpdateNodePatch;
        if ("depends_on" in rawPatch) {
          patch.depends_on = parseDepExprInput(rawPatch.depends_on, "depends_on");
        }
        const result = await mutateTreeConcurrently(treeFilePath, nodeId, patch, {
          baseRevision,
          actor,
          force,
        });
        broadcastUpdate(result.outcome === "conflict" ? "conflict_detected" : "node_updated");
        const { evaluated } = loadAndEvaluateTree(treeFilePath, { checkArtifacts: true });
        return sendJson(res, result.outcome === "conflict" ? 409 : 200, {
          outcome: result.outcome,
          revision: result.revision,
          changedNodeIds: result.changedNodeIds,
          newlyReadyNodeIds: result.newlyReadyNodeIds,
          autoMergedFields: result.autoMergedFields,
          conflict: result.conflict,
          aiAutoResolved: result.aiAutoResolved,
          evaluated,
        });
      }

      // ── GET / PUT /api/settings + Test AI Provider ──────────────────
      if (method === "GET" && pathname === "/api/settings") {
        const doc = loadTreeDoc(treeFilePath);
        const settings = resolveSettings(doc);
        const { status: secretStatus } = resolveProviderApiKey(
          doc.project.id,
          settings.ai_provider,
        );
        return sendJson(res, 200, { settings, secretStatus });
      }

      if (method === "PUT" && pathname === "/api/settings") {
        const body = await readJsonBody(req);
        const partialSettings = (body.settings ?? body) as Partial<StatusTreeSettings>;
        const localApiKey =
          typeof body.localApiKey === "string" ? body.localApiKey : undefined;
        const clearLocalKey = body.clearLocalApiKey === true;

        const updated = await withTreeLock(treeFilePath, () => {
          const doc = loadTreeDoc(treeFilePath);
          const resMut = updateSettings(doc, partialSettings);
          saveTreeDoc(treeFilePath, resMut.doc);
          recordRevisionSnapshot(treeFilePath, resMut.doc);
          if (clearLocalKey) {
            clearLocalProviderApiKey(resMut.doc.project.id);
          } else if (localApiKey !== undefined && localApiKey.trim()) {
            setLocalProviderApiKey(resMut.doc.project.id, localApiKey.trim());
          }
          return resMut;
        });

        broadcastUpdate("settings_updated");
        const resolved = resolveSettings(updated.doc);
        const { status: secretStatus } = resolveProviderApiKey(
          updated.doc.project.id,
          resolved.ai_provider,
        );
        return sendJson(res, 200, {
          revision: updated.revision,
          settings: resolved,
          secretStatus,
        });
      }

      if (method === "POST" && pathname === "/api/settings/test-provider") {
        const body = await readJsonBody(req);
        const doc = loadTreeDoc(treeFilePath);
        const mergedSettings = resolveSettings({
          ...doc,
          settings: {
            ...(doc.settings ?? {}),
            ai_provider: {
              ...(doc.settings?.ai_provider ?? {}),
              ...((body.ai_provider as Record<string, unknown>) ?? {}),
            },
          },
        });
        const overrideApiKey =
          typeof body.localApiKey === "string" && body.localApiKey.trim()
            ? body.localApiKey.trim()
            : undefined;
        const testRes = await testAiProviderConnection(
          doc.project.id,
          mergedSettings.ai_provider,
          overrideApiKey,
        );
        return sendJson(res, 200, testRes);
      }

      // ── GET /api/conflicts, POST /api/conflicts/:id/resolve, ai-merge
      if (method === "GET" && pathname === "/api/conflicts") {
        const doc = loadTreeDoc(treeFilePath);
        const settings = resolveSettings(doc);
        const openConflicts = (doc.conflicts ?? []).filter((c) => c.status === "open");
        return sendJson(res, 200, {
          conflicts: openConflicts,
          conflictResolutionMode: settings.concurrency.conflict_resolution_mode,
          coordinatorHarness: settings.concurrency.coordinator_harness,
        });
      }

      const resolveConflictMatch = pathname.match(/^\/api\/conflicts\/([^/]+)\/resolve$/);
      if (method === "POST" && resolveConflictMatch) {
        const conflictId = resolveConflictMatch[1]!;
        const body = await readJsonBody(req);
        const mergedFields =
          body.mergedFields && typeof body.mergedFields === "object"
            ? (body.mergedFields as Record<string, unknown>)
            : {};
        const resolvedBy =
          typeof body.resolvedBy === "string" ? body.resolvedBy : "human-web";
        const resolutionNote =
          typeof body.resolutionNote === "string" ? body.resolutionNote : undefined;

        const result = await withTreeLock(treeFilePath, () => {
          const doc = loadTreeDoc(treeFilePath);
          const resMut = resolveConflict(doc, conflictId, mergedFields, {
            resolvedBy,
            resolutionNote,
          });
          saveTreeDoc(treeFilePath, resMut.doc);
          recordRevisionSnapshot(treeFilePath, resMut.doc);
          return resMut;
        });

        broadcastUpdate("conflict_resolved");
        const { evaluated } = loadAndEvaluateTree(treeFilePath, { checkArtifacts: true });
        return sendJson(res, 200, {
          revision: result.revision,
          resolvedConflict: result.resolvedConflict,
          evaluated,
        });
      }

      const aiMergeMatch = pathname.match(/^\/api\/conflicts\/([^/]+)\/ai-merge$/);
      if (method === "POST" && aiMergeMatch) {
        const conflictId = aiMergeMatch[1]!;
        const doc = loadTreeDoc(treeFilePath);
        const conflict = (doc.conflicts ?? []).find(
          (c) => c.id === conflictId && c.status === "open",
        );
        if (!conflict) {
          return sendJson(res, 404, { error: `Open conflict "${conflictId}" not found` });
        }
        const suggestion = await generateAiConflictMerge(doc, conflict);
        await withTreeLock(treeFilePath, () => {
          const fresh = loadTreeDoc(treeFilePath);
          const next = attachAiSuggestionToConflict(fresh, conflictId, suggestion);
          saveTreeDoc(treeFilePath, next);
          recordRevisionSnapshot(treeFilePath, next);
        });
        broadcastUpdate("conflict_ai_suggested");
        const { evaluated } = loadAndEvaluateTree(treeFilePath, { checkArtifacts: true });
        return sendJson(res, 200, {
          suggestion,
          conflict: evaluated.doc.conflicts?.find((c) => c.id === conflictId),
          evaluated,
        });
      }

      // ── POST /api/nodes/:id/focus ───────────────────────────────────
      const focusMatch = pathname.match(/^\/api\/nodes\/([^/]+)\/focus$/);
      if (method === "POST" && focusMatch) {
        const nodeId = focusMatch[1]!;
        const body = await readJsonBody(req);
        const exclusive = body.exclusive !== false;
        const doc = loadTreeDoc(treeFilePath);
        const result = setFocusNode(doc, nodeId, exclusive);
        saveTreeDoc(treeFilePath, result.doc);
        broadcastUpdate("focus_changed");
        const { evaluated } = loadAndEvaluateTree(treeFilePath, { checkArtifacts: true });
        return sendJson(res, 200, { revision: result.revision, evaluated });
      }

      // ── POST /api/nodes ─────────────────────────────────────────────
      if (method === "POST" && pathname === "/api/nodes") {
        const body = await readJsonBody(req);
        const doc = loadTreeDoc(treeFilePath);
        const depends_on = parseDepExprInput(body.depends_on, "depends_on");
        const result = addNode(doc, {
          ...(body as unknown as Parameters<typeof addNode>[1]),
          depends_on,
        });
        saveTreeDoc(treeFilePath, result.doc);
        broadcastUpdate("node_added");
        const { evaluated } = loadAndEvaluateTree(treeFilePath, { checkArtifacts: true });
        return sendJson(res, 201, {
          revision: result.revision,
          newlyReadyNodeIds: result.newlyReadyNodeIds,
          evaluated,
        });
      }

      // ── DELETE /api/nodes/:id ───────────────────────────────────────
      if (method === "DELETE" && patchMatch) {
        const nodeId = patchMatch[1]!;
        const strategy =
          url.searchParams.get("strategy") === "delete_downstream"
            ? "delete_downstream"
            : "remove_references";
        const doc = loadTreeDoc(treeFilePath);
        const result = removeNode(doc, nodeId, strategy);
        saveTreeDoc(treeFilePath, result.doc);
        broadcastUpdate("node_deleted");
        const { evaluated } = loadAndEvaluateTree(treeFilePath, { checkArtifacts: true });
        return sendJson(res, 200, { revision: result.revision, evaluated });
      }

      // ── POST /api/tracks ────────────────────────────────────────────
      if (method === "POST" && pathname === "/api/tracks") {
        const body = await readJsonBody(req);
        const doc = loadTreeDoc(treeFilePath);
        const result = addTrack(doc, body as unknown as Parameters<typeof addTrack>[1]);
        saveTreeDoc(treeFilePath, result.doc);
        broadcastUpdate("track_added");
        const { evaluated } = loadAndEvaluateTree(treeFilePath, { checkArtifacts: true });
        return sendJson(res, 201, { revision: result.revision, evaluated });
      }

      // ── GET /api/artifact?path=... (whitelisted artifacts & contents, supports Range video/audio) ─
      if (method === "GET" && pathname === "/api/artifact") {
        if (htmlSource) {
          return sendJson(res, 404, {
            error: "HTML watch mode does not serve arbitrary local files; open the exported HTML directly for embedded media.",
          });
        }
        const requested = url.searchParams.get("path") ?? "";
        const { doc, rootDir } = loadAndEvaluateTree(treeFilePath, { checkArtifacts: false });
        const allowed = new Set(collectDeclaredFilePaths(doc));
        if (!allowed.has(requested)) {
          return sendJson(res, 403, { error: "Artifact path is not declared in this StatusTree" });
        }
        const resolved = path.isAbsolute(requested)
          ? requested
          : path.resolve(rootDir, requested);
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          return sendJson(res, 404, { error: "Artifact file not found on disk", resolved });
        }
        const stat = fs.statSync(resolved);
        const kind = inferContentKind(requested);
        const mimeType = inferMimeType(requested);
        const isBinary = isBinaryMediaKind(kind);

        if (url.searchParams.get("raw") === "1" || isBinary) {
          const rangeHeader = req.headers.range;
          if (rangeHeader && stat.size > 0) {
            const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
            if (match) {
              const start = match[1] ? parseInt(match[1], 10) : 0;
              const end = match[2] ? Math.min(stat.size - 1, parseInt(match[2], 10)) : stat.size - 1;
              if (start <= end && start < stat.size) {
                res.writeHead(206, {
                  "Content-Range": `bytes ${start}-${end}/${stat.size}`,
                  "Accept-Ranges": "bytes",
                  "Content-Length": end - start + 1,
                  "Content-Type": mimeType,
                  "Cache-Control": "no-store",
                });
                fs.createReadStream(resolved, { start, end }).pipe(res);
                return;
              }
            }
          }
          res.writeHead(200, {
            "Content-Type": mimeType,
            "Content-Length": stat.size,
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-store",
          });
          fs.createReadStream(resolved).pipe(res);
          return;
        }

        const maxBytes = 240 * 1024;
        const fd = fs.openSync(resolved, "r");
        const buf = Buffer.alloc(Math.min(stat.size, maxBytes));
        fs.readSync(fd, buf, 0, buf.length, 0);
        fs.closeSync(fd);
        let content = buf.toString("utf8");
        const startLineParam = Number(url.searchParams.get("startLine") || 0);
        const endLineParam = Number(url.searchParams.get("endLine") || 0);
        if (startLineParam > 0 || endLineParam > 0) {
          const lines = content.split(/\r?\n/);
          const sIdx = Math.max(0, (startLineParam || 1) - 1);
          const eIdx = endLineParam > 0 ? Math.min(lines.length, endLineParam) : lines.length;
          content = lines.slice(sIdx, eIdx).join("\n");
        }
        return sendJson(res, 200, {
          path: requested,
          resolvedPath: resolved,
          kind,
          mimeType,
          sizeBytes: stat.size,
          truncated: stat.size > maxBytes,
          content,
        });
      }

      // ── GET /api/export/bundle.zip (HTML + assets/ portable ZIP archive) ─
      if (method === "GET" && pathname === "/api/export/bundle.zip") {
        const { evaluated } = loadAndEvaluateTree(treeFilePath, { checkArtifacts: true });
        const slug = evaluated.doc.project.id || "statustree";
        const zipBuf = buildBundleZipBuffer(treeFilePath, evaluated, webDistDir);
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Length": zipBuf.length,
          "Content-Disposition": `attachment; filename="${slug}-bundle.zip"`,
          "Cache-Control": "no-store",
        });
        res.end(zipBuf);
        return;
      }

      // ── GET /api/export/multi-html.zip (Multi-HTML linked chapters + shared assets/) ─
      if (method === "GET" && pathname === "/api/export/multi-html.zip") {
        const { evaluated } = loadAndEvaluateTree(treeFilePath, { checkArtifacts: true });
        const slug = evaluated.doc.project.id || "statustree";
        const zipBuf = buildMultiHtmlZipBuffer(treeFilePath, evaluated, webDistDir);
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Length": zipBuf.length,
          "Content-Disposition": `attachment; filename="${slug}-spliced-html.zip"`,
          "Cache-Control": "no-store",
        });
        res.end(zipBuf);
        return;
      }

      // ── GET /api/export/:format ─────────────────────────────────────
      const exportMatch = pathname.match(
        /^\/api\/export\/(mermaid|markdown|md|svg|html|json|json-source)$/,
      );
      if (method === "GET" && exportMatch) {
        const fmt = exportMatch[1]!;
        const { evaluated } = loadCurrentEvaluated();
        const slug = evaluated.doc.project.id || "statustree";
        const trackId = url.searchParams.get("trackId") || null;
        const includeSoftEdges = url.searchParams.get("includeSoftEdges") !== "false";
        const dark = url.searchParams.get("dark") !== "false";
        const groupBy =
          url.searchParams.get("groupBy") === "status" ? "status" : "track";
        const calmCrossLane = url.searchParams.get("calmCrossLane") === "true";

        if (fmt === "mermaid") {
          res.writeHead(200, {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Disposition": `attachment; filename="${slug}-topology.mmd"`,
          });
          res.end(exportMermaid(evaluated, { trackId, includeSoftEdges }));
          return;
        }
        if (fmt === "markdown" || fmt === "md") {
          res.writeHead(200, {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": `attachment; filename="${slug}-progress.md"`,
          });
          res.end(exportMarkdownReport(evaluated));
          return;
        }
        if (fmt === "svg") {
          const svg = exportSvg(evaluated, {
            groupBy,
            trackId,
            includeSoftEdges,
            dark,
            calmCrossLane,
          });
          res.writeHead(200, {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Content-Disposition": `attachment; filename="${slug}-progress.svg"`,
          });
          res.end(svg);
          return;
        }
        if (fmt === "html") {
          const embedMedia = url.searchParams.get("embedMedia") !== "0";
          const exportCfg = resolveSettings(evaluated.doc).export;
          const html = buildSingleFileHtmlPackage(treeFilePath, evaluated, webDistDir, {
            embedMedia,
            maxInlineFileBytes: exportCfg.max_inline_file_mb * 1024 * 1024,
          });
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Disposition": `attachment; filename="${slug}-statustree.html"`,
          });
          res.end(html);
          return;
        }
        const jsonText = exportFormattedJson(evaluated, {
          mode: fmt === "json-source" ? "source" : "snapshot",
        });
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${slug}-statustree.json"`,
        });
        res.end(jsonText);
        return;
      }

      // ── Static Web UI serving ───────────────────────────────────────
      if (method === "GET" && !pathname.startsWith("/api/")) {
        const safeRel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
        const target = path.resolve(webDistDir, safeRel);
        if (target.startsWith(webDistDir) && fs.existsSync(target) && fs.statSync(target).isFile()) {
          const ext = path.extname(target).toLowerCase();
          res.writeHead(200, {
            "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
          });
          fs.createReadStream(target).pipe(res);
          return;
        }
        const indexHtml = path.join(webDistDir, "index.html");
        if (fs.existsSync(indexHtml)) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          fs.createReadStream(indexHtml).pipe(res);
          return;
        }
        res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(
          "StatusTree Web UI bundle not found in dist/web. Run `pnpm build:web` or use `pnpm dev`.",
        );
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 400, { error: message });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  const url = `http://${host}:${actualPort}`;

  return {
    url,
    port: actualPort,
    sourceType: htmlSource ? "html" : "yaml",
    close: async () => {
      await watcher.close();
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
