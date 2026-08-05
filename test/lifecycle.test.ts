// The order things happen in: a definition reaching the registry, the registry
// reaching `customElements`, an element upgrading, hydrating, and hydrating
// again. It is the chapter with the most surprising answers, and the one every
// other chapter quietly depends on — which is why this is the only file that
// drives `define()` and the microtask queue by hand (`ctx.register`,
// `ctx.flush`) rather than letting `ctx.mount` do both at once.
//
// Island expansion lives here too: it is the server half of the same story,
// what a registered tag becomes when `html` meets it and nothing else has
// happened yet.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { define, html } from "womble";
import {
  assertNoLogs,
  captureLogs,
  flush,
  mount,
  q,
  tick,
} from "womble/testing";
import { counting } from "./lib/components.ts";
import { harness } from "./lib/harness.ts";

// No harness, deliberately: this is the testing entry point as `README.md`
// documents it, written out longhand and kept identical to the worked example
// there, so the documented usage is executed rather than merely asserted about.
// `ctx.mount` is this sequence with the bookkeeping hidden, and everything below
// goes through it.
describe("the documented way to test a component", () => {
  it("hydrates a served tag once the definition arrives", async () => {
    const { document, teardown } = await mount(
      `<my-counter count="1"></my-counter>`,
    );
    const { entries, restore } = captureLogs();
    try {
      await define("my-counter", {
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      await flush();

      assertEquals(document.querySelector("my-counter p")?.textContent, "1");
      assertNoLogs(entries);
    } finally {
      restore();
      teardown();
    }
  });

  it("gives the page a real address, so history and relative URLs resolve", async () => {
    const { document, teardown } = await mount("");
    try {
      assertEquals(document.location.href, "http://localhost/");
      // The reason there is a default at all: jsdom's own is `about:blank`,
      // whose opaque origin has no session history, and this throws there.
      document.defaultView?.history.replaceState(null, "", "/system?l=Pascal");
      assertEquals(document.location.pathname, "/system");
      assertEquals(document.location.search, "?l=Pascal");
    } finally {
      teardown();
    }
  });

  it("loads the page at the address a test names instead", async () => {
    const { document, teardown } = await mount("", {
      url: "https://example.test/docs?l=Python",
    });
    try {
      assertEquals(document.location.host, "example.test");
      assertEquals(document.location.pathname, "/docs");
      assertEquals(document.location.search, "?l=Python");
    } finally {
      teardown();
    }
  });

  it("waits past an async action's own handlers with tick()", async () => {
    const { document, teardown } = await mount(`<my-loader></my-loader>`);
    const { entries, restore } = captureLogs();
    try {
      await define("my-loader", {
        attributes: { label: "" },
        render: ({ label }) =>
          html`
            <p>${label}</p><button on-click="refresh">go</button>
          `,
        actions: { refresh: () => Promise.resolve({ label: "done" }) },
      });
      await flush();

      document
        .querySelector("my-loader button")
        ?.dispatchEvent(new Event("click", { bubbles: true }));
      await tick();

      assertEquals(document.querySelector("my-loader p")?.textContent, "done");
      assertNoLogs(entries);
    } finally {
      restore();
      teardown();
    }
  });
});

describe("lifecycle", () => {
  const ctx = harness();

  it("renders a component with no DOM present at all, which is the whole server story", () => {
    const greeting = ctx.component({
      attributes: { name: "" },
      render: ({ name }) =>
        html`
          <p>Hello ${name}</p>
        `,
    });

    assertEquals("document" in globalThis, false);
    assertEquals(
      ctx.ssr(greeting, { name: "Ada" }),
      `<${greeting.tag} name="Ada"><p>Hello Ada</p></${greeting.tag}>`,
    );
  });

  // `define()` writes the registry synchronously and defers the
  // `customElements.define` — and with it every upgrade, hydration and first
  // render — by exactly one microtask.
  // Two things follow from deferring: a definition can be written before the
  // constants its render closes over, and every `define()` made in one tick
  // registers together — so no component hydrates until every tag the page
  // needs is registered, whatever order the definitions were written in.
  describe("registration is deferred to the end of the tick", () => {
    it("lets a render close over a constant declared below its own define() call", async () => {
      const late = ctx.component({
        attributes: { x: "" },
        render: ({ x }) =>
          html`
            ${LABEL}: ${x}
          `,
      });
      await ctx.open(`<${late.tag} x="hi"></${late.tag}>`);

      ctx.register(late);
      const LABEL = "Label";
      await ctx.flush();

      assertEquals(q(late.tag).innerHTML, "Label: hi");
    });

    it("hydrates a nested island's own prop even when the parent is defined first", async () => {
      const child = ctx.component("lifecycle-order-child", {
        attributes: { disabled: "" },
        render: ({ disabled }) =>
          html`
            ${disabled}
          `,
      });
      const parent = ctx.component({
        attributes: { value: "" },
        render: ({ value }) =>
          html`
            <w-lifecycle-order-child
              disabled="${value}"
            ></w-lifecycle-order-child>
          `,
      });
      await ctx.open(`<${parent.tag} value="soon"></${parent.tag}>`);

      ctx.register(parent);
      ctx.register(child);
      await ctx.flush();

      assertEquals(q(child.tag).innerHTML, "soon");
    });

    it("registers every definition made in one tick before any of them hydrates", async () => {
      const order: string[] = [];
      const first = ctx.component({
        render: () => {
          order.push("first");
          return html`
            <p>first</p>
          `;
        },
      });
      const second = ctx.component({
        render: () => {
          order.push("second");
          return html`
            <p>second</p>
          `;
        },
      });
      await ctx.open(
        `<${second.tag}></${second.tag}><${first.tag}></${first.tag}>`,
      );

      ctx.register(first);
      ctx.register(second);
      await ctx.flush();

      // Document order, not definition order: what encloses a component
      // hydrates before it does, which is what lets it resolve an ancestor.
      assertEquals(order, ["second", "first"]);
    });

    it("reports a registration that fails, having no call site left to throw to", async () => {
      const broken = ctx.component({
        attributes: {},
        render: () =>
          html`
            x
          `,
      });
      await ctx.open();
      ctx.expectReport({
        kind: "registration-failed",
        component: broken.tag,
        includes: ["registration failed"],
        hasDetail: true,
      });

      // jsdom's registry accepts any name, so the failure is staged on it.
      const elements = globalThis.customElements;
      const original = elements.define;
      elements.define = () => {
        throw new Error("nope");
      };
      try {
        ctx.register(broken);
        await ctx.flush();
      } finally {
        elements.define = original;
      }
    });
  });

  describe("both orderings of markup and definition", () => {
    const counter = () =>
      ctx.component({
        attributes: { label: "", count: 0 },
        render: ({ label, count }) =>
          html`
            <p>${label}: ${count}</p>
          `,
      });

    it("reaches the same attributes and markup whether the element was parsed before its definition or created after it", async () => {
      const component = counter();
      const upgraded = await ctx.mount(component, {
        label: "Count",
        count: 2,
      });

      const created = await ctx.create(component);
      created.label = "Count";
      created.count = 2;
      ctx.attach(created);

      assertEquals(ctx.attributes(created), ctx.attributes(upgraded));
      assertEquals(created.innerHTML, upgraded.innerHTML);
    });
  });

  // Only the one-time setup is guarded. Effects, sources and ancestors are
  // deliberately outside it, because a reparent is a real disconnect and
  // reconnect — see `effects.test.ts` and `ancestors.test.ts`.
  describe("hydration happens once", () => {
    it("neither rebinds actions nor resets attributes when connectedCallback fires again", async () => {
      const counter = ctx.component(counting());
      const el = await ctx.mount(counter, { count: 1 });
      ctx.click(el, "button");
      assertEquals(ctx.text(el, "p"), "2");

      el.connectedCallback();
      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "3");
    });
  });

  describe("re-defining a tag", () => {
    it("changes what the server renders, and leaves an element class already registered under that name alone", async () => {
      const first = ctx.component("lifecycle-twice", {
        attributes: {},
        render: () =>
          html`
            first
          `,
      });
      const second = ctx.component("lifecycle-twice", {
        attributes: {},
        render: () =>
          html`
            second
          `,
      });

      assertEquals(ctx.ssr(second), `<${second.tag}>second</${second.tag}>`);

      await ctx.mountMarkup(`<${first.tag}></${first.tag}>`);

      assertEquals(q(first.tag).innerHTML, "first");
    });
  });

  describe("island expansion", () => {
    const badge = () =>
      ctx.component("lifecycle-badge", {
        attributes: { label: "", count: 0 },
        render: ({ label, count }) =>
          html`
            <span>${label}: ${count}</span>
          `,
      });

    it("expands a registered tag in place, and leaves an unregistered one exactly as written", () => {
      const child = badge();

      assertEquals(
        ctx.raw(
          `<div><${child.tag} label="Count" count="3"></${child.tag}>` +
            `<not-a-component foo="bar"></not-a-component></div>`,
        ),
        `<div><${child.tag} label="Count" count="3"><span>Count: 3</span></${child.tag}>` +
          `<not-a-component foo="bar"></not-a-component></div>`,
      );
    });

    it("expands each of several islands on a page exactly once", () => {
      const child = badge();

      assertEquals(
        ctx.raw(
          `<${child.tag} label="A" count="1"></${child.tag}>` +
            `<${child.tag} label="B" count="2"></${child.tag}>`,
        ),
        `<${child.tag} label="A" count="1"><span>A: 1</span></${child.tag}>` +
          `<${child.tag} label="B" count="2"><span>B: 2</span></${child.tag}>`,
      );
      assertEquals(child.renders, 2);
    });

    it("expands a tag carrying no attributes at all, resolving every field to its own default", () => {
      const child = badge();

      assertEquals(
        ctx.raw(`<${child.tag}></${child.tag}>`),
        `<${child.tag} label="" count="0"><span>: 0</span></${child.tag}>`,
      );
    });

    // A server route builds its page markup where the module loads and serves
    // it per request, so a call site can be evaluated before any definition has
    // reached the registry. Which type a prop's hole serializes by is therefore
    // a question about the moment the markup is *written out*, not the moment
    // the template was built — the whole reason `html` holds its values rather
    // than resolving them on the spot.
    it("serializes a prop by its declared type even when the call site was built before the definition registered", () => {
      const child = ctx.component("lifecycle-person", {
        attributes: { person: { name: "", age: 0 } },
        render: ({ person }) =>
          html`
            <span>${person.name}</span>
          `,
      });
      // Built by hand rather than handed to `ctx.expand` as a thunk: that
      // thunk exists precisely so the call site runs *after* registration, and
      // this test is about the other order. The strings are what the tagged
      // template would have given, with the generated tag spliced in.
      const built = html(
        [
          `<${child.tag} person="`,
          `"></${child.tag}>`,
        ] as unknown as TemplateStringsArray,
        { name: "Ada", age: 36 },
      );

      assertEquals(
        ctx.expand(() => built),
        `<${child.tag} person="{&quot;name&quot;:&quot;Ada&quot;,&quot;age&quot;:36}">` +
          `<span>Ada</span></${child.tag}>`,
      );
    });

    it("reads single-quoted attribute values the same as double-quoted ones", () => {
      const child = badge();

      assertEquals(
        ctx.raw(`<${child.tag} label='Count' count='3'></${child.tag}>`),
        `<${child.tag} label="Count" count="3"><span>Count: 3</span></${child.tag}>`,
      );
    });

    it("interpolates the plain template values around an island tag as usual", () => {
      const child = badge();
      const page = ctx.component({
        attributes: { heading: "" },
        render: ({ heading }) =>
          html`
            <h1>${heading}</h1><w-lifecycle-badge
              label="X"
              count="0"
            ></w-lifecycle-badge>
          `,
      });

      assertEquals(
        ctx.ssr(page, { heading: "Hello" }),
        `<${page.tag} heading="Hello"><h1>Hello</h1>` +
          `<${child.tag} label="X" count="0"><span>X: 0</span></${child.tag}>` +
          `</${page.tag}>`,
      );
    });

    // Which close belongs to which open, for the one markup that cannot be
    // answered by finding the next one: a component projecting children that
    // happen to include another of its own kind.
    const wrapper = () =>
      ctx.component("lifecycle-wrapper", {
        attributes: { label: "" },
        render: ({ label }, args) =>
          html`
            <div class="wrap"><h2>${label}</h2>${args.children}</div>
          `,
      });

    it("matches a tag's own close past one of its own kind nested inside it", () => {
      const nest = wrapper();

      assertEquals(
        ctx.raw(
          `<${nest.tag} label="outer"><${nest.tag} label="inner"></${nest.tag}></${nest.tag}>`,
        ),
        `<${nest.tag} label="outer"><div class="wrap"><h2>outer</h2><!--children:${nest.tag}-->` +
          `<${nest.tag} label="inner"><div class="wrap"><h2>inner</h2></div></${nest.tag}>` +
          `<!--/children:${nest.tag}--></div></${nest.tag}>`,
      );
    });

    // Every documented call site writes a whole-value hole quoted
    // (`person="${x}"`), and unquoted is the mistake that punishes silence
    // hardest: the value is spliced in raw, so the first space in it ends the
    // attribute and the rest is parsed as more attributes of the same tag — an
    // object arriving as `[object Object]` invents an `object]` attribute and
    // the prop falls back to its default.
    //
    // So the quotes are supplied, which is what the author meant, and it is
    // reported anyway: the next value may be one quoting cannot rescue, and the
    // call site is the only place that can be fixed. No component owns the
    // report — the call site is a page's, evaluated outside any render.
    it("reports rather than corrupting the tag when a whole-value hole is written unquoted", () => {
      const child = ctx.component("lifecycle-unquoted", {
        attributes: { person: { name: "", age: 0 } },
        render: ({ person }) =>
          html`
            <span>${person.name}</span>
          `,
      });
      ctx.expectReport({
        kind: "invalid-template",
        component: null,
        includes: ["person", "unquoted"],
      });
      // Evaluated inside the thunk, so the definition is already registered:
      // the call-site *ordering* is the test above's subject, and this one is
      // only about the quotes.
      assertEquals(
        ctx.expand(() =>
          html(
            [
              `<${child.tag} person=`,
              `></${child.tag}>`,
            ] as unknown as TemplateStringsArray,
            { name: "Ada", age: 36 },
          ),
        ),
        `<${child.tag} person="{&quot;name&quot;:&quot;Ada&quot;,&quot;age&quot;:36}">` +
          `<span>Ada</span></${child.tag}>`,
      );
    });

    it("leaves an island tag the markup never closes exactly as written, and reports", () => {
      const nest = wrapper();
      ctx.expectReport({ kind: "invalid-template", component: nest.tag });

      assertEquals(
        ctx.raw(`<${nest.tag} label="alone">`),
        `<${nest.tag} label="alone">`,
      );
    });
  });
});
