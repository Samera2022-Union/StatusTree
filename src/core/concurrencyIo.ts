/**
 * Node.js concurrency primitives, revision history ring buffer, private local
 * secret storage (~/.statustree/secrets.json, 0600), and AI Provider merge client.
 *
 * Keeps project workspaces completely clean (locks, history, and secrets live in
 * ~/.statustree/ or STATUSTREE_HOME — NEVER written into statustree.yaml or Git!).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyConcurrentNodePatch,
  attachAiSuggestionToConflict,
  CONFLICT_FIELD_LABELS,
  formatFieldValueForDisplay,
  resolveConflict,
  resolveSettings,
  type ConcurrentPatchMeta,
  type ConcurrentPatchResult,
  type ResolvedStatusTreeSettings,
} from "./conflicts.js";
import { loadTreeDoc, saveTreeDoc } from "./io.js";
import type { UpdateNodePatch } from "./mutations.js";
import {
  parseStatusTreeDoc,
  serializeStatusTreeDoc,
  type ConflictAiSuggestion,
  type ConflictRecord,
  type StatusTreeDoc,
} from "./schema.js";

function getStatusTreeHomeDir(): string {
  return process.env.STATUSTREE_HOME
    ? path.resolve(process.env.STATUSTREE_HOME)
    : path.join(os.homedir(), ".statustree");
}

function hashFilePath(treeFilePath: string): string {
  return crypto
    .createHash("sha1")
    .update(path.resolve(treeFilePath))
    .digest("hex")
    .slice(0, 16);
}

// ---------------------------------------------------------------------------
// 1. Advisory Cross-Process File Lock
// ---------------------------------------------------------------------------

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withTreeLock<T>(
  treeFilePath: string,
  fn: () => T | Promise<T>,
  options: { timeoutMs?: number; staleMs?: number } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const staleMs = options.staleMs ?? 15000;
  const locksDir = path.join(getStatusTreeHomeDir(), "locks");
  fs.mkdirSync(locksDir, { recursive: true });
  const lockPath = path.join(locksDir, `${hashFilePath(treeFilePath)}.lock`);

  const deadline = Date.now() + timeoutMs;
  let fd: number | null = null;

  while (fd === null) {
    try {
      fd = fs.openSync(lockPath, "wx", 0o600);
      fs.writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, ts: Date.now(), file: path.resolve(treeFilePath) }),
        "utf8",
      );
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw err;

      // Evict stale lock left by a crashed process
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        // Lock disappeared concurrently; retry immediately
        continue;
      }

      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting for StatusTree write lock on ${path.basename(treeFilePath)}. Another harness may be writing.`,
        );
      }
      await sleepMs(25 + Math.floor(Math.random() * 35));
    }
  }

  try {
    return await fn();
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore
    }
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Revision History Ring Buffer (enables accurate 3-way field merges!)
// ---------------------------------------------------------------------------

interface HistoryFileData {
  treeFile: string;
  snapshots: Record<string, Record<string, unknown>>;
  order: number[];
}

const MAX_HISTORY_SNAPSHOTS = 30;

function getHistoryPath(treeFilePath: string): string {
  const dir = path.join(getStatusTreeHomeDir(), "history");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${hashFilePath(treeFilePath)}.json`);
}

function readHistoryFile(treeFilePath: string): HistoryFileData {
  const p = getHistoryPath(treeFilePath);
  if (!fs.existsSync(p)) {
    return { treeFile: path.resolve(treeFilePath), snapshots: {}, order: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(p, "utf8")) as HistoryFileData;
    return {
      treeFile: parsed.treeFile ?? path.resolve(treeFilePath),
      snapshots: parsed.snapshots ?? {},
      order: Array.isArray(parsed.order) ? parsed.order : [],
    };
  } catch {
    return { treeFile: path.resolve(treeFilePath), snapshots: {}, order: [] };
  }
}

export function recordRevisionSnapshot(treeFilePath: string, doc: StatusTreeDoc): void {
  try {
    const p = getHistoryPath(treeFilePath);
    const data = readHistoryFile(treeFilePath);
    const revKey = String(doc.revision);
    data.snapshots[revKey] = serializeStatusTreeDoc(doc);
    data.order = [...data.order.filter((r) => r !== doc.revision), doc.revision];
    while (data.order.length > MAX_HISTORY_SNAPSHOTS) {
      const oldest = data.order.shift();
      if (oldest !== undefined) delete data.snapshots[String(oldest)];
    }
    const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), "utf8");
    fs.renameSync(tmp, p);
  } catch {
    // Non-fatal: history cache accelerates 3-way merge but never blocks writes
  }
}

export function loadRevisionSnapshot(
  treeFilePath: string,
  revision: number,
): StatusTreeDoc | null {
  try {
    const data = readHistoryFile(treeFilePath);
    const raw = data.snapshots[String(revision)];
    if (!raw) return null;
    return parseStatusTreeDoc(raw);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 3. Private Local API Key Storage (~/.statustree/secrets.json, mode 0600)
// ---------------------------------------------------------------------------

interface SecretsStore {
  byProject: Record<string, string>;
  global?: string;
}

function getSecretsPath(): string {
  const dir = getStatusTreeHomeDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return path.join(dir, "secrets.json");
}

function readSecretsStore(): SecretsStore {
  const p = getSecretsPath();
  if (!fs.existsSync(p)) return { byProject: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(p, "utf8")) as Partial<SecretsStore>;
    return {
      byProject: parsed.byProject && typeof parsed.byProject === "object" ? parsed.byProject : {},
      global: typeof parsed.global === "string" ? parsed.global : undefined,
    };
  } catch {
    return { byProject: {} };
  }
}

function writeSecretsStore(store: SecretsStore): void {
  const p = getSecretsPath();
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, p);
  try {
    fs.chmodSync(p, 0o600);
  } catch {
    // ignore on platforms without POSIX chmod
  }
}

function maskKey(key: string): string {
  const k = key.trim();
  if (k.length <= 8) return "****";
  return `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

export function setLocalProviderApiKey(projectId: string, apiKey: string): void {
  const store = readSecretsStore();
  const trimmed = apiKey.trim();
  if (!trimmed) {
    delete store.byProject[projectId];
  } else {
    store.byProject[projectId] = trimmed;
  }
  writeSecretsStore(store);
}

export function clearLocalProviderApiKey(projectId: string): void {
  const store = readSecretsStore();
  delete store.byProject[projectId];
  writeSecretsStore(store);
}

export interface ProviderSecretStatus {
  hasSecret: boolean;
  source: "env" | "local_file" | "none";
  masked?: string;
  envName?: string;
  secretsFilePath: string;
}

export function resolveProviderApiKey(
  projectId: string,
  aiProvider: ResolvedStatusTreeSettings["ai_provider"],
): { apiKey: string | null; status: ProviderSecretStatus } {
  const secretsFilePath = getSecretsPath();
  const envName = aiProvider.api_key_env?.trim();
  if (envName && process.env[envName]?.trim()) {
    const val = process.env[envName]!.trim();
    return {
      apiKey: val,
      status: {
        hasSecret: true,
        source: "env",
        masked: maskKey(val),
        envName,
        secretsFilePath,
      },
    };
  }

  const store = readSecretsStore();
  const localVal = store.byProject[projectId] || store.global;
  if (localVal?.trim()) {
    return {
      apiKey: localVal.trim(),
      status: {
        hasSecret: true,
        source: "local_file",
        masked: maskKey(localVal),
        envName: envName || undefined,
        secretsFilePath,
      },
    };
  }

  return {
    apiKey: null,
    status: {
      hasSecret: false,
      source: "none",
      envName: envName || undefined,
      secretsFilePath,
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Direct AI Model Conflict Merge & Connectivity Test
// ---------------------------------------------------------------------------

async function callLlmChat(
  aiProvider: ResolvedStatusTreeSettings["ai_provider"],
  apiKey: string | null,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs = 30000,
): Promise<string> {
  const baseUrl = aiProvider.base_url.replace(/\/+$/, "");
  const model = aiProvider.model.trim();
  if (!baseUrl || !model) {
    throw new Error("请先在设置中填写有效的 Base URL 与 Model 名称");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (aiProvider.protocol === "anthropic") {
      if (!apiKey) {
        throw new Error("Anthropic 接口需要配置 API Key（可通过环境变量或本地安全密钥填写）");
      }
      const endpoint = baseUrl.endsWith("/v1/messages")
        ? baseUrl
        : baseUrl.endsWith("/v1")
          ? `${baseUrl}/messages`
          : `${baseUrl}/v1/messages`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 1600,
          temperature: aiProvider.temperature ?? 0.1,
          system: systemPrompt,
          messages: [{ role: "user", content: userPrompt }],
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Anthropic API HTTP ${res.status}: ${body.slice(0, 300)}`);
      }
      const data = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = data.content?.find((c) => c.type === "text")?.text ?? "";
      if (!text) throw new Error("Anthropic API 返回内容为空");
      return text;
    }

    // OpenAI-compatible protocol (DeepSeek, OpenAI, Gemini OpenAI-compat, Ollama, OpenRouter, etc.)
    const endpoint = baseUrl.endsWith("/chat/completions")
      ? baseUrl
      : `${baseUrl}/chat/completions`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    } else if (aiProvider.preset !== "ollama") {
      throw new Error(
        `未检测到 API Key：请在「设置 → AI 模型供应商」填写本机密钥，或配置环境变量 ${aiProvider.api_key_env || "API_KEY"}`,
      );
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        temperature: aiProvider.temperature ?? 0.1,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`LLM API HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content ?? "";
    if (!text) throw new Error("AI 接口返回内容为空");
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export async function testAiProviderConnection(
  projectId: string,
  aiProvider: ResolvedStatusTreeSettings["ai_provider"],
  overrideApiKey?: string,
): Promise<{ ok: boolean; model: string; reply: string; latencyMs: number }> {
  const t0 = Date.now();
  const resolved = resolveProviderApiKey(projectId, aiProvider);
  const apiKey = overrideApiKey?.trim() || resolved.apiKey;
  const reply = await callLlmChat(
    aiProvider,
    apiKey,
    "Reply with exactly: OK",
    "Connectivity test. Reply with OK.",
    15000,
  );
  return {
    ok: true,
    model: aiProvider.model,
    reply: reply.trim().slice(0, 120),
    latencyMs: Date.now() - t0,
  };
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1]! : raw).trim();
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error(`AI 返回中未找到有效 JSON 对象：${raw.slice(0, 200)}`);
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
}

export async function generateAiConflictMerge(
  doc: StatusTreeDoc,
  conflict: ConflictRecord,
): Promise<ConflictAiSuggestion> {
  const settings = resolveSettings(doc);
  const { apiKey } = resolveProviderApiKey(doc.project.id, settings.ai_provider);

  const systemPrompt = [
    "You are StatusTree's conflict resolution coordinator for parallel multi-agent research/engineering progress graphs.",
    "Given a 3-way conflict (Base vs Current vs Incoming) on one progress node, merge the conflicting fields semantically without losing quantitative metrics, stop-point warnings, or human decisions.",
    "Return ONLY valid JSON matching this exact schema:",
    '{ "merged_values": { "<field>": <merged value> }, "rationale": "<concise explanation in Chinese>" }',
    "For `status`, valid values are strictly: planned, in_progress, baseline, suspended, waiting_review, completed, ended, stopped, deferred.",
    "If one branch discovered a stop-point/failure (`stopped` + `stop_reason`), preserve that safety signal unless the other branch explicitly resolved it.",
    "For `metrics`, return a JSON object merging all valid keys; for `artifacts`, return a deduplicated string array.",
  ].join("\n");

  const diffDescription = conflict.fields.map((f) => ({
    field: f.field,
    label: CONFLICT_FIELD_LABELS[f.field] ?? f.field,
    base: f.base ?? null,
    current_value: f.current ?? null,
    incoming_value: f.incoming ?? null,
    current_readable: formatFieldValueForDisplay(f.field, f.current),
    incoming_readable: formatFieldValueForDisplay(f.field, f.incoming),
  }));

  const userPrompt = JSON.stringify(
    {
      project: { id: doc.project.id, name: doc.project.name },
      node_id: conflict.node_id,
      node_title: conflict.node_title,
      current_actor: conflict.current_actor,
      incoming_actor: conflict.incoming_actor,
      conflicting_fields: diffDescription,
    },
    null,
    2,
  );

  const rawText = await callLlmChat(settings.ai_provider, apiKey, systemPrompt, userPrompt);
  const parsed = extractJsonObject(rawText);
  const mergedValues =
    parsed.merged_values && typeof parsed.merged_values === "object"
      ? (parsed.merged_values as Record<string, unknown>)
      : {};

  // Ensure only conflicting field keys are returned (and fallback to current if AI omitted one)
  const sanitizedMerged: Record<string, unknown> = {};
  for (const f of conflict.fields) {
    if (f.field in mergedValues) {
      sanitizedMerged[f.field] = mergedValues[f.field];
    } else {
      sanitizedMerged[f.field] = f.current;
    }
  }

  return {
    merged_values: sanitizedMerged,
    rationale:
      typeof parsed.rationale === "string" && parsed.rationale.trim()
        ? parsed.rationale.trim()
        : "已综合双分支最新信息完成语义合并。",
    model: settings.ai_provider.model,
    generated_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 5. High-Level Locked Concurrent Mutation Workflow
// ---------------------------------------------------------------------------

export async function mutateTreeConcurrently(
  treeFilePath: string,
  nodeId: string,
  patch: UpdateNodePatch,
  meta: ConcurrentPatchMeta = {},
): Promise<ConcurrentPatchResult & { aiAutoResolved?: boolean }> {
  return withTreeLock(treeFilePath, async () => {
    const currentDoc = loadTreeDoc(treeFilePath);
    // Ensure current revision is snapshotted before mutating so future concurrent writers have a Base!
    recordRevisionSnapshot(treeFilePath, currentDoc);

    const baseDoc =
      meta.baseRevision !== undefined && meta.baseRevision < currentDoc.revision
        ? loadRevisionSnapshot(treeFilePath, meta.baseRevision)
        : null;

    const result = applyConcurrentNodePatch(currentDoc, baseDoc, nodeId, patch, meta);
    saveTreeDoc(treeFilePath, result.doc);
    recordRevisionSnapshot(treeFilePath, result.doc);

    // If a true conflict occurred AND settings specify `ai_provider`, try generating an AI merge draft
    if (result.outcome === "conflict" && result.conflict) {
      const settings = resolveSettings(result.doc);
      if (settings.concurrency.conflict_resolution_mode === "ai_provider") {
        const { apiKey } = resolveProviderApiKey(result.doc.project.id, settings.ai_provider);
        if (apiKey || settings.ai_provider.preset === "ollama") {
          try {
            const suggestion = await generateAiConflictMerge(result.doc, result.conflict);
            const withDraft = attachAiSuggestionToConflict(
              result.doc,
              result.conflict.id,
              suggestion,
            );
            if (settings.concurrency.ai_auto_apply) {
              const resolved = resolveConflict(
                withDraft,
                result.conflict.id,
                suggestion.merged_values,
                {
                  resolvedBy: `ai-provider:${suggestion.model}`,
                  resolutionNote: suggestion.rationale,
                },
              );
              saveTreeDoc(treeFilePath, resolved.doc);
              recordRevisionSnapshot(treeFilePath, resolved.doc);
              return {
                outcome: "auto_merged",
                doc: resolved.doc,
                revision: resolved.revision,
                changedNodeIds: resolved.changedNodeIds,
                newlyReadyNodeIds: resolved.newlyReadyNodeIds,
                autoMergedFields: [
                  ...result.autoMergedFields,
                  ...Object.keys(suggestion.merged_values),
                ],
                aiAutoResolved: true,
              };
            }
            saveTreeDoc(treeFilePath, withDraft);
            recordRevisionSnapshot(treeFilePath, withDraft);
            return {
              ...result,
              doc: withDraft,
              revision: withDraft.revision,
              conflict: withDraft.conflicts?.find((c) => c.id === result.conflict!.id),
            };
          } catch {
            // If AI provider call fails/times out, gracefully keep the conflict queued for manual resolution!
          }
        }
      }
    }

    return result;
  });
}
