// What `html` does with a value, and with whitespace: the template language on
// its own, with no islands, no DOM and no `define()` anywhere in the file.
// Every test is one `String(html`…`)` against the markup it produces, which
// makes this the chapter to point a newcomer at first. The bare `harness()`
// call is here for its teardown alone: nothing in this file expects a report,
// and that is the assertion which says so.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html, type HtmlResult, unsafeHtml } from "womble";
import { harness } from "./lib/harness.ts";

describe("templates", () => {
  harness();

  describe("a value in child position", () => {
    // deno-fmt-ignore
    const bold = html`<b>bold</b>`;
    // deno-fmt-ignore
    const rendered = (value: unknown): string => String(html`<p>${value}</p>`);

    const CASES: readonly [string, unknown, string][] = [
      ["a string, as itself", "world", "world"],
      [
        "a string containing markup, escaped",
        "<script>&</script>",
        "&lt;script&gt;&amp;&lt;/script&gt;",
      ],
      ["a number", 42, "42"],
      ["a boolean", true, "true"],
      ["an array of values, comma-separated", ["a", "b", "c"], "a, b, c"],
      ["null, as nothing at all", null, ""],
      // The two absences are one case. `null` is what a conditional branch
      // evaluates to; `undefined` is what an optional read hands back —
      // `ancestors.get(tag)?.owner` — and rendering the text "undefined" for
      // that would only ever be a bug caught late.
      ["undefined, as nothing at all too", undefined, ""],
      ["a nested result, spliced in as markup", bold, "<b>bold</b>"],
      [
        "an array mixing results and values, the results raw and the values escaped",
        ["before ", bold, " <after>"],
        "before <b>bold</b> &lt;after&gt;",
      ],
    ];

    for (const [description, value, expected] of CASES) {
      it(`renders ${description}`, () => {
        assertEquals(rendered(value), `<p>${expected}</p>`);
      });
    }
  });

  describe("the static template text", () => {
    it("is returned as it stands when there are no holes at all", () => {
      assertEquals(
        String(html`
          <p>hello</p>
        `),
        "<p>hello</p>",
      );
    });

    it("is never escaped, however a hole's value in the same template is", () => {
      assertEquals(
        String(html`
          <p class="a & b">${"c & d"}</p>
        `),
        `<p class="a & b">c &amp; d</p>`,
      );
    });
  });

  describe("a value in attribute position", () => {
    // deno-fmt-ignore
    const CASES: readonly [string, () => HtmlResult, string][] = [
      [
        "a hole that is the whole value",
        () => html`<div class="${"x"}">hi</div>`,
        `<div class="x">hi</div>`,
      ],
      [
        "a hole alongside static text",
        () => html`<div class="item ${"x"}">hi</div>`,
        `<div class="item x">hi</div>`,
      ],
      [
        "several holes in one value",
        () => html`<div class="${"a"}-${"b"}">hi</div>`,
        `<div class="a-b">hi</div>`,
      ],
      [
        "null as the whole value, which empties the attribute rather than removing it",
        () => html`<div class="${null}">hi</div>`,
        `<div class="">hi</div>`,
      ],
      [
        "null as one segment of a value, which empties that segment alone",
        () => html`<div class="item ${null} extra">hi</div>`,
        `<div class="item  extra">hi</div>`,
      ],
      [
        "undefined exactly as null, whole",
        () => html`<div class="${undefined}">hi</div>`,
        `<div class="">hi</div>`,
      ],
      [
        "undefined exactly as null, as one segment",
        () => html`<div class="item ${undefined} extra">hi</div>`,
        `<div class="item  extra">hi</div>`,
      ],
      // Not for the HTML parser's sake — a `<` in an attribute value is legal
      // and reads as text — but for island expansion's, which is a regex over
      // the finished markup. See the wire-format suite for what that would
      // otherwise do to a value carrying a registered tag name.
      [
        "a `<` escaped, so that no value can look like a tag to island expansion",
        () => html`<div title="${"a < b <not-a-tag>"}">x</div>`,
        `<div title="a &lt; b &lt;not-a-tag>">x</div>`,
      ],
      [
        "both quote characters escaped, since a hole can't know which one the call site chose",
        () => html`<div title="${`say "hi" to O'Brien`}">x</div>`,
        `<div title="say &quot;hi&quot; to O&#39;Brien">x</div>`,
      ],
      [
        "that same escaping when the hole is only part of the value",
        () => html`<div title="say ${`"hi" to O'Brien`}">x</div>`,
        `<div title="say &quot;hi&quot; to O&#39;Brien">x</div>`,
      ],
    ];

    for (const [description, template, expected] of CASES) {
      it(`renders ${description}`, () => {
        assertEquals(String(template()), expected);
      });
    }
  });

  describe("a hole inside a tag but outside any attribute's value", () => {
    it("falls back to plain text when no attribute has been opened yet", () => {
      assertEquals(
        String(html`
          <input ${"x"}>
        `),
        "<input x>",
      );
    });

    it("falls back to plain text when the tag's last attribute has already closed", () => {
      assertEquals(
        String(html`
          <input a="1" ${"x"}>
        `),
        `<input a="1" x>`,
      );
    });
  });

  describe("whitespace in the static text", () => {
    // Every test here pins the whitespace of its own source, so every one of
    // them carries `// deno-fmt-ignore`.

    describe("layout disappears", () => {
      it("trims the template's outer whitespace away entirely, not to a single space", () => {
        // deno-fmt-ignore
        const out = String(html`
        <p>hi</p>
      `);
        assertEquals(out, "<p>hi</p>");
      });

      it("drops a newline-containing run that is a whole segment between two tags", () => {
        // deno-fmt-ignore
        const out = String(html`<button>
      <i class="fa fa-play"></i>
    </button>`);
        assertEquals(out, `<button><i class="fa fa-play"></i></button>`);
      });

      it("drops it between two inline tags too, so a formatter's line break can't add a space", () => {
        // The pair a formatter decides between: one `<a>` short enough to leave
        // alone, one it wraps because an interpolated attribute made the line
        // long. They mean the same thing, so they have to render the same.
        // deno-fmt-ignore
        const short = String(html`<a href="/x"><span>Print</span></a>`);
        // deno-fmt-ignore
        const wrapped = String(html`<a
      href="/x"
    >
      <span>Print</span>
    </a>`);
        assertEquals(wrapped, short);
        assertEquals(short, `<a href="/x"><span>Print</span></a>`);
      });

      it("drops the indentation a template is written with around a block tag", () => {
        // deno-fmt-ignore
        const out = String(html`<div>
      <p>
        hello
      </p>
    </div>`);
        assertEquals(out, "<div><p>hello</p></div>");
      });

      it("drops whitespace before a tag's own >, rather than leaving it inside the tag", () => {
        // deno-fmt-ignore
        const out = String(html`<p><span
      class="x"
      >hi</span
      ></p>`);
        assertEquals(out, `<p><span class="x">hi</span></p>`);
      });
    });

    describe("word spaces survive", () => {
      it("collapses a newline-containing run in the interior of running text to a single space, not to nothing", () => {
        // deno-fmt-ignore
        const out = String(html`<p>various sources
      within the University</p>`);
        assertEquals(out, "<p>various sources within the University</p>");
      });

      it("keeps a newline between text and an adjacent inline tag, on either side of it", () => {
        // deno-fmt-ignore
        const after = String(html`<p>a <i>compiler</i>
      which translates</p>`);
        assertEquals(after, "<p>a <i>compiler</i> which translates</p>");

        // deno-fmt-ignore
        const before = String(html`<p>declared using
      <code>LOCAL</code>.</p>`);
        assertEquals(before, "<p>declared using <code>LOCAL</code>.</p>");
      });

      it("keeps a newline between text and an adjacent hole, since a hole is content", () => {
        // deno-fmt-ignore
        const out = String(html`<p>Turtle
      ${"Python"}
      is a language</p>`);
        assertEquals(out, "<p>Turtle Python is a language</p>");
      });

      it("collapses a run of spaces between two tags to a single space, since only a newline reads as layout", () => {
        // deno-fmt-ignore
        const out = String(html`<div>  <span>hi</span>  </div>`);
        assertEquals(out, "<div> <span>hi</span> </div>");
      });
    });

    describe("some regions are preserved as authored", () => {
      it("never touches a hole's own value, only the static text around it", () => {
        // deno-fmt-ignore
        const out = String(html`<p>${"a    b"}</p>`);
        assertEquals(out, "<p>a    b</p>");
      });

      it("leaves whitespace inside <pre> exactly as authored", () => {
        // deno-fmt-ignore
        const out = String(html`<div>  <pre>
    line one
    line two
  </pre>  </div>`);
        assertEquals(
          out,
          "<div> <pre>\n    line one\n    line two\n  </pre> </div>",
        );
      });

      it("exempts <textarea> the same way as <pre>", () => {
        // deno-fmt-ignore
        const out = String(html`<textarea>  a  b  </textarea>`);
        assertEquals(out, "<textarea>  a  b  </textarea>");
      });

      it("carries the exemption across a hole boundary, so content either side of an interpolation is untouched too", () => {
        // deno-fmt-ignore
        const out = String(html`<pre>  before  ${"X"}  after  </pre>`);
        assertEquals(out, "<pre>  before  X  after  </pre>");
      });

      it("resumes collapsing once </pre> closes, later in the same template", () => {
        // deno-fmt-ignore
        const out = String(html`<pre>  kept  </pre>  <p>  collapsed  </p>`);
        assertEquals(out, "<pre>  kept  </pre> <p> collapsed </p>");
      });
    });

    it("counts an unknown tag as block, so an island's own tag gets no stray spaces", () => {
      // deno-fmt-ignore
      const out = String(html`<p>see
      <my-widget></my-widget>
      here</p>`);
      assertEquals(out, "<p>see<my-widget></my-widget>here</p>");
    });
  });

  describe("unsafeHtml, the one exception to all of that", () => {
    // deno-fmt-ignore
    const rendered = (value: unknown): string => String(html`<p>${value}</p>`);

    it("splices its string in as markup rather than escaping it", () => {
      assertEquals(
        rendered(unsafeHtml("<b>bold</b> & <i>italic</i>")),
        "<p><b>bold</b> & <i>italic</i></p>",
      );
    });

    it("leaves the values beside it escaped as they always were", () => {
      assertEquals(
        rendered(["<a>", unsafeHtml("<b>bold</b>"), "<c>"]),
        "<p>&lt;a&gt;<b>bold</b>&lt;c&gt;</p>",
      );
    });

    it("renders nothing for the empty string", () => {
      assertEquals(rendered(unsafeHtml("")), "<p></p>");
    });

    // The whitespace rules are the template's own, and a string that is already
    // markup has been through whatever built it — so a highlighter's spans and
    // a `<pre>`'s indentation arrive exactly as they were handed over.
    it("passes its own whitespace through untouched, collapsing nothing", () => {
      assertEquals(
        rendered(unsafeHtml("  two\n\n  lines  ")),
        "<p>  two\n\n  lines  </p>",
      );
    });

    it("nests inside another result, which is all it is", () => {
      // deno-fmt-ignore
      const inner = html`<em>${unsafeHtml("<b>x</b>")}</em>`;
      assertEquals(rendered(inner), "<p><em><b>x</b></em></p>");
    });
  });

  describe("finding where a hole sits", () => {
    it('does not mistake attribute-shaped text in child position for a real attribute, even when it ends in name="', () => {
      assertEquals(
        String(html`
          <p>note</p>tags="${["a", "b"]}"
        `),
        `<p>note</p>tags="a, b"`,
      );
    });

    it("does not mistake a bare, never-closed < for the start of a tag when scanning back for one", () => {
      assertEquals(
        String(html`
          a < b foo="${["a", "b"]}"
        `),
        `a < b foo="a, b"`,
      );
    });
  });
});
