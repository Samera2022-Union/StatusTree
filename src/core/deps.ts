/**
 * Dependency Expression (DepExpr) evaluator & algebra.
 *
 * Migrated and evolved from saGraph's `crates/sagraph-core/src/deps.rs`:
 * - Supports AND / OR / NOT arbitrarily nested
 * - Supports `accept: "completed"` (default, exact saGraph semantics) and
 *   `accept: "settled"` (completed OR stopped — critical for research branches
 *   where a stop-point triggers a follow-up pivot)
 * - Idempotent normalization, reference purging, ID remapping, and human-friendly
 *   boolean expression string parser (e.g. `a AND (b OR c)`).
 */

import type { DepAccept, DepExpr, NodeStatus } from "./schema.js";

export interface DepLeafRef {
  id: string;
  accept: DepAccept;
}

export function isLeafSatisfied(
  status: NodeStatus | undefined,
  accept: DepAccept = "completed",
): boolean {
  if (!status) return false;
  if (accept === "settled") {
    return status === "completed" || status === "ended" || status === "stopped";
  }
  return status === "completed" || status === "ended";
}

/**
 * Evaluate a `DepExpr` against a map of node statuses.
 * `stack` guards against infinite recursion in cyclic graphs (exact saGraph guard).
 */
export function isSatisfied(
  expr: DepExpr,
  statusById: ReadonlyMap<string, NodeStatus>,
  stack: Set<string> = new Set(),
): boolean {
  switch (expr.kind) {
    case "node": {
      if (stack.has(expr.id)) {
        return false; // cycle guard
      }
      return isLeafSatisfied(statusById.get(expr.id), expr.accept ?? "completed");
    }
    case "and":
      return expr.items.every((e) => isSatisfied(e, statusById, stack));
    case "or":
      return expr.items.some((e) => isSatisfied(e, statusById, stack));
    case "not":
      return !isSatisfied(expr.item, statusById, stack);
  }
}

/**
 * Lightweight idempotent normalization (migrated from saGraph `deps::normalize`):
 * - `And([x])` / `Or([x])` -> `x`
 * - `Not(Not(x))` -> `x`
 * - Flattens nested same-type `And` / `Or`.
 */
export function normalizeDepExpr(expr: DepExpr): DepExpr {
  switch (expr.kind) {
    case "not": {
      const inner = normalizeDepExpr(expr.item);
      if (inner.kind === "not") {
        return normalizeDepExpr(inner.item);
      }
      return { kind: "not", item: inner };
    }
    case "and": {
      const flat: DepExpr[] = [];
      for (const item of expr.items) {
        const norm = normalizeDepExpr(item);
        if (norm.kind === "and") {
          flat.push(...norm.items);
        } else {
          flat.push(norm);
        }
      }
      if (flat.length === 1) return flat[0]!;
      return { kind: "and", items: flat };
    }
    case "or": {
      const flat: DepExpr[] = [];
      for (const item of expr.items) {
        const norm = normalizeDepExpr(item);
        if (norm.kind === "or") {
          flat.push(...norm.items);
        } else {
          flat.push(norm);
        }
      }
      if (flat.length === 1) return flat[0]!;
      return { kind: "or", items: flat };
    }
    case "node":
      return expr.accept && expr.accept !== "completed"
        ? { kind: "node", id: expr.id, accept: expr.accept }
        : { kind: "node", id: expr.id };
  }
}

/**
 * Collect every leaf node referenced by `expr` (duplicates preserved).
 */
export function collectLeaves(expr: DepExpr, out: DepLeafRef[] = []): DepLeafRef[] {
  switch (expr.kind) {
    case "node":
      out.push({ id: expr.id, accept: expr.accept ?? "completed" });
      break;
    case "and":
    case "or":
      for (const item of expr.items) {
        collectLeaves(item, out);
      }
      break;
    case "not":
      collectLeaves(expr.item, out);
      break;
  }
  return out;
}

export function exprHasEmptyGroup(expr: DepExpr): boolean {
  switch (expr.kind) {
    case "and":
    case "or":
      return expr.items.length === 0 || expr.items.some(exprHasEmptyGroup);
    case "not":
      return exprHasEmptyGroup(expr.item);
    case "node":
      return false;
  }
}

export function exprContainsNot(expr: DepExpr): boolean {
  switch (expr.kind) {
    case "not":
      return true;
    case "and":
    case "or":
      return expr.items.some(exprContainsNot);
    case "node":
      return false;
  }
}

/**
 * Remap every node ID leaf according to `remap`.
 */
export function remapDepExpr(expr: DepExpr, remap: ReadonlyMap<string, string>): DepExpr {
  switch (expr.kind) {
    case "node": {
      const nextId = remap.get(expr.id) ?? expr.id;
      return expr.accept ? { kind: "node", id: nextId, accept: expr.accept } : { kind: "node", id: nextId };
    }
    case "and":
      return { kind: "and", items: expr.items.map((e) => remapDepExpr(e, remap)) };
    case "or":
      return { kind: "or", items: expr.items.map((e) => remapDepExpr(e, remap)) };
    case "not":
      return { kind: "not", item: remapDepExpr(expr.item, remap) };
  }
}

