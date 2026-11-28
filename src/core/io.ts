/**
 * Node.js file I/O for StatusTree YAML/JSON documents, artifact/content disk
 * inspection, self-contained single-HTML media embedding, and portable HTML+assets
 * folder/ZIP packaging.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { computeChapterPartition } from "./chapters.js";
import { evaluateTree, type ArtifactCheck, type EvaluatedTree } from "./engine.js";
import {
  buildStandaloneHtml,
  type ExportedAssetEntry,
  type HtmlPackageMode,
  type MultiHtmlPageEntry,
} from "./exporters.js";
import {
  inferContentKind,
  inferMimeType,
  isBinaryMediaKind,
  parseStatusTreeDoc,
  serializeStatusTreeDoc,
  type StatusTreeDoc,
} from "./schema.js";
import { createZipBuffer, type ZipEntryInput } from "./zip.js";

export const DEFAULT_FILENAMES = [
  "statustree.yaml",
  "statustree.yml",
  ".statustree.yaml",
  ".statustree.yml",
  "statustree.json",
] as const;

export function discoverTreeFile(startDir: string = process.cwd()): string | null {
  let cur = path.resolve(startDir);
  while (true) {
    for (const name of DEFAULT_FILENAMES) {
      const candidate = path.join(cur, name);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

export function resolveTreeFilePath(explicitPath?: string): string {
  if (explicitPath) {
    const abs = path.resolve(explicitPath);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      for (const name of DEFAULT_FILENAMES) {
        const candidate = path.join(abs, name);
        if (fs.existsSync(candidate)) return candidate;
      }
      return path.join(abs, "statustree.yaml");
    }
    return abs;
  }
  const found = discoverTreeFile();
  if (found) return found;
  throw new Error(
    `No statustree.yaml found in current or parent directories. Run "st init" or pass a file path explicitly.`,
  );
}

export function loadTreeDoc(filePath: string): StatusTreeDoc {
  const abs = path.resolve(filePath);
  const content = fs.readFileSync(abs, "utf8");
  const ext = path.extname(abs).toLowerCase();
  const raw = ext === ".json" ? JSON.parse(content) : YAML.parse(content);
  return parseStatusTreeDoc(raw);
}

export function saveTreeDoc(filePath: string, doc: StatusTreeDoc): void {
  const abs = path.resolve(filePath);
  const dir = path.dirname(abs);
  fs.mkdirSync(dir, { recursive: true });

  const ext = path.extname(abs).toLowerCase();
  const serialized = serializeStatusTreeDoc(doc);
  const text =
    ext === ".json"
      ? JSON.stringify(serialized, null, 2) + "\n"
      : YAML.stringify(serialized, {
          indent: 2,
          lineWidth: 110,
        });

  const tmpPath = `${abs}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, text, "utf8");
  fs.renameSync(tmpPath, abs);
}

export function resolveProjectRoot(treeFilePath: string, doc: StatusTreeDoc): string {
  const treeDir = path.dirname(path.resolve(treeFilePath));
  if (!doc.project.root_dir) return treeDir;
  if (path.isAbsolute(doc.project.root_dir)) return doc.project.root_dir;
  return path.resolve(treeDir, doc.project.root_dir);
}

/**
 * Collect every unique file path declared across `artifacts` and `contents[].path`.
 */
export function collectDeclaredFilePaths(doc: StatusTreeDoc): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const node of doc.nodes) {
    if (node.markdown_file && !seen.has(node.markdown_file)) {
      seen.add(node.markdown_file);
      out.push(node.markdown_file);
    }
    for (const a of node.artifacts ?? []) {
      if (a && !seen.has(a)) {
        seen.add(a);
        out.push(a);
      }
    }
    for (const c of node.contents ?? []) {
      if (c.path && !seen.has(c.path)) {
        seen.add(c.path);
        out.push(c.path);
      }
    }
  }
  return out;
}

