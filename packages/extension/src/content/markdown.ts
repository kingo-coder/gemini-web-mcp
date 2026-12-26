export interface MarkdownExtractionResult {
  markdown: string;
  citations: string[];
}

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "MAT-ICON",
  "GEM-ICON",
  "BUTTON",
  "MESSAGE-ACTIONS",
  "COPY-BUTTON",
  "THUMB-UP-BUTTON",
  "THUMB-DOWN-BUTTON",
  "MAT-MENU",
  "GEM-POPOVER",
  "SOURCE-FOOTNOTE",
  "SOURCES-CAROUSEL-INLINE",
  "SOURCE-INLINE-CHIP",
  "FREEMIUM-RAG-DISCLAIMER",
  "MODEL-RESPONSE-DISCLAIMERS",
  "ELECTION-INFO-DISCLAIMER",
  "FINANCE-INFO-DISCLAIMER",
]);

/**
 * Parses cited source names from Gemini's inline source chips (both Project files
 * and Google Search citations).
 */
export function extractCitationsFromElement(root: Element): string[] {
  const seen = new Set<string>();
  const citations: string[] = [];

  const add = (raw: string) => {
    const cleaned = raw.trim().replace(/^(?:TXT|PDF|DOC|WEB):\s*/i, "");
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      citations.push(cleaned);
    }
  };

  // 1. Inline chips carry full list in button aria-label:
  //    "View source details for citations from TXT: a.txt, TXT: b.txt, and TXT: c.txt. Press Enter..."
  const chipButtons = root.querySelectorAll(
    "sources-carousel-inline button[aria-label], source-inline-chip button[aria-label], .source-inline-chip-container button[aria-label]",
  );
  for (const btn of chipButtons) {
    const label = btn.getAttribute("aria-label") ?? "";
    const match = label.match(/citations?\s+from\s+(.+?)(?:\.\s*Press\s+Enter|$)/i);
    if (match?.[1]) {
      const parts = match[1]
        .replace(/,\s+and\s+/gi, ", ")
        .replace(/\s+and\s+/gi, ", ")
        .split(/,\s*/);
      for (const p of parts) {
        add(p);
      }
    } else {
      const titleSpan = btn.querySelector(".source-title");
      if (titleSpan?.textContent) {
        add(titleSpan.textContent);
      }
    }
  }

  return citations;
}

