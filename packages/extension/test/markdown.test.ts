import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { htmlToMarkdown } from "../src/content/markdown.js";

describe("htmlToMarkdown (Gemini response DOM)", () => {
  it("preserves b/i formatting, headings, lists, links, and strips inline project citation chips", () => {
    const dom = new JSDOM(`
      <div class="markdown markdown-main-panel">
        <p>For <b>parents</b>, shift to <i>real mentorship</i>.
          <sources-carousel-inline>
            <source-inline-chip>
              <button aria-label="View source details for citations from TXT: notes-1.txt, TXT: notes-2.txt. Press Enter to open sources dialog.">
                <span class="source-title">notes-1.txt</span><span>+ 1</span>
              </button>
            </source-inline-chip>
          </sources-carousel-inline>
          <source-footnote><sup></sup></source-footnote>
        </p>
        <h3>1. Key Changes</h3>
        <ul>
          <li><p><b>Hook</b>: Start strong</p></li>
          <li><p>Use <code>ffmpeg</code> or see <a href="https://example.com/guide">Guide</a></p></li>
        </ul>
      </div>
    `);

    const panel = dom.window.document.querySelector(".markdown-main-panel")!;
    const res = htmlToMarkdown(panel);

    expect(res.markdown).toContain("For **parents**, shift to *real mentorship*.");
    expect(res.markdown).not.toContain("notes-1.txt");
    expect(res.markdown).toContain("### 1. Key Changes");
    expect(res.markdown).toContain("- **Hook**: Start strong");
    expect(res.markdown).toContain("`ffmpeg`");
    expect(res.markdown).toContain("[Guide](https://example.com/guide)");
    expect(res.citations).toEqual(["notes-1.txt", "notes-2.txt"]);
  });

  it("serializes <table-block> inner <table> while ignoring footer export buttons", () => {
    const dom = new JSDOM(`
      <div class="markdown-main-panel">
        <table-block>
          <div class="table-block has-export-button">
            <div class="table-content-wrapper">
              <table>
                <thead><tr><th>Route</th><th>Duration</th></tr></thead>
                <tbody>
                  <tr><td><b>Tangier → Casablanca</b></td><td>~2h 10m</td></tr>
                </tbody>
              </table>
            </div>
            <div class="table-footer">
              <button aria-label="Export to Sheets">Export to Sheets</button>
              <button aria-label="More options">More</button>
            </div>
          </div>
        </table-block>
      </div>
    `);

    const res = htmlToMarkdown(dom.window.document.querySelector(".markdown-main-panel")!);
    expect(res.markdown).toContain("| Route | Duration |");
    expect(res.markdown).toContain("| --- | --- |");
    expect(res.markdown).toContain("| **Tangier → Casablanca** | ~2h 10m |");
    expect(res.markdown).not.toContain("Export to Sheets");
    expect(res.markdown).not.toContain("More");
  });

  it("extracts fenced code blocks with language tags and ignores copy buttons", () => {
    const dom = new JSDOM(`
      <div class="markdown-main-panel">
        <code-block>
          <div class="code-block-decoration">
            <span>typescript</span>
            <button aria-label="Copy code">Copy code</button>
          </div>
          <pre><code>const x: number = 42;\nconsole.log(x);</code></pre>
        </code-block>
      </div>
    `);

    const res = htmlToMarkdown(dom.window.document.querySelector(".markdown-main-panel")!);
    expect(res.markdown).toBe("```typescript\nconst x: number = 42;\nconsole.log(x);\n```");
  });
});