export function inspectTreeArtifacts(
  treeFilePath: string,
  doc: StatusTreeDoc,
): Record<string, ArtifactCheck[]> {
  const rootDir = resolveProjectRoot(treeFilePath, doc);
  const result: Record<string, ArtifactCheck[]> = {};

  for (const node of doc.nodes) {
    const filePaths = new Set<string>();
    if (node.markdown_file) filePaths.add(node.markdown_file);
    for (const a of node.artifacts ?? []) filePaths.add(a);
    for (const c of node.contents ?? []) {
      if (c.path) filePaths.add(c.path);
    }
    if (filePaths.size === 0) continue;

    const nodeUpdatedMs = node.updated_at ? Date.parse(node.updated_at) : NaN;
    const checks: ArtifactCheck[] = [];

    for (const rel of filePaths) {
      const resolved = path.isAbsolute(rel) ? rel : path.resolve(rootDir, rel);
      try {
        const st = fs.statSync(resolved);
        const mtimeIso = st.mtime.toISOString();
        const isNewerThanNode =
          !Number.isNaN(nodeUpdatedMs) && st.mtimeMs - nodeUpdatedMs > 5000;
        checks.push({
          path: rel,
          resolvedPath: resolved,
          exists: true,
          mtime: mtimeIso,
          sizeBytes: st.size,
          isNewerThanNode,
        });
      } catch {
        checks.push({
          path: rel,
          resolvedPath: resolved,
          exists: false,
        });
      }
    }
    result[node.id] = checks;
  }

  return result;
}

export function loadAndEvaluateTree(
  filePath: string,
  options: { checkArtifacts?: boolean } = { checkArtifacts: true },
): { doc: StatusTreeDoc; evaluated: EvaluatedTree; filePath: string; rootDir: string } {
  const abs = path.resolve(filePath);
  const doc = loadTreeDoc(abs);
  const rootDir = resolveProjectRoot(abs, doc);
  const artifactChecksByNode = options.checkArtifacts
    ? inspectTreeArtifacts(abs, doc)
    : undefined;
  const evaluated = evaluateTree(doc, { artifactChecksByNode });
  return { doc, evaluated, filePath: abs, rootDir };
}

function isBuiltWebDistDir(dir: string): boolean {
  try {
    return (
      fs.existsSync(path.join(dir, "index.html")) &&
      fs.existsSync(path.join(dir, "assets")) &&
      fs.statSync(path.join(dir, "assets")).isDirectory()
    );
  } catch {
    return false;
  }
}

/**
 * Locate the built `dist/web` directory containing the Vite interactive viewer bundle.
 * Works regardless of `process.cwd()`, global npm symlinks, or nested tsup output
 * paths (e.g. `dist/cli/cli/index.js`, `dist/cli/chunk-*.js`, `src/cli/index.ts`).
 */
