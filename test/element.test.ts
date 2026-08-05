// The element surface — the chapter behind "your components behave like real
// HTML elements". Its four sections are the four things a native element does:
// its state is readable and writable as properties (`input.value`), its
// behaviour is reachable as methods (`dialog.showModal()`), its attributes
// drive it from outside (`<details open>`), and its state is written back to
// them, so the DOM keeps telling the truth about what it holds.
//
// The fifth section is where the first and the third meet: an interpolated prop
// on a nested island is the parent asserting a value on every render, so a child
// that has moved that field itself has it taken back.

import { assertEquals, assertInstanceOf } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { type Definition, html, Live } from "womble";
import { q } from "womble/testing";
import { harness } from "./lib/harness.ts";

describe("the element surface", () => {
  const ctx = harness();

  describe("attributes are readable and writable as properties", () => {
    it("exposes each declared field as a readable property", async () => {
      const card = ctx.component({
        attributes: { count: 0, label: "" },
        render: ({ count, label }) =>
          html`
            <p>${label}:${count}</p>
          `,
      });
      const el = await ctx.mount(card, { count: 3, label: "hi" });

      assertEquals(el.count, 3);
      assertEquals(el.label, "hi");
    });

    it("commits and re-renders when a property is assigned", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      const el = await ctx.mount(counter, { count: 3 });

      el.count = 8;

      assertEquals(el.count, 8);
      assertEquals(ctx.text(el, "p"), "8");
    });

    it("rejects an assignment that violates the field's declared type, keeping the previous value", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      const el = await ctx.mount(counter, { count: 3 });
      ctx.expectReport({
        kind: "invalid-attribute",
        component: counter.tag,
        includes: ['property "count"', "assignment rejected"],
      });

      el.count = "lots";

      assertEquals(el.count, 3);
      assertEquals(ctx.text(el, "p"), "3");
    });

    // Before hydration there is no state to read or write, so both halves go
    // through the attribute — which is where hydration reads from moments later.
    it("reads a property from the attribute before the element hydrates", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      const el = await ctx.create(counter);

      el.setAttribute("count", "7");

      assertEquals(el.count, 7);
    });

    it("treats a property assigned before hydration as the element's initial state", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      const el = await ctx.create(counter);

      el.count = 42;
      assertEquals(el.getAttribute("count"), "42");

      ctx.attach(el);

      assertEquals(el.count, 42);
      assertEquals(ctx.text(el, "p"), "42");
    });

    it("writes a pre-hydration Boolean property as presence, not as text", async () => {
      const panel = ctx.component({
        attributes: { open: false },
        render: ({ open }) =>
          html`
            <p>${open}</p>
          `,
      });
      const el = await ctx.create(panel);

      el.open = true;
      assertEquals(el.getAttribute("open"), "");
      el.open = false;
      assertEquals(el.hasAttribute("open"), false);

      el.open = true;
      ctx.attach(el);

      assertEquals(el.open, true);
      assertEquals(ctx.text(el, "p"), "true");
    });

    // Assigned to a plain element, so the value lands as an own property rather
    // than reaching the accessor — and would shadow it forever if it survived
    // the upgrade. Every `.prop=` binding on a nested island arrives this way.
    it("adopts a property assigned before the component was defined", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      await ctx.open(`<${counter.tag}></${counter.tag}>`);
      const el = q(counter.tag);

      el.count = 42;
      await ctx.ready();

      assertEquals(el.getAttribute("count"), "42");
      assertEquals(el.count, 42);
      assertEquals(ctx.text(el, "p"), "42");
    });
  });

  // The route by which anything holding a reference to the element, rather than
  // sitting below it in the tree, can ask it to do something.
  describe("actions are methods", () => {
    it("exposes each action as a method that commits and re-renders", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
        actions: { inc: ({ count }) => ({ count: count + 1 }) },
      });
      const el = await ctx.mount(counter, { count: 1 });

      el.inc();

      assertEquals(el.count, 2);
      assertEquals(ctx.text(el, "p"), "2");
    });

    // The method is a command, and a command whose work outlives the call has
    // to be awaitable or the caller has nowhere to wait — `video.play()`
    // returns a promise for the same reason. Uniform across both kinds, so a
    // caller needn't know whether the action it is calling happens to be async.
    it("returns a promise that settles when the action has", async () => {
      const saver = ctx.component({
        attributes: { saved: false, count: 0 },
        render: ({ saved, count }) =>
          html`
            <p>${String(saved)}:${count}</p>
          `,
        actions: {
          bump: ({ count }) => ({ count: count + 1 }),
          save: async () => {
            await Promise.resolve();
            return { saved: true };
          },
        },
      });
      const el = await ctx.mount(saver);

      // The synchronous one has already committed by the time it returns, and
      // still hands back a promise.
      const bumped = el.bump();
      assertEquals(el.count, 1);
      assertInstanceOf(bumped, Promise);
      assertEquals(await bumped, undefined);

      const saving = el.save();
      assertEquals(el.saved, false);

      await saving;

      assertEquals(el.saved, true);
      assertEquals(ctx.text(el, "p"), "true:1");
    });

    // A rejection is `render`'s to show, through `args.errors`, so it never
    // reaches the caller of the method: awaiting a command that failed is not
    // itself an error, and a promise that rejected here would be an unhandled
    // one everywhere the method is called and not awaited — every `on-click`,
    // among others.
    it("resolves rather than rejects when the action's own promise rejects", async () => {
      const failing = ctx.component({
        attributes: {},
        render: (_, { errors }) =>
          html`
            <p>${errors.has("save") ? "failed" : "fine"}</p>
          `,
        actions: {
          save: () => Promise.reject(new Error("nope")),
        },
      });
      const el = await ctx.mount(failing);

      await el.save();

      assertEquals(ctx.text(el, "p"), "failed");
    });

    it("passes its argument to the action as that action's declared parameters", async () => {
      const label = ctx.component({
        attributes: { label: "" },
        render: ({ label }) =>
          html`
            <p>${label}</p>
          `,
        actions: {
          rename: {
            params: { to: "" },
            run: (_attributes, { params }) => ({ label: params.to }),
          },
        },
      });
      const el = await ctx.mount(label, { label: "a" });

      el.rename({ to: "b" });

      assertEquals(el.label, "b");
      assertEquals(ctx.text(el, "p"), "b");
    });

    // The thing a property write cannot do, and the reason methods exist at all
    // rather than leaving an outsider to assign the field.
    it("re-runs an effect the action asked for, which a property write cannot", async () => {
      let setups = 0;
      const feed = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
        actions: {
          refresh: ({ count }, { rerun }) => {
            rerun("watch");
            return { count: count + 1 };
          },
        },
        effects: {
          watch: () => {
            setups += 1;
          },
        },
      });
      const el = await ctx.mount(feed, { count: 0 });
      assertEquals(setups, 1);

      el.count = 5;
      assertEquals(setups, 1);

      el.refresh();

      assertEquals(setups, 2);
      assertEquals(el.count, 6);
    });

    // Script-initiated, so silent — HTML's own rule, and what stops a command
    // bouncing back out as an event the caller then reacts to.
    it("does not announce, unlike the same action reached from a DOM event", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p><button on-click="bump">+</button>
          `,
        actions: { bump: ({ count }) => ({ count: count + 1 }) },
      });
      const el = await ctx.mount(counter, { count: 0 });
      const heard: string[] = [];
      el.addEventListener("bump", () => heard.push("bump"));

      el.bump();
      assertEquals(el.count, 1);
      assertEquals(heard, []);

      ctx.click(el, "button");

      assertEquals(el.count, 2);
      assertEquals(heard, ["bump"]);
    });

    it("does nothing, silently, on an element that has not hydrated", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
        actions: { inc: ({ count }) => ({ count: count + 1 }) },
      });
      const el = await ctx.create(counter);
      el.setAttribute("count", "1");

      el.inc();

      assertEquals(el.count, 1);
      assertEquals(el.innerHTML, "");
    });
  });

  describe("attributes drive the component", () => {
    it("updates a config field when its attribute changes from outside", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      const el = await ctx.mount(counter, { count: 1 });

      el.setAttribute("count", "9");

      assertEquals(el.count, 9);
      assertEquals(ctx.text(el, "p"), "9");
    });

    // The guard reflection leans on: `setAttribute` fires the callback whether
    // or not the value differs, so without it every reflected commit re-enters.
    it("does not re-render when an attribute is set to the value it already had", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      const el = await ctx.mount(counter, { count: 1 });
      assertEquals(counter.renders, 1);

      el.setAttribute("count", "1");

      assertEquals(counter.renders, 1);
    });

    // Not "ignored, keeping the old value": the attribute is the config
    // surface, and leaving the component on a value its own attribute
    // contradicts is the one answer that is true of nothing.
    it("falls back to its declared default on an unusable value, reporting", async () => {
      const tags = ctx.component({
        attributes: { tags: { first: "", second: "" } },
        render: ({ tags }) =>
          html`
            <p>[${tags.first}|${tags.second}]</p>
          `,
      });
      const el = await ctx.mount(tags, { tags: { first: "a", second: "b" } });
      ctx.expectReport({
        kind: "invalid-attribute",
        component: tags.tag,
        includes: ['attribute "tags"', "fell back to its declared default"],
      });

      el.setAttribute("tags", "not json");

      assertEquals(ctx.text(el, "p"), "[|]");
    });

    // Removal means what absence meant at hydration, the same way removing
    // `type` from an `<input>` makes it a text input again rather than nothing.
    it("commits the field's default, silently, when the attribute is removed", async () => {
      const label = ctx.component({
        attributes: { label: "" },
        render: ({ label }) =>
          html`
            <p>[${label}]</p>
          `,
      });
      const el = await ctx.mount(label, { label: "hi" });

      el.removeAttribute("label");

      assertEquals(ctx.text(el, "p"), "[]");
    });

    // Fires during the upgrade, once per attribute already present, before
    // `connectedCallback` — so there is no state yet to compare against.
    it("does nothing on an element that has not yet hydrated", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      const el = await ctx.create(counter);

      el.setAttribute("count", "3");
      assertEquals(el.innerHTML, "");

      ctx.attach(el);

      assertEquals(ctx.text(el, "p"), "3");
    });

    // The live/config split, in one pair of fields: `<input value>` states where
    // to start and stops mattering, while a config attribute is the component's
    // own reflected surface and never stops driving it.
    it("drives a live field until the component writes it and no longer, and a config field for as long as it exists", async () => {
      const dial = ctx.component({
        attributes: { rating: Live(0), count: 0 },
        render: ({ rating, count }) =>
          html`
            <p>${rating}:${count}</p><button on-click="bump">+</button>
          `,
        actions: {
          bump: ({ rating, count }) => ({
            rating: rating + 1,
            count: count + 1,
          }),
        },
      });
      const el = await ctx.mount(dial, { rating: 1, count: 1 });

      el.setAttribute("rating", "4");
      el.setAttribute("count", "4");
      assertEquals(el.rating, 4);
      assertEquals(el.count, 4);

      ctx.click(el, "button");
      assertEquals(el.rating, 5);
      assertEquals(el.count, 5);

      el.setAttribute("rating", "9");
      el.setAttribute("count", "9");

      assertEquals(el.rating, 5);
      assertEquals(el.count, 9);
      assertEquals(ctx.text(el, "p"), "5:9");
    });

    // Dirty on assignment, not on change, matching `<input>`'s dirty value flag:
    // ownership is the point, not the delta.
    it("dirties a live field on an assignment of the value it already held", async () => {
      const dial = ctx.component({
        attributes: { rating: Live(0) },
        render: ({ rating }) =>
          html`
            <p>${rating}</p>
          `,
      });
      const el = await ctx.mount(dial, { rating: 1 });

      el.rating = 1;
      el.setAttribute("rating", "9");

      assertEquals(el.rating, 1);
      assertEquals(ctx.text(el, "p"), "1");
    });
  });

  describe("an attribute reflects the value it holds", () => {
    it("writes a changed config field back to its own attribute", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p><button on-click="bump">+</button>
          `,
        actions: { bump: ({ count }) => ({ count: count + 1 }) },
      });
      const el = await ctx.mount(counter, { count: 1 });
      assertEquals(el.getAttribute("count"), "1");

      ctx.click(el, "button");

      assertEquals(el.getAttribute("count"), "2");
    });

    // Through the same rules SSR writes by, or the component could not read
    // back what it just wrote: a declared Boolean is bare presence, `""` rather
    // than `"true"`, and absence rather than `"false"`.
    it("reflects a declared Boolean as bare presence, removing the attribute for false", async () => {
      const panel = ctx.component({
        attributes: { open: false },
        render: ({ open }) =>
          html`
            <p>${open}</p><button on-click="flip">x</button>
          `,
        actions: { flip: ({ open }) => ({ open: !open }) },
      });
      const el = await ctx.mount(panel, { open: true });
      assertEquals(el.getAttribute("open"), "");

      ctx.click(el, "button");
      assertEquals(el.hasAttribute("open"), false);
      assertEquals(el.open, false);

      ctx.click(el, "button");

      assertEquals(el.getAttribute("open"), "");
      assertEquals(el.open, true);
    });

    it("never reflects a live object field either, though an ordinary one is written back as JSON", async () => {
      const editor = ctx.component({
        attributes: { draft: Live({ title: "" }) },
        render: ({ draft }) =>
          html`
            <p>${draft.title}</p><button on-click="rename">x</button>
          `,
        actions: {
          rename: ({ draft }) => ({ draft: { title: draft.title + "!" } }),
        },
      });
      const el = await ctx.mount(editor, { draft: { title: "a" } });

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "a!");
      assertEquals(el.getAttribute("draft"), '{"title":"a"}');

      // And the attribute no longer drives it, the component owning the field
      // from its first write.
      el.setAttribute("draft", '{"title":"z"}');

      assertEquals(ctx.text(el, "p"), "a!");
    });

    it("never reflects a live field, leaving its attribute as the value the author wrote", async () => {
      const dial = ctx.component({
        attributes: { rating: Live(0) },
        render: ({ rating }) =>
          html`
            <p>${rating}</p><button on-click="bump">+</button>
          `,
        actions: { bump: ({ rating }) => ({ rating: rating + 1 }) },
      });
      const el = await ctx.mount(dial, { rating: 1 });

      ctx.click(el, "button");

      assertEquals(el.rating, 2);
      assertEquals(el.getAttribute("rating"), "1");
    });

    it("does not re-enter through its own attribute write", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p><button on-click="bump">+</button>
          `,
        actions: { bump: ({ count }) => ({ count: count + 1 }) },
      });
      const el = await ctx.mount(counter, { count: 1 });

      ctx.click(el, "button");

      assertEquals(
        counter.attributesSeen.map(({ count }) => count),
        [1, 2],
      );
    });

    // Writing an attribute fires `attributeChangedCallback`, which parses it
    // back, so a value whose serialization does not parse to itself would be
    // replaced by its own round trip. `-0` serializes to "0" and reads back as
    // `0`: keep the state, leave the attribute, say so.
    it("leaves a value that cannot survive the round trip alone, rather than letting it be corrupted", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      const el = await ctx.mount(counter, { count: 1 });
      ctx.expectReport({
        kind: "reflection-mismatch",
        component: counter.tag,
        includes: ["does not survive a round trip"],
      });

      el.count = -0;

      assertEquals(Object.is(el.count, -0), true);
      assertEquals(el.getAttribute("count"), "1");
    });

    // An object field is bounded — a fixed set of keys, each a primitive — so
    // it reflects like any other config field rather than being live by
    // structure the way a list would have to be.
    it("writes a changed object field back to its own attribute, as JSON", async () => {
      const profile = ctx.component({
        attributes: { user: { name: "nobody", age: 0 } },
        render: ({ user }) =>
          html`
            <p>${user.name}</p><button on-click="rename">x</button>
          `,
        actions: { rename: ({ user }) => ({ user: { ...user, name: "Ada" } }) },
      });
      const el = await ctx.mount(profile);
      assertEquals(el.getAttribute("user"), '{"name":"nobody","age":0}');

      ctx.click(el, "button");

      assertEquals(el.getAttribute("user"), '{"name":"Ada","age":0}');
      assertEquals(ctx.text(el, "p"), "Ada");
    });

    // Reflection writes the attribute, which fires `attributeChangedCallback`,
    // which reads it back — and an object read back is a fresh object every
    // time. Comparing by reference there would make every reflected object
    // field look changed on arrival, and the loop would never settle.
    it("settles after reflecting an object rather than re-committing its own write", async () => {
      const profile = ctx.component({
        attributes: { user: { name: "" } },
        render: ({ user }) =>
          html`
            <p>${user.name}</p><button on-click="rename">x</button>
          `,
        actions: { rename: () => ({ user: { name: "Ada" } }) },
      });
      const el = await ctx.mount(profile);
      const before = profile.renders;

      ctx.click(el, "button");

      assertEquals(profile.renders - before, 1);
    });

    // Hydration reflects every config key once at the end, not just the changed
    // ones — so an island carries the same attributes however it was rendered,
    // where before this a field left to its default was invisible until something
    // changed it.
    describe("the same attribute surface however the element was rendered", () => {
      it("gives a client-created island the config attributes its call site never mentioned", async () => {
        const box = ctx.component("element-box", {
          attributes: {
            label: "none",
            size: 3,
            open: false,
          },
          render: ({ label, size, open }) =>
            html`
              <p>${label}:${size}:${open}</p>
            `,
        });
        const parent = ctx.component({
          attributes: {},
          render: () =>
            html`
              <w-element-box label="${"hi"}"></w-element-box>
            `,
        });

        assertEquals(
          ctx.ssr(box, { label: "hi" }),
          `<${box.tag} label="hi" size="3"><p>hi:3:false</p></${box.tag}>`,
        );

        await ctx.mountMarkup(`<${parent.tag}></${parent.tag}>`);

        assertEquals(ctx.attributes(q(box.tag)), ["label=hi", "size=3"]);
      });

      // The one attribute the two sides differ on, deliberately: a live field's
      // attribute is the value the *author* wrote, so a call site that omitted
      // it has stated no default and hydration must not invent one. SSR writes
      // one because a server-rendered tag is a complete statement of its props.
      it("leaves a live field's attribute alone rather than inventing one", async () => {
        const note = ctx.component("element-note", {
          attributes: { note: Live("") },
          render: ({ note }) =>
            html`
              <p>[${note}]</p>
            `,
        });
        const parent = ctx.component({
          attributes: {},
          render: () =>
            html`
              <w-element-note></w-element-note>
            `,
        });

        assertEquals(
          ctx.ssr(note),
          `<${note.tag} note=""><p>[]</p></${note.tag}>`,
        );

        await ctx.mountMarkup(`<${parent.tag}></${parent.tag}>`);

        assertEquals(q(note.tag).hasAttribute("note"), false);
        assertEquals(q(note.tag).note, "");
      });

      it("makes a field the call site never mentioned visible in the DOM after hydration", async () => {
        const page = ctx.component({
          attributes: { language: "en" },
          render: ({ language }) =>
            html`
              <p>${language}</p>
            `,
        });

        await ctx.mountMarkup(`<${page.tag}></${page.tag}>`);

        assertEquals(q(page.tag).getAttribute("language"), "en");
        assertEquals(q(page.tag).language, "en");
      });

      it("renders exactly once, without re-entering hydration", async () => {
        const box = ctx.component({
          attributes: { label: "none", open: false },
          render: ({ label }) =>
            html`
              <p>${label}</p>
            `,
        });

        await ctx.mountMarkup(`<${box.tag} open></${box.tag}>`);

        assertEquals(box.renders, 1);
        assertEquals(box.attributesSeen, [{ label: "none", open: true }]);
        assertEquals(q(box.tag).getAttribute("label"), "none");
      });
    });
  });

  // Ownership is chosen at the call site: a literal attribute seeds a child that
  // owns the field from there, while an interpolated one is the parent asserting
  // a value on every render. The hole comparison is against what the parent last
  // passed, so a parent re-rendering with the value it always had would skip the
  // hole entirely and be unable to take it back.
  describe("re-asserting an interpolated prop on a nested island", () => {
    const revealing = (): Definition<{ open: boolean }> => ({
      attributes: { open: false },
      render: ({ open }) =>
        html`
          <p>${open}</p><button on-click="reveal">x</button>
        `,
      actions: { reveal: () => ({ open: true }) },
    });

    it("takes the value back even when the parent's own value has not changed", async () => {
      const child = ctx.component("element-reassert-child", revealing());
      const parent = ctx.component({
        attributes: { open: false, tick: 0 },
        render: ({ open, tick }) =>
          html`
            <span>${tick}</span><w-element-reassert-child
              open="${open}"
            ></w-element-reassert-child><button on-click="bump">t</button>
          `,
        actions: { bump: ({ tick }) => ({ tick: tick + 1 }) },
      });
      const el = await ctx.mount(parent, { tick: 0 });
      const nested = q(child.tag);

      ctx.click(nested, "button");
      assertEquals(nested.open, true);

      ctx.click(el, '[on-click="bump"]');

      assertEquals(nested.open, false);
      assertEquals(ctx.text(nested, "p"), "false");
    });

    // Content matching reuses a list item's nodes without firing any of its
    // holes — which is exactly when a child is most likely to have drifted.
    it("takes it back through a content-matched list item, where nothing else would fire the hole", async () => {
      const child = ctx.component("element-reassert-item", revealing());
      const parent = ctx.component({
        attributes: { open: false, tick: 0 },
        render: ({ open, tick }) =>
          html`
            <span>${tick}</span>${[1].map(
              () =>
                html`
                <w-element-reassert-item
                  open="${open}"
                ></w-element-reassert-item>
              `,
            )}<button on-click="bump">t</button>
          `,
        actions: { bump: ({ tick }) => ({ tick: tick + 1 }) },
      });
      const el = await ctx.mount(parent, { tick: 0 });
      const nested = q(child.tag);

      ctx.click(nested, "button");
      assertEquals(nested.open, true);

      ctx.click(el, '[on-click="bump"]');

      assertEquals(nested.open, false);
    });

    it("leaves the re-assertion a no-op for a parent listening with on-<action>, the pattern for a field both sides can write", async () => {
      const child = ctx.component("element-reassert-heard", revealing());
      const parent = ctx.component({
        attributes: { open: false, tick: 0 },
        render: ({ open, tick }) =>
          html`
            <span>${tick}</span><w-element-reassert-heard
              open="${open}"
              on-reveal="sync"
            ></w-element-reassert-heard><button on-click="bump">t</button>
          `,
        actions: {
          sync: (_attributes, { element }) => ({
            open: (element as unknown as { open: boolean }).open,
          }),
          bump: ({ tick }) => ({ tick: tick + 1 }),
        },
      });
      const el = await ctx.mount(parent, { open: false, tick: 0 });
      const nested = q(child.tag);

      ctx.click(nested, "button");
      assertEquals(nested.open, true);
      assertEquals(el.open, true);

      ctx.click(el, '[on-click="bump"]');

      assertEquals(nested.open, true);
    });
  });
});
