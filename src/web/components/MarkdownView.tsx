import React, { useMemo } from "react";
import { marked } from "marked";
import katex from "katex";
import { resolveMediaUrl } from "../api.js";

interface MarkdownViewProps {
  source: string;
  /** Optional relative path of the markdown file itself so sibling images can be resolved */
  baseFilePath?: string;
  className?: string;
}

function resolveRelativePath(baseFilePath: string, relTarget: string): string {
  if (/^(https?:|data:|mailto:|#|\/)/i.test(relTarget)) return relTarget;
  const dirParts = baseFilePath.split("/").slice(0, -1);
  const segs = relTarget.split("/");
  const stack = [...dirParts];
  for (const seg of segs) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") stack.pop();
      else stack.push("..");
    } else {
      stack.push(seg);
    }
  }
  return stack.join("/");
}

/**
 * Extract $$...$$ and $...$ math outside fenced/inline code spans before marked
 * parses the markdown (preventing `_` and `*` inside LaTeX from being turned into
 * italics), rendering clean zero-font MathML via KaTeX so offline single-file HTML
 * displays formulas crisply with zero external assets.
 */
function renderMarkdownWithMath(source: string): string {
  const tokens: string[] = [];
  const stash = (rendered: string) => {
    const idx = tokens.length;
    tokens.push(rendered);
    return `@@STMATH_${idx}@@`;
  };

  // Preserve fenced code blocks and inline code so `$` inside code is untouched
  const codeBlocks: string[] = [];
  let text = source.replace(/```[\s\S]*?```|`[^`\n]+`/g, (match) => {
    const idx = codeBlocks.length;
    codeBlocks.push(match);
    return `@@STCODE_${idx}@@`;
  });

  // Display math: $$...$$
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    try {
      const mathml = katex.renderToString(expr.trim(), {
        displayMode: true,
        output: "mathml",
        throwOnError: false,
      });
      return stash(`<div class="my-2 overflow-x-auto text-center">${mathml}</div>`);
    } catch {
      return stash(`<code>${expr}</code>`);
    }
  });

  // Inline math: $...$ (avoid matching prices like "$50 ")
  text = text.replace(/(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (_m, expr: string) => {
    try {
      const mathml = katex.renderToString(expr.trim(), {
        displayMode: false,
        output: "mathml",
        throwOnError: false,
      });
      return stash(`<span class="st-math-inline">${mathml}</span>`);
    } catch {
      return stash(`<code>${expr}</code>`);
    }
  });

  // Restore code spans before marked parses them
  text = text.replace(/@@STCODE_(\d+)@@/g, (_m, i: string) => codeBlocks[Number(i)] ?? "");

  let html = marked.parse(text, {
    gfm: true,
    breaks: false,
    async: false,
  }) as string;

  // Restore rendered math tokens
  html = html.replace(/@@STMATH_(\d+)@@/g, (_m, i: string) => tokens[Number(i)] ?? "");
  return html;
}

function sanitizeRenderedHtml(html: string, baseFilePath?: string): string {
  // Strip dangerous tags and inline event handlers
  let clean = html
    .replace(/<(script|style|iframe|object|embed|form)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|style|iframe|object|embed)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/href\s*=\s*["']\s*javascript:[^"']*["']/gi, 'href="#"');

  // Make external links open safely in new tab
  clean = clean.replace(
    /<a\s+([^>]*href="https?:\/\/[^"]+"[^>]*)>/gi,
    '<a $1 target="_blank" rel="noopener noreferrer">',
  );

  // Resolve relative <img src="..."> through StatusTree's media resolver when possible
  clean = clean.replace(
    /<img\s+([^>]*?)src="([^"]+)"([^>]*)>/gi,
    (full, pre: string, src: string, post: string) => {
      if (/^(https?:|data:|\/api\/|\.\/assets\/)/i.test(src)) {
        return full;
      }
      const candidate = baseFilePath ? resolveRelativePath(baseFilePath, src) : src;
      const media = resolveMediaUrl(candidate);
      if (media.url) {
        return `<img ${pre}src="${media.url}"${post} loading="lazy">`;
      }
      const direct = resolveMediaUrl(src);
      if (direct.url) {
        return `<img ${pre}src="${direct.url}"${post} loading="lazy">`;
      }
      return full;
    },
  );

  return clean;
}

export function MarkdownView({ source, baseFilePath, className = "" }: MarkdownViewProps) {
  const html = useMemo(() => {
    const raw = renderMarkdownWithMath(source ?? "");
    return sanitizeRenderedHtml(raw, baseFilePath);
  }, [source, baseFilePath]);

  return (
    <div
      className={`st-md ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