export function findWebDistDir(callerModuleUrl: string = import.meta.url): string {
  let startFile: string;
  try {
    const rawPath = fileURLToPath(callerModuleUrl);
    startFile = fs.existsSync(rawPath) ? fs.realpathSync(rawPath) : path.resolve(rawPath);
  } catch {
    startFile = path.resolve(process.cwd());
  }

  let dir = path.dirname(startFile);
  for (let depth = 0; depth <= 6; depth++) {
    const distWeb = path.join(dir, "dist", "web");
    if (isBuiltWebDistDir(distWeb)) {
      return distWeb;
    }
    if (path.basename(dir) === "dist") {
      const siblingWeb = path.join(dir, "web");
      if (isBuiltWebDistDir(siblingWeb)) {
        return siblingWeb;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  const cwdDistWeb = path.resolve(process.cwd(), "dist", "web");
  if (isBuiltWebDistDir(cwdDistWeb)) {
    return cwdDistWeb;
  }

  return cwdDistWeb;
}

export function loadInlinedWebBundle(webDistDir: string): { html: string } | undefined {
  const indexPath = path.join(webDistDir, "index.html");
  if (!fs.existsSync(indexPath)) return undefined;

  let html = fs.readFileSync(indexPath, "utf8");

  html = html.replace(
    /<link\s+[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*\/?>/gi,
    (_match, href: string) => {
      const cleanRel = href.replace(/^\//, "");
      const cssPath = path.join(webDistDir, cleanRel);
      if (!fs.existsSync(cssPath)) return _match;
      const css = fs.readFileSync(cssPath, "utf8");
      return `<style>\n${css}\n</style>`;
    },
  );

  html = html.replace(
    /<script\s+[^>]*src="([^"]+)"[^>]*><\/script>/gi,
    (_match, src: string) => {
      const cleanRel = src.replace(/^\//, "");
      const jsPath = path.join(webDistDir, cleanRel);
      if (!fs.existsSync(jsPath)) return _match;
      const js = fs.readFileSync(jsPath, "utf8").replace(/<\/script/gi, "<\\/script");
      return `<script type="module">\n${js}\n</script>`;
    },
  );

  return { html };
}

// ---------------------------------------------------------------------------
// Dual-Mode Content & Multimedia Packaging (Inline HTML vs Portable Bundle)
// ---------------------------------------------------------------------------

export interface AssetPackageOptions {
  mode: HtmlPackageMode;
  /** Max bytes per individual file embedded in inline HTML (default: 15 MB) */
  maxInlineFileBytes?: number;
  /** Max cumulative bytes embedded in inline HTML (default: 80 MB) */
  maxInlineTotalBytes?: number;
  /** Max bytes per text preview snippet (default: 240 KB) */
  maxTextPreviewBytes?: number;
  /** Whether to embed media at all in inline mode (default: true) */
  embedMedia?: boolean;
}

export interface PackagedAssetsResult {
  manifest: Record<string, ExportedAssetEntry>;
  /** Files to copy into `assets/` in bundle mode */
  bundleFiles: Array<{
    declaredPath: string;
    sourcePath: string;
    bundleRelPath: string; // e.g. "assets/a1b2c3_clip.mp4"
    alreadyCompressed: boolean;
  }>;
  /** Text cache JS script content (`window.__STATUSTREE_TEXT_CACHE__ = ...`) for file:// bundle preview */
  textCacheJs?: string;
}

function makeSafeAssetFilename(declaredPath: string): string {
  const hash = crypto
    .createHash("sha1")
    .update(declaredPath)
    .digest("hex")
    .slice(0, 8);
  const base = path.basename(declaredPath);
  const ext = path.extname(base);
  const stem = path
    .basename(base, ext)
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]+/g, "_")
    .slice(0, 48);
  return `${hash}_${stem || "file"}${ext}`;
}

function readTextCapped(
  filePath: string,
  sizeBytes: number,
  maxBytes: number,
): { text: string; truncated: boolean } {
  const toRead = Math.min(sizeBytes, maxBytes);
  const fd = fs.openSync(filePath, "r");
  const buf = Buffer.alloc(toRead);
  fs.readSync(fd, buf, 0, toRead, 0);
  fs.closeSync(fd);
  return {
    text: buf.toString("utf8"),
    truncated: sizeBytes > maxBytes,
  };
}

export function packageTreeAssets(
  treeFilePath: string,
  doc: StatusTreeDoc,
  options: AssetPackageOptions,
): PackagedAssetsResult {
  const rootDir = resolveProjectRoot(treeFilePath, doc);
  const maxInlineFileBytes = options.maxInlineFileBytes ?? 15 * 1024 * 1024;
  const maxInlineTotalBytes = options.maxInlineTotalBytes ?? 80 * 1024 * 1024;
  const maxTextPreviewBytes = options.maxTextPreviewBytes ?? 240 * 1024;
  const embedMedia = options.embedMedia !== false;

  const declaredPaths = collectDeclaredFilePaths(doc);
  const manifest: Record<string, ExportedAssetEntry> = {};
  const bundleFiles: PackagedAssetsResult["bundleFiles"] = [];
  const textCache: Record<string, { text: string; truncated: boolean }> = {};
  let totalEmbeddedBytes = 0;

  for (const rel of declaredPaths) {
    const resolved = path.isAbsolute(rel) ? rel : path.resolve(rootDir, rel);
    const kind = inferContentKind(rel);
    const mimeType = inferMimeType(rel);

    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      manifest[rel] = {
        path: rel,
        kind,
        mimeType,
        sizeBytes: 0,
        mode: "omitted",
        omittedReason: "file_not_found",
      };
      continue;
    }

    const stat = fs.statSync(resolved);
    const sizeBytes = stat.size;
    const binary = isBinaryMediaKind(kind);

    if (options.mode === "bundle") {
      const safeName = makeSafeAssetFilename(rel);
      const bundleRelPath = `assets/${safeName}`;
      const ext = path.extname(rel).toLowerCase();
      const alreadyCompressed = [
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".gif",
        ".mp4",
        ".webm",
        ".mov",
        ".mp3",
        ".m4a",
        ".ogg",
        ".pdf",
        ".zip",
      ].includes(ext);

      bundleFiles.push({
        declaredPath: rel,
        sourcePath: resolved,
        bundleRelPath,
        alreadyCompressed,
      });

      if (!binary) {
        const { text, truncated } = readTextCapped(resolved, sizeBytes, maxTextPreviewBytes);
        textCache[rel] = { text, truncated };
        manifest[rel] = {
          path: rel,
          kind,
          mimeType,
          sizeBytes,
          mode: "external",
          url: `./${bundleRelPath}`,
          bundlePath: bundleRelPath,
          truncated,
        };
      } else {
        manifest[rel] = {
          path: rel,
          kind,
          mimeType,
          sizeBytes,
          mode: "external",
          url: `./${bundleRelPath}`,
          bundlePath: bundleRelPath,
        };
      }
      continue;
    }

    // Mode === "inline" (self-contained single HTML file!)
    if (!embedMedia) {
      manifest[rel] = {
        path: rel,
        kind,
        mimeType,
        sizeBytes,
        mode: "omitted",
        omittedReason: "media_embedding_disabled",
      };
      continue;
    }

    if (!binary) {
      const { text, truncated } = readTextCapped(resolved, sizeBytes, maxTextPreviewBytes);
      const added = Buffer.byteLength(text, "utf8");
      if (totalEmbeddedBytes + added > maxInlineTotalBytes) {
        manifest[rel] = {
          path: rel,
          kind,
          mimeType,
          sizeBytes,
          mode: "omitted",
          omittedReason: "total_inline_budget_exceeded",
        };
        continue;
      }
      totalEmbeddedBytes += added;
      manifest[rel] = {
        path: rel,
        kind,
        mimeType,
        sizeBytes,
        mode: "inline",
        text,
        truncated,
      };
    } else {
      if (sizeBytes > maxInlineFileBytes) {
        manifest[rel] = {
          path: rel,
          kind,
          mimeType,
          sizeBytes,
          mode: "omitted",
          omittedReason: `file_exceeds_${Math.round(maxInlineFileBytes / (1024 * 1024))}MB_limit`,
        };
        continue;
      }
      if (totalEmbeddedBytes + sizeBytes > maxInlineTotalBytes) {
        manifest[rel] = {
          path: rel,
          kind,
          mimeType,
          sizeBytes,
          mode: "omitted",
          omittedReason: "total_inline_budget_exceeded",
        };
        continue;
      }
      const rawBuf = fs.readFileSync(resolved);
      totalEmbeddedBytes += rawBuf.length;
      manifest[rel] = {
        path: rel,
        kind,
        mimeType,
        sizeBytes,
        mode: "inline",
        url: `data:${mimeType};base64,${rawBuf.toString("base64")}`,
      };
    }
  }

  let textCacheJs: string | undefined;
  if (options.mode === "bundle") {
    const safeCache = JSON.stringify(textCache).replace(/<\/script/gi, "<\\/script");
    textCacheJs = `window.__STATUSTREE_TEXT_CACHE__ = ${safeCache};\n`;
  }

  return { manifest, bundleFiles, textCacheJs };
}

/**
 * Mode 2: Build a single self-contained HTML file with text + multimedia embedded inline.
 */
export function buildSingleFileHtmlPackage(
  treeFilePath: string,
  evaluated: EvaluatedTree,
  webDistDir: string,
  options: Omit<AssetPackageOptions, "mode"> = {},
): string {
  const bundle = loadInlinedWebBundle(webDistDir);
  const packaged = packageTreeAssets(treeFilePath, evaluated.doc, {
    ...options,
    mode: "inline",
  });
  return buildStandaloneHtml(evaluated, bundle, {
    packageMode: "inline",
    assets: packaged.manifest,
  });
}

/**
 * Mode 1A: Write a portable directory (`index.html` + `assets/*` + `assets/text-cache.js`).
 */
export function writeBundleDirectory(
  treeFilePath: string,
  evaluated: EvaluatedTree,
  webDistDir: string,
  outDir: string,
): { outDir: string; fileCount: number } {
  const absOut = path.resolve(outDir);
  const assetsDir = path.join(absOut, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });

  const bundle = loadInlinedWebBundle(webDistDir);
  const packaged = packageTreeAssets(treeFilePath, evaluated.doc, { mode: "bundle" });

  for (const f of packaged.bundleFiles) {
    fs.copyFileSync(f.sourcePath, path.join(absOut, f.bundleRelPath));
  }
  if (packaged.textCacheJs) {
    fs.writeFileSync(path.join(assetsDir, "text-cache.js"), packaged.textCacheJs, "utf8");
  }

  const html = buildStandaloneHtml(evaluated, bundle, {
    packageMode: "bundle",
    assets: packaged.manifest,
    textCacheScriptSrc: "./assets/text-cache.js",
  });
  fs.writeFileSync(path.join(absOut, "index.html"), html, "utf8");

  return { outDir: absOut, fileCount: packaged.bundleFiles.length + 2 };
}