function serializeCodeBlock(el: Element): string {
  const codeEl = el.querySelector("pre code") ?? el.querySelector("code") ?? el.querySelector("pre");
  const rawCode = (codeEl?.textContent ?? "").replace(/\r\n/g, "\n").replace(/\n+$/, "");

  // Extract language header from Gemini's <code-block> header or class="language-xxx"
  let lang = "";
  const headerLang = el.querySelector(
    ".code-block-decoration span, .code-block-header span, [data-test-id='code-block-language']",
  );
  if (headerLang?.textContent) {
    const candidate = headerLang.textContent.trim().toLowerCase();
    if (/^[a-z0-9_+#.-]{1,24}$/.test(candidate) && candidate !== "copy" && candidate !== "code") {
      lang = candidate;
    }
  }
  if (!lang && codeEl) {
    const clsMatch = codeEl.className.match(/language-([a-z0-9_+#.-]+)/i);
    if (clsMatch?.[1]) {
      lang = clsMatch[1].toLowerCase();
    }
  }

  const fence = rawCode.includes("```") ? "~~~~" : "```";
  return `\n\n${fence}${lang}\n${rawCode}\n${fence}\n\n`;
}

function serializeTable(tableEl: Element): string {
  const rows: string[][] = [];
  const rowEls = Array.from(tableEl.querySelectorAll("tr"));
  for (const tr of rowEls) {
    const cells = Array.from(tr.children)
      .filter((c) => c.tagName === "TH" || c.tagName === "TD")
      .map((cell) =>
        serializeChildren(cell, { listDepth: 0, inTableCell: true })
          .replace(/\s+/g, " ")
          .replace(/\|/g, "\\|")
          .trim(),
      );
    if (cells.length > 0) {
      rows.push(cells);
    }
  }
  if (rows.length === 0) return "";

  const colCount = Math.max(...rows.map((r) => r.length));
  const padRow = (r: string[]) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push("");
    return `| ${copy.join(" | ")} |`;
  };

  const header = padRow(rows[0]!);
  const sep = `| ${Array(colCount).fill("---").join(" | ")} |`;
  const body = rows.slice(1).map(padRow);

  return `\n\n${[header, sep, ...body].join("\n")}\n\n`;
}

interface WalkContext {
  listDepth: number;
  inTableCell: boolean;
}

function serializeNode(node: Node, ctx: WalkContext): string {
  if (node.nodeType === 3 /* TEXT_NODE */) {
    const text = node.textContent ?? "";
    if (!text) return "";
    // Collapse incidental HTML indentation newlines inside paragraphs/inline flow
    return text.replace(/[\r\n\t]+/g, " ");
  }

  if (node.nodeType !== 1 /* ELEMENT_NODE */) {
    return "";
  }

  const el = node as Element;
  const tag = el.tagName.toUpperCase();

  if (SKIP_TAGS.has(tag)) return "";
  if (
    el.classList.contains("cdk-visually-hidden") ||
    el.classList.contains("source-inline-chip-container")
  ) {
    return "";
  }
  if (el.getAttribute("aria-hidden") === "true" && tag !== "SPAN" && tag !== "DIV") {
    return "";
  }

  // Gemini <code-block> wraps header + <pre><code> + copy button
  if (tag === "CODE-BLOCK" || tag === "PRE") {
    return serializeCodeBlock(el);
  }

  // Gemini <table-block> wraps <table> + footer/export buttons; serialize ONLY inner <table>
  if (tag === "TABLE-BLOCK") {
    const innerTable = el.querySelector("table");
    return innerTable ? serializeTable(innerTable) : "";
  }
  if (tag === "TABLE") {
    return serializeTable(el);
  }

  if (tag === "BR") {
    return ctx.inTableCell ? " " : "\n";
  }

  if (tag === "HR") {
    return "\n\n---\n\n";
  }

  if (tag === "H1" || tag === "H2" || tag === "H3" || tag === "H4" || tag === "H5" || tag === "H6") {
    const level = Number.parseInt(tag[1]!, 10);
    const content = serializeChildren(el, ctx).trim();
    return content ? `\n\n${"#".repeat(level)} ${content}\n\n` : "";
  }

  if (tag === "B" || tag === "STRONG") {
    const content = serializeChildren(el, ctx).trim();
    return content ? `**${content}**` : "";
  }

  if (tag === "I" || tag === "EM") {
    const content = serializeChildren(el, ctx).trim();
    return content ? `*${content}*` : "";
  }

  if (tag === "CODE") {
    const raw = (el.textContent ?? "").trim();
    if (!raw) return "";
    const tick = raw.includes("`") ? "``" : "`";
    return `${tick}${raw}${tick}`;
  }

  if (tag === "A") {
    const href = el.getAttribute("href");
    const label = serializeChildren(el, ctx).trim();
    if (!label) return "";
    if (href && /^https?:\/\//i.test(href)) {
      return `[${label}](${href})`;
    }
    return label;
  }

  if (tag === "BLOCKQUOTE") {
    const inner = serializeChildren(el, ctx).trim();
    if (!inner) return "";
    const quoted = inner
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    return `\n\n${quoted}\n\n`;
  }

  if (tag === "UL" || tag === "OL") {
    const ordered = tag === "OL";
    const items = Array.from(el.children).filter((c) => c.tagName === "LI");
    const indent = "  ".repeat(ctx.listDepth);
    const lines = items
      .map((li, idx) => {
        const bullet = ordered ? `${idx + 1}. ` : "- ";
        const text = serializeChildren(li, {
          ...ctx,
          listDepth: ctx.listDepth + 1,
        }).trim();
        if (!text) return "";
        // Indent subsequent lines of nested lists / multiline list items
        const formatted = text
          .split("\n")
          .map((line, lineIdx) => (lineIdx === 0 ? `${indent}${bullet}${line}` : `${indent}  ${line}`))
          .join("\n");
        return formatted;
      })
      .filter(Boolean);

    if (lines.length === 0) return "";
    return ctx.listDepth === 0 ? `\n\n${lines.join("\n")}\n\n` : `\n${lines.join("\n")}`;
  }

  if (tag === "P") {
    const content = serializeChildren(el, ctx).trim();
    if (!content) return "";
    if (ctx.inTableCell) return content;
    // Inside <li>, keep single newline separation instead of huge blank lines
    if (ctx.listDepth > 0) {
      return `${content}\n`;
    }
    return `\n\n${content}\n\n`;
  }

  return serializeChildren(el, ctx);
}

function serializeChildren(el: Element, ctx: WalkContext): string {
  let out = "";
  for (const child of Array.from(el.childNodes)) {
    out += serializeNode(child, ctx);
  }
  return out;
}

/**
 * Converts a Gemini model-response HTML element into clean GitHub-Flavored Markdown
 * while stripping inline citation chips and returning their source labels separately.
 */
export function htmlToMarkdown(root: Element): MarkdownExtractionResult {
  const citations = extractCitationsFromElement(root);
  const raw = serializeChildren(root, { listDepth: 0, inTableCell: false });
  const cleaned = raw
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/ {2,}/g, (match, offset, full) => {
      // Preserve leading indentation for nested lists/code
      const prevChar = offset > 0 ? full[offset - 1] : "\n";
      return prevChar === "\n" ? match : " ";
    })
    .trim();

  return { markdown: cleaned, citations };
}
