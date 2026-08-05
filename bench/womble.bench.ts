/**
 * The costs that separate one implementation from another, measured rather than
 * asserted: rendering a page, hydrating it, patching it, and hydrating a page
 * whose markup can't be adopted.
 *
 * These are deliberately *not* in `test/`: that suite pins cost structurally —
 * which nodes survive a patch, which holes get written — and a wall-clock
 * assertion there would be both flaky and a different kind of claim.
 *
 *     deno task bench
 *
 * The patch benchmark is the one that matters most. It is the browser's hot
 * path — an attribute changes, the same call site re-renders — and the one
 * where an implementation that re-scans its template, or re-parses its markup,
 * pays for it on every keystroke rather than once per call site.
 *
 * Read the two hydration numbers as a pair. jsdom builds nodes in JavaScript
 * where a browser builds them in C++, so the gap between them is wider here
 * than in a browser — the same measurement in Chrome moves 2.0ms of script to
 * 1.75ms, and 1.8ms of forced layout to 0.1ms. What jsdom does show honestly is
 * that a walk is cheaper than a rebuild and that a *failed* walk is a rebuild
 * plus the walk.
 */

import { define, html, setLogger } from "womble";
import { flush, mount } from "womble/testing";

// The mismatch benchmark reports once per island, and a benchmark is not the
// place to print 200 of them.
const quiet = (): { restore: () => void } => ({ restore: setLogger(() => {}) });

const ROWS = 200;

const row = () =>
  define("bench-row", {
    attributes: { label: "", n: 0, on: false },
    actions: { bump: ({ n }) => ({ n: n + 1 }) },
    render: ({ label, n, on }) =>
      html`
        <li class="row ${on ? "on" : "off"}">
          <span>${label}</span><b>${n}</b>
          <button on-click="bump" .disabled="${!on}">+</button>
        </li>
      `,
  });

const items = Array.from({ length: ROWS }, (_, index) => ({
  label: `item ${index}`,
  n: index,
  on: index % 2 === 0,
}));

const page = () =>
  html`
    <ul>${items.map(
      (item) =>
        html`
        <bench-row
          label="${item.label}"
          n="${item.n}"
          on="${item.on}"
        ></bench-row>
      `,
    )}</ul>
  `;

// The server's order: definitions in the registry, then the call site.
row();
await flush();
const markup = String(page());

Deno.bench(`server render — ${ROWS} islands`, () => {
  String(page());
});

// `mount` opens a fresh page for itself, so each iteration starts clean without
// a teardown that would pull the document out from under the patch benchmark.
//
// Framed with start/end so the JSDOM construction and HTML parse — tens of
// milliseconds, and identical work whichever implementation is under test —
// stay out of the number. What is left is the part that differs: upgrading and
// hydrating the islands the page was parsed with.
Deno.bench(`hydrate — ${ROWS} islands`, async (b) => {
  await mount(markup);
  b.start();
  row();
  await flush();
  b.end();
});

// The same page with one static character changed, which is markup no render of
// this component produced: every island walks it, finds the disagreement, and
// falls back to building its subtree. The gap between this and the benchmark
// above is what adoption saves; the gap between this and where the benchmark
// above stood before adoption existed is what a mismatch costs — the wasted
// walk, over markup that was going to be replaced anyway.
const stale = markup.replaceAll(">+</button>", ">±</button>");

Deno.bench(
  `hydrate — ${ROWS} islands, markup that can't be adopted`,
  async (b) => {
    const { restore } = quiet();
    await mount(stale);
    b.start();
    row();
    await flush();
    b.end();
    restore();
  },
);

// A list whose every item re-renders, which is what a filter or a counter does.
const list = () =>
  define("bench-list", {
    attributes: { n: 0 },
    render: ({ n }) =>
      html`
        <ul>${Array.from(
          { length: 100 },
          (_, index) =>
            html`
            <li class="r${index % 3}" data-i="${index}">
              <span>row ${index} @ ${n}</span>
            </li>
          `,
        )}</ul>
      `,
  });

list();
await flush();
const listMarkup = String(html`
  <bench-list n="0"></bench-list>
`);
// deno-lint-ignore no-explicit-any
let element: any = null;
let tick = 0;

// Set up on first use rather than at module scope: the benchmarks above open
// and replace the page for their own purposes, and this one needs a page that
// outlives its own iterations.
const patchTarget = async () => {
  if (element) return element;
  const { document } = await mount(listMarkup);
  list();
  await flush();
  element = document.querySelector("bench-list");
  return element;
};

Deno.bench("patch — 100 rows, every row's text changed", async (b) => {
  const target = await patchTarget();
  b.start();
  target.n = ++tick;
  await flush();
  b.end();
});