/**
 * Mode 1B: Build an in-memory standard ZIP archive (`<slug>/index.html` + `<slug>/assets/*`).
 */
export function buildBundleZipBuffer(
  treeFilePath: string,
  evaluated: EvaluatedTree,
  webDistDir: string,
): Buffer {
  const slug = (evaluated.doc.project.id || "statustree").replace(/[^a-zA-Z0-9._-]+/g, "-");
  const bundle = loadInlinedWebBundle(webDistDir);
  const packaged = packageTreeAssets(treeFilePath, evaluated.doc, { mode: "bundle" });

  const html = buildStandaloneHtml(evaluated, bundle, {
    packageMode: "bundle",
    assets: packaged.manifest,
    textCacheScriptSrc: "./assets/text-cache.js",
  });

  const zipEntries: ZipEntryInput[] = [
    {
      name: `${slug}/index.html`,
      data: Buffer.from(html, "utf8"),
      storeOnly: false,
    },
  ];

  if (packaged.textCacheJs) {
    zipEntries.push({
      name: `${slug}/assets/text-cache.js`,
      data: Buffer.from(packaged.textCacheJs, "utf8"),
      storeOnly: false,
    });
  }

  for (const f of packaged.bundleFiles) {
    zipEntries.push({
      name: `${slug}/${f.bundleRelPath}`,
      data: fs.readFileSync(f.sourcePath),
      storeOnly: f.alreadyCompressed,
    });
  }

  return createZipBuffer(zipEntries);
}