/**
 * Remove all references to `removedId` from `expr` (migrated from saGraph `purge_task_ref`).
 * Returns `null` if the entire expression becomes empty.
 */
export function purgeNodeRef(expr: DepExpr, removedId: string): DepExpr | null {
  switch (expr.kind) {
    case "node":
      return expr.id === removedId ? null : expr;
    case "and": {
      const items = expr.items
        .map((e) => purgeNodeRef(e, removedId))
        .filter((e): e is DepExpr => e !== null);
      return items.length === 0 ? null : normalizeDepExpr({ kind: "and", items });
    }
    case "or": {
      const items = expr.items
        .map((e) => purgeNodeRef(e, removedId))
        .filter((e): e is DepExpr => e !== null);
      return items.length === 0 ? null : normalizeDepExpr({ kind: "or", items });
    }
    case "not": {
      const inner = purgeNodeRef(expr.item, removedId);
      return inner ? { kind: "not", item: inner } : null;
    }
  }
}

/**
 * Parse a concise human/CLI boolean dependency expression into `DepExpr`.
 * Examples:
 * - `"a"` -> node(a)
 * - `"a, b"` or `"a AND b"` -> and(a, b)
 * - `"a OR (b AND NOT c)"` -> or(a, and(b, not(c)))
 * - `"a:settled"` -> node(a, accept="settled")
 */
export function parseDepExprString(input: string): DepExpr | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Tokenize: (, ), AND, &&, ,, OR, ||, NOT, !, identifiers (allowing - _ . : /)
  const tokens: string[] = [];
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "," || ch === "!") {
      tokens.push(ch);
      i++;
      continue;
    }
    if (ch === "&" && trimmed[i + 1] === "&") {
      tokens.push("AND");
      i += 2;
      continue;
    }
    if (ch === "|" && trimmed[i + 1] === "|") {
      tokens.push("OR");
      i += 2;
      continue;
    }
    let j = i;
    while (j < trimmed.length && !/[\s(),!&|]/.test(trimmed[j]!)) {
      j++;
    }
    const word = trimmed.slice(i, j);
    const upper = word.toUpperCase();
    if (upper === "AND" || upper === "OR" || upper === "NOT") {
      tokens.push(upper);
    } else {
      tokens.push(word);
    }
    i = j;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseOr(): DepExpr {
    const items: DepExpr[] = [parseAnd()];
    while (peek() === "OR") {
      consume();
      items.push(parseAnd());
    }
    return items.length === 1 ? items[0]! : { kind: "or", items };
  }

  function parseAnd(): DepExpr {
    const items: DepExpr[] = [parseUnary()];
    while (peek() === "AND" || peek() === ",") {
      consume();
      items.push(parseUnary());
    }
    return items.length === 1 ? items[0]! : { kind: "and", items };
  }

  function parseUnary(): DepExpr {
    if (peek() === "NOT" || peek() === "!") {
      consume();
      return { kind: "not", item: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary(): DepExpr {
    const tok = peek();
    if (!tok) {
      throw new Error(`Unexpected end of dependency expression "${input}"`);
    }
    if (tok === "(") {
      consume();
      const inner = parseOr();
      if (consume() !== ")") {
        throw new Error(`Missing closing ')' in dependency expression "${input}"`);
      }
      return inner;
    }
    if (tok === ")" || tok === "AND" || tok === "OR" || tok === ",") {
      throw new Error(`Unexpected token "${tok}" in dependency expression "${input}"`);
    }
    consume();
    if (tok.endsWith(":settled")) {
      const id = tok.slice(0, -":settled".length);
      if (!id) throw new Error(`Invalid node token "${tok}"`);
      return { kind: "node", id, accept: "settled" };
    }
    if (tok.endsWith(":completed")) {
      const id = tok.slice(0, -":completed".length);
      if (!id) throw new Error(`Invalid node token "${tok}"`);
      return { kind: "node", id };
    }
    return { kind: "node", id: tok };
  }

  const expr = parseOr();
  if (pos < tokens.length) {
    throw new Error(`Unexpected trailing token "${tokens[pos]}" in "${input}"`);
  }
  return normalizeDepExpr(expr);
}

/**
 * Format a `DepExpr` into readable string syntax (useful for inspector / CLI).
 */
export function formatDepExpr(expr: DepExpr | null | undefined): string {
  if (!expr) return "";
  switch (expr.kind) {
    case "node":
      return expr.accept === "settled" ? `${expr.id}:settled` : expr.id;
    case "not": {
      const inner = formatDepExpr(expr.item);
      return expr.item.kind === "node" ? `NOT ${inner}` : `NOT (${inner})`;
    }
    case "and":
      return expr.items
        .map((it) => (it.kind === "or" ? `(${formatDepExpr(it)})` : formatDepExpr(it)))
        .join(" AND ");
    case "or":
      return expr.items
        .map((it) => (it.kind === "and" ? `(${formatDepExpr(it)})` : formatDepExpr(it)))
        .join(" OR ");
  }
}
