export interface TextItem {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
}

interface Located extends TextItem {
  readonly start: number;
  readonly end: number;
  readonly attribute: boolean;
}

const SKIP_PARENTS = new Set(["script", "style", "noscript", "template", "svg", "code", "pre"]);
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const NAMED: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
  middot: "·",
  euro: "€",
  pound: "£",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

export function encodeText(s: string, attribute = false): string {
  const t = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return attribute ? t.replace(/"/g, "&quot;") : t;
}

const TOKEN = /<!--[\s\S]*?-->|<![^>]*>|<\?[^>]*>|<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?[a-zA-Z][^>]*>|[^<]+|</g;

function counter(): (kind: string) => number {
  const counts = new Map<string, number>();
  return (kind) => {
    const n = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, n);
    return n;
  };
}

function attributeAt(tok: string, at: number, attr: string): { value: string; start: number } | null {
  const m = new RegExp(`\\b${attr}\\s*=\\s*"([^"]*)"`, "i").exec(tok);
  return m ? { value: m[1]!, start: at + m.index + m[0].indexOf('"') + 1 } : null;
}

function tagTexts(tok: string, at: number, name: string, next: (kind: string) => number): Located[] {
  if (name === "meta" && /\bname\s*=\s*["']description["']/i.test(tok)) {
    const c = attributeAt(tok, at, "content");
    if (c) return [{ id: "meta-description", kind: "meta", text: decodeEntities(c.value), start: c.start, end: c.start + c.value.length, attribute: true }];
  }
  if (name === "img") {
    const a = attributeAt(tok, at, "alt");
    if (a?.value.trim())
      return [{ id: `alt-${next("alt")}`, kind: "alt", text: decodeEntities(a.value), start: a.start, end: a.start + a.value.length, attribute: true }];
  }
  return [];
}

function textNode(tok: string, at: number, stack: readonly string[], next: (kind: string) => number): Located | null {
  if (stack.some((t) => SKIP_PARENTS.has(t))) return null;
  const trimmed = tok.trim();
  if (decodeEntities(trimmed).replace(/\s+/g, "").length < 2) return null;
  const lead = tok.length - tok.trimStart().length;
  const kind = stack[stack.length - 1] ?? "text";
  const id = kind === "title" ? "title" : `${kind}-${next(kind)}`;
  return { id, kind, text: decodeEntities(trimmed).replace(/\s+/g, " "), start: at + lead, end: at + lead + trimmed.length, attribute: false };
}

function locate(html: string): Located[] {
  const out: Located[] = [];
  const next = counter();
  const stack: string[] = [];
  for (const m of html.matchAll(TOKEN)) {
    const tok = m[0];
    if (tok.startsWith("<!") || tok.startsWith("<?") || m[1]) continue;
    if (tok.startsWith("</")) {
      const i = stack.lastIndexOf(
        tok
          .slice(2)
          .replace(/[\s>].*$/s, "")
          .toLowerCase(),
      );
      if (i >= 0) stack.length = i;
    } else if (tok.startsWith("<") && tok.length > 1) {
      const name = /^<([a-zA-Z][\w-]*)/.exec(tok)?.[1]?.toLowerCase() ?? "";
      out.push(...tagTexts(tok, m.index, name, next));
      if (!VOID.has(name) && !tok.endsWith("/>")) stack.push(name);
    } else {
      const t = textNode(tok, m.index, stack, next);
      if (t) out.push(t);
    }
  }
  return out;
}

export function htmlTexts(html: string): TextItem[] {
  const all = locate(html);
  const head = all.filter((t) => t.kind === "title" || t.kind === "meta");
  return [...head, ...all.filter((t) => t.kind !== "title" && t.kind !== "meta")].map(({ id, kind, text }) => ({ id, kind, text }));
}

export interface TextChange {
  readonly id: string;
  readonly oldText: string;
  readonly newText: string;
}

export function applyHtmlChanges(html: string, changes: readonly TextChange[]): string {
  const located = new Map(locate(html).map((t) => [t.id, t]));
  const stale: string[] = [];
  const edits: Array<{ start: number; end: number; value: string }> = [];
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  for (const c of changes) {
    const t = located.get(c.id);
    if (!t || norm(t.text) !== norm(c.oldText)) {
      stale.push(c.id);
      continue;
    }
    edits.push({ start: t.start, end: t.end, value: encodeText(c.newText.trim(), t.attribute) });
  }
  if (stale.length) throw new Error(`Sayfa siz açtıktan sonra değişmiş (${stale.join(", ")}). Sayfayı yenileyip tekrar deneyiniz.`);
  let out = html;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.value + out.slice(e.end);
  return out;
}

export function contentTexts(content: unknown, prefix = ""): TextItem[] {
  const out: TextItem[] = [];
  const walk = (v: unknown, p: string) => {
    if (typeof v === "string") {
      if (v.trim() && !/^(https?:|mailto:|tel:|#|\/)/.test(v) && !/^[a-z0-9-]+$/.test(v)) out.push({ id: p, kind: "field", text: v });
      return;
    }
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, p ? `${p}.${i}` : String(i)));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, p ? `${p}.${k}` : k);
  };
  walk(content, prefix);
  return out;
}

export function setContentText(content: unknown, id: string, oldText: string, newText: string): unknown {
  const copy = structuredClone(content) as Record<string, unknown>;
  const parts = id.split(".");
  let node: unknown = copy;
  for (const p of parts.slice(0, -1)) {
    if (p === "__proto__" || p === "constructor" || p === "prototype") throw new Error("Geçersiz alan.");
    node = (node as Record<string, unknown> | undefined)?.[p];
    if (!node || typeof node !== "object") throw new Error(`"${id}" alanı bulunamadı.`);
  }
  const last = parts[parts.length - 1]!;
  const holder = node as Record<string, unknown>;
  if (typeof holder[last] !== "string") throw new Error(`"${id}" bir metin alanı değil.`);
  if ((holder[last] as string).trim() !== oldText.trim()) throw new Error(`"${id}" siz açtıktan sonra değişmiş. Sayfayı yenileyiniz.`);
  holder[last] = newText.trim();
  return copy;
}