/**
 * Helper: build the list of Multi-HTML spliced chapter pages (index.html, <slug>.html, all.html).
 */
function buildMultiHtmlPages(
  treeFilePath: string,
  evaluated: EvaluatedTree,
  webDistDir: string,
): {
  pages: Array<{ filename: string; html: string }>;
  packaged: PackagedAssetsResult;
} {
  const partition = computeChapterPartition(evaluated);
  const bundle = loadInlinedWebBundle(webDistDir);
  const packaged = packageTreeAssets(treeFilePath, evaluated.doc, { mode: "bundle" });

  const pageEntries: MultiHtmlPageEntry[] = partition.chapters.map((ch) => ({
    index: ch.index,
    title: ch.title,
    filename: ch.filename,
    anchorNodeId: ch.anchorNodeId,
    parentChapterIndex: ch.parentChapterIndex,
    nodeCount: ch.visibleNodeIds.length,
  }));

  if (partition.hasSplicePoints) {
    pageEntries.push({
      index: "all",
      title: "完整拼接总图",
      filename: "all.html",
      anchorNodeId: null,
      parentChapterIndex: null,
      nodeCount: evaluated.orderedNodeIds.length,
    });
  }

  const pages: Array<{ filename: string; html: string }> = pageEntries.map((entry) => ({
    filename: entry.filename,
    html: buildStandaloneHtml(evaluated, bundle, {
      packageMode: "bundle",
      assets: packaged.manifest,
      textCacheScriptSrc: "./assets/text-cache.js",
      multiHtmlContext: {
        currentChapterIndex: entry.index,
        pages: pageEntries,
      },
    }),
  }));

  return { pages, packaged };
}

