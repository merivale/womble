// The schema: what a declared attribute resolves to from the text somebody
// wrote, what happens when that attribute is unusable, and what `Live` changes
// about both.
//
// A schema is written as the component's default attributes — each declared by
// the value it holds when that attribute is absent — so "the declared type" and
// "the declared default" are one thing here, and most of what this file asserts
// is that they stay one thing on both sides of the wire.
//
// Almost every rule here is a `parity` case, because "the server resolves this
// value" and "the browser resolves this value" are two halves of one claim
// rather than two rules — and a rule that held on one side only would be the
// mismatch the whole library exists to prevent.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html, Live, type Schema } from "womble";
import {
  defaultValueFor,
  isBooleanField,
  isLiveField,
  parseValue,
  sameValue,
  serializeValue,
  validateAttributes,
} from "womble/internal";
import { q } from "womble/testing";
import { counting, showing, shown } from "./lib/components.ts";
import { harness } from "./lib/harness.ts";
import { parity } from "./lib/parity.ts";

// Every case renders its resolved attributes the same way, so a case states
// the values it expects them to resolve to rather than inventing a
// component's worth of markup to carry them.
describe("attributes", () => {
  const ctx = harness();

  describe("a component that declares none", () => {
    // `attributes` is optional, and a component with no state of its own —
    // a wrapper, a layout, something that only projects children — omits it
    // rather than writing `attributes: {}`.
    parity(ctx, "renders with the key left off entirely", {
      component: () => ({
        render: () =>
          html`
            <p>nothing to declare</p>
          `,
      }),
      expect: { markup: "<p>nothing to declare</p>" },
    });

    it("observes no attributes, so writing one changes nothing", async () => {
      const plain = ctx.component({
        render: () =>
          html`
            <p>fixed</p>
          `,
      });
      const el = await ctx.mount(plain);

      el.setAttribute("count", "3");

      assertEquals(plain.renders, 1);
      assertEquals(ctx.text(el, "p"), "fixed");
    });
  });

  describe("reading a field from its attribute", () => {
    parity(
      ctx,
      "resolves a missing attribute to the value the schema declared, silently",
      {
        component: showing({
          name: "untitled",
          count: 20,
          open: false,
          user: { name: "nobody", age: 0 },
        }),
        expect: {
          markup:
            'name="untitled" count=20 open=false user={"name":"nobody","age":0}',
        },
      },
    );

    parity(ctx, "parses a present, valid attribute, whatever the field", {
      component: showing({
        name: "",
        count: 0,
        open: false,
        user: { name: "", age: 0 },
      }),
      attributes: {
        name: "Ada",
        count: "5",
        open: null,
        user: '{"name":"Ada","age":30}',
      },
      expect: {
        markup: 'name="Ada" count=5 open=true user={"name":"Ada","age":30}',
      },
    });

    // The zero is only the default because the schema wrote it. A field
    // declaring something else falls back to that instead — the whole reason
    // there is no separate wrapper for it any more.
    parity(ctx, "falls back to a non-zero default just as readily", {
      component: showing({ locale: "en", size: 20 }),
      attributes: { size: "notanumber" },
      expect: {
        markup: 'locale="en" size=20',
        reports: [{ kind: "invalid-attribute", includes: ["size"] }],
      },
    });

    parity(ctx, "resolves an unusable number to the default, and reports", {
      component: showing({ count: 0 }),
      attributes: { count: "notanumber" },
      expect: {
        markup: "count=0",
        reports: [{ kind: "invalid-attribute", includes: ["count"] }],
      },
    });

    parity(
      ctx,
      "resolves an object attribute that isn't JSON to its declared value, reporting that it could not be parsed",
      {
        component: showing({ user: { name: "", age: 0 } }),
        attributes: { user: "not json" },
        expect: {
          markup: 'user={"name":"","age":0}',
          reports: [
            {
              kind: "invalid-attribute",
              includes: ["user", "could not be parsed"],
            },
          ],
        },
      },
    );

    parity(
      ctx,
      "resolves well-formed JSON that isn't an object to its declared value, and reports",
      {
        component: showing({ user: { name: "", age: 0 } }),
        attributes: { user: '["a","b"]' },
        expect: {
          markup: 'user={"name":"","age":0}',
          reports: [{ kind: "invalid-attribute", includes: ["user"] }],
        },
      },
    );

    parity(ctx, "recurses through an object inside an object", {
      component: showing({
        profile: { user: { name: "" }, locale: "en" },
      }),
      attributes: { profile: '{"user":{"name":"Ada"},"locale":"fr"}' },
      expect: { markup: 'profile={"user":{"name":"Ada"},"locale":"fr"}' },
    });

    // A key the schema doesn't name has no round trip to survive, so it is
    // dropped at the boundary rather than carried into state and lost later.
    parity(ctx, "keeps only the keys its own declaration names", {
      component: showing({ user: { name: "" } }),
      attributes: { user: '{"name":"Ada","extra":1}' },
      expect: { markup: 'user={"name":"Ada"}' },
    });

    parity(ctx, "reports two unusable attributes as one entry naming both", {
      component: showing({ count: 0, user: { name: "" } }),
      attributes: { count: "notanumber", user: "not json" },
      expect: {
        markup: 'count=0 user={"name":""}',
        reports: [{ kind: "invalid-attribute", includes: ["count", "user"] }],
      },
    });
  });

  // An attribute is one value, so half of one is not a better answer than the
  // default — even now that every nested key has a default of its own to fall
  // back to.
  describe("resolving the whole field, not the part that failed", () => {
    parity(
      ctx,
      "falls back whole on an object missing a key, rather than filling that key in",
      {
        component: showing({ user: { name: "nobody", age: 7 } }),
        attributes: { user: '{"name":"Ada"}' },
        expect: {
          markup: 'user={"name":"nobody","age":7}',
          reports: [{ kind: "invalid-attribute", includes: ["user.age"] }],
        },
      },
    );

    parity(
      ctx,
      "falls back whole on an object whose nested value is the wrong type",
      {
        component: showing({ user: { name: "", age: 0 } }),
        attributes: { user: '{"name":"Ada","age":"old"}' },
        expect: {
          markup: 'user={"name":"","age":0}',
          reports: [{ kind: "invalid-attribute", includes: ["user.age"] }],
        },
      },
    );
  });

  describe("what a fallback costs", () => {
    it("stays interactive, rather than degrading to inert server markup", async () => {
      const counter = ctx.component(counting());
      ctx.expectReport({ kind: "invalid-attribute", component: counter.tag });
      await ctx.mountMarkup(
        `<${counter.tag} count="notanumber"></${counter.tag}>`,
      );
      const el = q(counter.tag);

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "1");
    });

    it("commits over a defaulted object, whose keys carry their own declared values", async () => {
      const profile = ctx.component({
        attributes: { user: { name: "nobody", age: 7 }, count: 0 },
        render: ({ user, count }) =>
          html`
            <p>${user.name}:${user.age}:${count}</p><button on-click="inc">
              +
            </button>
          `,
        actions: { inc: ({ count }) => ({ count: count + 1 }) },
      });
      const el = await ctx.mount(profile);

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "nobody:7:1");
    });

    it("costs the component that failed, not the valid one beside it", () => {
      const good = ctx.component(shown({ count: 0 }));
      const bad = ctx.component(shown({ count: 0 }));
      ctx.expectReport({ kind: "invalid-attribute", component: bad.tag });

      const markup = ctx.raw(
        `<${good.tag} count="1"></${good.tag}>` +
          `<${bad.tag} count="notanumber"></${bad.tag}>`,
      );

      assertEquals(
        markup,
        `<${good.tag} count="1">count=1</${good.tag}>` +
          `<${bad.tag} count="0">count=0</${bad.tag}>`,
      );
    });
  });

  // HTML's boolean attributes are presence-based: `<details open="false">` is
  // open, and the only way to close it is to remove the attribute. A boolean
  // field is one of those, so an island's `open` isn't the one flag on the page
  // that works differently.
  describe("boolean fields are boolean attributes", () => {
    parity(
      ctx,
      "reads any present value as true — valueless, the text 'false', anything else",
      {
        component: showing({ bare: false, denied: false, other: false }),
        attributes: { bare: null, denied: "false", other: "anything" },
        expect: { markup: "bare=true denied=true other=true" },
      },
    );

    parity(ctx, "reads an absent attribute as false, not as a missing field", {
      component: showing({ open: false }),
      expect: { markup: "open=false" },
    });

    parity(ctx, "keeps presence semantics under Live", {
      component: showing({ plain: false, live: Live(false) }),
      attributes: { plain: null, live: null },
      expect: { markup: "plain=true live=true" },
    });

    // Only a *top-level* boolean is a boolean attribute. One nested inside an
    // object travels as JSON, where true and false are both ordinary values —
    // which is why the rule below doesn't reach it.
    parity(ctx, "carries a nested boolean as JSON, false and all", {
      component: showing({ flags: { on: true, off: false } }),
      attributes: { flags: '{"on":false,"off":true}' },
      expect: { markup: 'flags={"on":false,"off":true}' },
    });
  });

  // Reading a field is where `Live` changes nothing: it parses, serializes and
  // validates as the value underneath. What it does change — reflection,
  // attribute observation and the dirty flag — is the element surface's
  // chapter.
  describe("Live fields", () => {
    parity(ctx, "resolves from its attribute exactly as the value inside it", {
      component: showing({ count: Live(0), name: Live("x") }),
      attributes: { count: "5" },
      expect: { markup: 'count=5 name="x"' },
    });

    parity(ctx, "reports an unusable value exactly as the value inside it", {
      component: showing({ count: Live(0) }),
      attributes: { count: "notanumber" },
      expect: {
        markup: "count=0",
        reports: [{ kind: "invalid-attribute", includes: ["count"] }],
      },
    });

    parity(ctx, "carries its own declared default like any other field", {
      component: showing({ name: Live("x") }),
      expect: { markup: 'name="x"' },
    });

    parity(
      ctx,
      "resolves an object inside one key by key, as an object field",
      {
        component: showing({ draft: Live({ title: "", pinned: false }) }),
        attributes: { draft: '{"title":"a","pinned":true}' },
        expect: { markup: 'draft={"title":"a","pinned":true}' },
      },
    );

    parity(
      ctx,
      "falls back whole on an object inside one, keeping every declared key",
      {
        component: showing({ draft: Live({ title: "untitled" }) }),
        attributes: { draft: "not json" },
        expect: {
          markup: 'draft={"title":"untitled"}',
          reports: [{ kind: "invalid-attribute", includes: ["draft"] }],
        },
      },
    );

    // The bug the LIVE symbol exists to prevent: the shape check is structural,
    // so an untagged wrapper would be walked as a one-key object and "hi" would
    // fail to parse as JSON.
    parity(
      ctx,
      "Live() around a primitive is that field, not a one-key shape",
      {
        component: showing({ name: Live("") }),
        attributes: { name: "hi" },
        expect: { markup: 'name="hi"' },
      },
    );
  });

  // The mistakes a schema can make that no attribute can reach, each reported
  // once at `define()` time rather than left to surface as a puzzling value
  // later. Reported on both substrates, since every one is an authoring mistake
  // in the definition rather than a fact about the page.
  describe("a schema that declares something an attribute can't carry", () => {
    // Registered but never rendered: the claim is that the report lands at
    // `define()` time, and rendering a component whose schema is already known
    // to be broken would only add the knock-on failures downstream of it.
    const rejects = (
      what: string,
      attributes: Record<string, unknown>,
      includes: string[],
    ) =>
      it(`reports ${what}`, () => {
        const bad = ctx.component({
          attributes: attributes as Schema,
          render: () =>
            html`
              <p>x</p>
            `,
        });
        ctx.expectReport({
          kind: "invalid-schema",
          component: bad.tag,
          includes,
        });
        ctx.raw("");
      });

    rejects("an array field", { tags: ["a"] }, ['"tags"', "array"]);
    rejects("an array nested in an object", { profile: { tags: ["a"] } }, [
      '"profile.tags"',
      "array",
    ]);
    rejects("a boolean defaulting to true", { open: true }, [
      '"open"',
      "boolean defaulting to true",
    ]);
    rejects("a Live() inside an object", { user: { name: Live("") } }, [
      '"user.name"',
      "only a whole field can be live",
    ]);
    rejects("a null field", { user: null }, ['"user"', "null"]);
    rejects("a function field", { onpick: () => {} }, ['"onpick"', "function"]);
    rejects("a non-finite number", { size: Infinity }, ['"size"', "Infinity"]);

    // `Live()` is no escape from the boolean rule. A live field's attribute is
    // only its seed, but the seed is an attribute like any other and can only
    // be present or absent — so a call site writing `false` emits nothing,
    // which reads back as the declared default. The value would be unreachable
    // from markup on both substrates, silently, which is worse than the config
    // case rather than better.
    rejects("a live boolean defaulting to true", { shown: Live(true) }, [
      '"shown"',
      "boolean defaulting to true",
      "as true of a live field's seed",
    ]);

    // The report is the whole remedy: registration carries on, because refusing
    // it would take down a page over one bad field. What that leaves the field
    // itself doing is worth pinning, since it is what an author sees next.
    it("registers the component regardless, leaving the field falling back on every read", async () => {
      const listing = ctx.component({
        attributes: { tags: ["a", "b"] } as unknown as Schema,
        render: (values) =>
          html`
            <p>${JSON.stringify(values.tags)}</p>
          `,
      });
      ctx.expectReport({ kind: "invalid-schema", component: listing.tag });
      ctx.expectReport({
        kind: "invalid-attribute",
        component: listing.tag,
        includes: ["expected array", "could not be parsed"],
      });
      ctx.expectReport({
        kind: "reflection-mismatch",
        component: listing.tag,
        includes: ['"tags"', '["a","b"]', '("a,b")'],
      });

      const el = await ctx.mount(listing);

      assertEquals(ctx.text(el, "p"), '["a","b"]');
    });
  });

  // The suite's one licence to import `src/types.ts`, for the handful of rules
  // that no attribute can reach: what a schema function answers when it is
  // asked directly.
  describe("the schema functions directly", () => {
    it("resolves a field to the value its schema declared", () => {
      assertEquals(defaultValueFor(""), "");
      assertEquals(defaultValueFor(0), 0);
      assertEquals(defaultValueFor(false), false);
      assertEquals(defaultValueFor("x"), "x");
      assertEquals(defaultValueFor(20), 20);
      assertEquals(defaultValueFor(Live(false)), false);
      assertEquals(defaultValueFor({ a: "x", b: { c: 1 } }), {
        a: "x",
        b: { c: 1 },
      });
    });

    // The schema object outlives every instance reading from it, so a default
    // handed out by reference would be one object shared by every component
    // that declared it.
    it("clones an object default rather than handing out the schema's own", () => {
      const field = { a: { b: 1 } };
      const first = defaultValueFor(field) as { a: { b: number } };
      const second = defaultValueFor(field) as { a: { b: number } };

      first.a.b = 99;

      assertEquals(second.a.b, 1);
      assertEquals(field.a.b, 1);
    });

    it("parses a missing raw value to undefined, except for a boolean", () => {
      assertEquals(parseValue("", null), undefined);
      assertEquals(parseValue("", undefined), undefined);
      assertEquals(parseValue(0, null), undefined);
      assertEquals(parseValue(true, null), false);
      assertEquals(parseValue(false, ""), true);
    });

    it("reports every missing key of an object attribute, with reason 'missing'", () => {
      assertEquals(validateAttributes({ name: "", age: 0 }, { name: "Ada" }), {
        valid: false,
        errors: [
          {
            key: "age",
            expected: "number",
            received: undefined,
            reason: "missing",
          },
        ],
      });
    });

    // Nothing is optional any more: a field always has a declared default, so
    // `undefined` is never a value one can hold, at the top level or nested.
    it("treats undefined as missing everywhere, not as valid", () => {
      assertEquals(validateAttributes({ isopen: false }, {}), {
        valid: false,
        errors: [
          {
            key: "isopen",
            expected: "boolean",
            received: undefined,
            reason: "missing",
          },
        ],
      });
      assertEquals(
        validateAttributes(
          { user: { name: "", nickname: "" } },
          { user: { name: "Ada" } },
        ).valid,
        false,
      );
    });

    it("rejects a present but wrongly-typed field", () => {
      assertEquals(validateAttributes({ isopen: false }, { isopen: "yes" }), {
        valid: false,
        errors: [
          {
            key: "isopen",
            expected: "boolean",
            received: "yes",
            reason: "type-mismatch",
          },
        ],
      });
    });

    it("rejects NaN, which is a number by typeof and by nothing else", () => {
      assertEquals(validateAttributes({ size: 0 }, { size: NaN }).valid, false);
    });

    // The old rule was "arrays and objects are always live, wrapper or not".
    // With arrays gone and objects reflecting like anything else, nothing is
    // live now except what says so.
    it("counts nothing as live but a Live() wrapper", () => {
      assertEquals(isLiveField(""), false);
      assertEquals(isLiveField(0), false);
      assertEquals(isLiveField(false), false);
      assertEquals(isLiveField({ name: "" }), false);
      assertEquals(isLiveField(Live(false)), true);
      assertEquals(isLiveField(Live({ name: "" })), true);
    });

    it("recognises a boolean field through a Live() wrapper, and nothing else", () => {
      assertEquals(isBooleanField(false), true);
      assertEquals(isBooleanField(true), true);
      assertEquals(isBooleanField(Live(false)), true);
      assertEquals(isBooleanField(""), false);
      assertEquals(isBooleanField(0), false);
      assertEquals(isBooleanField({ open: false }), false);
    });

    // So that the same state serializes to the same text whichever way an
    // action happened to build it: the server's markup and the browser's
    // reflection of it are then byte-identical.
    it("serializes an object in the schema's key order, not the value's", () => {
      const field = { name: "", age: 0 };

      assertEquals(
        serializeValue(field, { age: 30, name: "Ada" }),
        '{"name":"Ada","age":30}',
      );
    });

    it("compares values structurally, with Object.is at the leaves", () => {
      assertEquals(sameValue({ a: 1 }, { a: 1 }), true);
      assertEquals(sameValue({ a: { b: 1 } }, { a: { b: 1 } }), true);
      assertEquals(sameValue({ a: 1 }, { a: 2 }), false);
      assertEquals(sameValue({ a: 1 }, { a: 1, b: 2 }), false);
      assertEquals(sameValue({ a: 1, b: 2 }, { a: 1 }), false);
      // The case the reflection round trip exists to catch.
      assertEquals(sameValue(-0, 0), false);
      assertEquals(sameValue({ a: -0 }, { a: 0 }), false);
    });
  });
});
