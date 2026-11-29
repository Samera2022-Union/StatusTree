/**
 * Node.js live file monitor for StatusTree exported HTML snapshots & YAML files.
 *
 * Watches a single `.html` (exported by StatusTree) or `statustree.yaml`/`.json`,
 * debounces large file writes (`awaitWriteFinish` + transient parse retry),
 * computes semantic progress diffs (`TreeDiffEvent`), and optionally dispatches
 * native OS desktop notifications (Linux `notify-send`, macOS `osascript`, Windows toast).
 */

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import chokidar from "chokidar";
import {
  diffEvaluatedTrees,
  extractEmbeddedPayloadFromHtml,
  formatDiffNotification,
  type TreeDiffEvent,
} from "./diff.js";
import type { EvaluatedTree } from "./engine.js";
import { loadAndEvaluateTree } from "./io.js";

export interface LoadedTreeSnapshot {
  filePath: string;
  sourceType: "html" | "yaml";
  evaluated: EvaluatedTree;
  exportedAt?: string;
  rootDir?: string;
}

export function isHtmlTreeFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return ext === ".html" || ext === ".htm";
}

/**
 * Load an `EvaluatedTree` snapshot transparently from either:
 * - An exported StatusTree `.html` file (`window.__STATUSTREE_EMBEDDED__`)
 * - A source `statustree.yaml` / `.yml` / `.json` document
 */
export function loadTreeSnapshotFromFile(filePath: string): LoadedTreeSnapshot {
  const abs = path.resolve(filePath);
  if (isHtmlTreeFile(abs)) {
    const html = fs.readFileSync(abs, "utf8");
    const extracted = extractEmbeddedPayloadFromHtml(html);
    if (!extracted) {
      throw new Error(
        `Unable to find valid StatusTree embedded payload (window.__STATUSTREE_EMBEDDED__) in "${abs}"`,
      );
    }
    return {
      filePath: abs,
      sourceType: "html",
      evaluated: extracted.evaluated,
      exportedAt: extracted.exportedAt,
    };
  }

  const { evaluated, rootDir } = loadAndEvaluateTree(abs, { checkArtifacts: true });
  return {
    filePath: abs,
    sourceType: "yaml",
    evaluated,
    rootDir,
  };
}

/**
 * Best-effort native OS desktop notification (zero external npm dependencies).
 * Resolves `true` if the OS notifier command succeeded, `false` otherwise.
 */
export function sendDesktopNotification(
  title: string,
  body: string,
  urgency: "critical" | "normal" | "low" = "normal",
): Promise<boolean> {
  return new Promise((resolve) => {
    const platform = process.platform;
    if (platform === "linux") {
      execFile(
        "notify-send",
        ["-a", "StatusTree", "-u", urgency, "--", title, body],
        { timeout: 3000 },
        (err) => resolve(!err),
      );
      return;
    }

    if (platform === "darwin") {
      const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, " ");
      const script = `display notification "${esc(body)}" with title "${esc(title)}"`;
      execFile("osascript", ["-e", script], { timeout: 3000 }, (err) => resolve(!err));
      return;
    }

    if (platform === "win32") {
      const escPs = (s: string) => s.replace(/'/g, "''");
      const ps = [
        "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null;",
        "$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);",
        `$xml.GetElementsByTagName('text')[0].AppendChild($xml.CreateTextNode('${escPs(title)}')) > $null;`,
        `$xml.GetElementsByTagName('text')[1].AppendChild($xml.CreateTextNode('${escPs(body)}')) > $null;`,
        "$toast = [Windows.UI.Notifications.ToastNotification]::new($xml);",
        "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('StatusTree').Show($toast);",
      ].join(" ");
      execFile(
        "powershell",
        ["-NoProfile", "-NonInteractive", "-Command", ps],
        { timeout: 4000 },
        (err) => resolve(!err),
      );
      return;
    }

    resolve(false);
  });
}

export interface WatchTreeOptions {
  filePath: string;
  /** Send OS desktop notifications when semantic changes occur (default: true) */
  notify?: boolean;
  /** Maximum number of diff events kept in memory (default: 50) */
  maxHistory?: number;
  /** Stability threshold in ms before reading after a file write (default: 220) */
  stabilityThresholdMs?: number;
  onDiff?: (event: TreeDiffEvent, snapshot: LoadedTreeSnapshot) => void;
  onError?: (err: Error) => void;
}

export interface RunningTreeWatcher {
  filePath: string;
  sourceType: "html" | "yaml";
  getCurrentSnapshot: () => LoadedTreeSnapshot;
  getHistory: () => TreeDiffEvent[];
  close: () => Promise<void>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function loadSnapshotWithRetry(
  filePath: string,
  retries = 3,
  delayMs = 150,
): Promise<LoadedTreeSnapshot> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return loadTreeSnapshotFromFile(filePath);
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await sleep(delayMs);
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/**
 * Watch a StatusTree `.html` or `.yaml` file and emit semantic `TreeDiffEvent`s
 * whenever progress actually changes.
 */
export async function startTreeWatcher(
  options: WatchTreeOptions,
): Promise<RunningTreeWatcher> {
  const absPath = path.resolve(options.filePath);
  const maxHistory = options.maxHistory ?? 50;
  const notifyEnabled = options.notify !== false;

  let current = await loadSnapshotWithRetry(absPath, 2, 100);
  const history: TreeDiffEvent[] = [];
  let processing = false;
  let pendingRecheck = false;

  const handleFileEvent = async () => {
    if (processing) {
      pendingRecheck = true;
      return;
    }
    processing = true;
    try {
      const next = await loadSnapshotWithRetry(absPath, 3, 160);
      const diff = diffEvaluatedTrees(current.evaluated, next.evaluated, {
        sourceType: next.sourceType,
        exportedAt: next.exportedAt,
      });
      current = next;
      if (diff.hasChanges) {
        history.unshift(diff);
        if (history.length > maxHistory) history.length = maxHistory;
        options.onDiff?.(diff, next);
        if (notifyEnabled) {
          const n = formatDiffNotification(next.evaluated.doc.project.name, diff);
          void sendDesktopNotification(n.title, n.body, n.urgency);
        }
      }
    } catch (err) {
      options.onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      processing = false;
      if (pendingRecheck) {
        pendingRecheck = false;
        void handleFileEvent();
      }
    }
  };

  const watcher = chokidar.watch(absPath, {
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: options.stabilityThresholdMs ?? 220,
      pollInterval: 60,
    },
  });

  watcher.on("change", () => void handleFileEvent());
  watcher.on("add", () => void handleFileEvent());

  return {
    filePath: absPath,
    sourceType: current.sourceType,
    getCurrentSnapshot: () => current,
    getHistory: () => [...history],
    close: async () => {
      await watcher.close();
    },
  };
}