/**
 * Multi-HTML Spliced Directory Export:
 * Writes `index.html`, `<chapter-slug>.html`, `all.html`, and shared `./assets/*` + `assets/text-cache.js`.
 * Clicking any splice-point node jumps seamlessly from one HTML page to the next!
 */
export function writeMultiHtmlDirectory(
  treeFilePath: string,
  evaluated: EvaluatedTree,
  webDistDir: string,
  outDir: string,
): { outDir: string; htmlFiles: string[]; assetCount: number } {
  const absOut = path.resolve(outDir);
  const assetsDir = path.join(absOut, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });

  const { pages, packaged } = buildMultiHtmlPages(treeFilePath, evaluated, webDistDir);

  for (const f of packaged.bundleFiles) {
    fs.copyFileSync(f.sourcePath, path.join(absOut, f.bundleRelPath));
  }
  if (packaged.textCacheJs) {
    fs.writeFileSync(path.join(assetsDir, "text-cache.js"), packaged.textCacheJs, "utf8");
  }
  for (const p of pages) {
    fs.writeFileSync(path.join(absOut, p.filename), p.html, "utf8");
  }

  return {
    outDir: absOut,
    htmlFiles: pages.map((p) => p.filename),
    assetCount: packaged.bundleFiles.length,
  };
}

/**
 * Multi-HTML Spliced ZIP Archive Export:
 * `<slug>/index.html`, `<slug>/<chapter>.html`, `<slug>/all.html`, and shared `<slug>/assets/*`.
 */
export function buildMultiHtmlZipBuffer(
  treeFilePath: string,
  evaluated: EvaluatedTree,
  webDistDir: string,
): Buffer {
  const slug = (evaluated.doc.project.id || "statustree").replace(/[^a-zA-Z0-9._-]+/g, "-");
  const { pages, packaged } = buildMultiHtmlPages(treeFilePath, evaluated, webDistDir);

  const zipEntries: ZipEntryInput[] = pages.map((p) => ({
    name: `${slug}/${p.filename}`,
    data: Buffer.from(p.html, "utf8"),
    storeOnly: false,
  }));

  if (packaged.textCacheJs) {
    zipEntries.push({
      name: `${slug}/assets/text-cache.js`,
      data: Buffer.from(packaged.textCacheJs, "utf8"),
      storeOnly: false,
    });
  }

  for (const f of packaged.bundleFiles) {
    zipEntries.push({
      name: `${slug}/${f.bundleRelPath}`,
      data: fs.readFileSync(f.sourcePath),
      storeOnly: f.alreadyCompressed,
    });
  }

  return createZipBuffer(zipEntries);
}
