// How a value travels from a call site to a component: what a hole in an
// attribute position is serialized to, which attributes appear and disappear,
// what a property binding writes instead, and what becomes of an attribute that
// isn't a declared prop at all.
//
// Nearly every rule is asserted on both substrates, because the wire format is
// the one thing the two sides cannot be allowed to disagree about: the server
// writes these attributes into markup, and a client-side parent's own render
// has to write the same ones. The server half is `ctx.ssr`, which puts its
// props through real attribute holes; the client half is a parent mounted from
// hand-written markup, so the child's tag is built in the browser and nowhere
// else.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { type Definition, html } from "womble";
import { q, qa } from "womble/testing";
import { showing, shown } from "./lib/components.ts";
import { harness } from "./lib/harness.ts";
import { parity, wire } from "./lib/parity.ts";

// A component that renders its own resolved attributes, so a case can say what
// arrived on the far side rather than inventing markup to carry it.
describe("wire format", () => {
  const ctx = harness();

  describe("a hole that is a whole attribute value", () => {
    wire(
      ctx,
      "serializes by the receiving island's declared prop type, JSON included, with no call-site stringify",
      {
        island: {
          name: "wire-typed",
          definition: showing({
            name: "",
            count: 0,
            user: { name: "", age: 0 },
          }),
        },
        call: () =>
          html`
            <w-wire-typed
              name="${"Ada"}"
              count="${5}"
              user="${{ name: "Ada", age: 30 }}"
            ></w-wire-typed>
          `,
        expect: {
          attributes: ["count=5", "name=Ada", 'user={"name":"Ada","age":30}'],
          markup: 'name="Ada" count=5 user={"name":"Ada","age":30}',
          served:
            `<w-wire-typed name="Ada" count="5" ` +
            `user="{&quot;name&quot;:&quot;Ada&quot;,&quot;age&quot;:30}">` +
            `name="Ada" count=5 user={"name":"Ada","age":30}</w-wire-typed>`,
        },
      },
    );

    wire(
      ctx,
      "joins an array as text on a tag that isn't a registered island",
      {
        call: () =>
          html`
            <some-other-thing tags="${["a", "b"]}"></some-other-thing>
          `,
        expect: {
          on: "some-other-thing",
          attributes: ["tags=a, b"],
          served: `<some-other-thing tags="a, b"></some-other-thing>`,
        },
      },
    );

    wire(
      ctx,
      "serializes a non-object written into an object prop as its own JSON, which the island then rejects",
      {
        island: {
          name: "wire-mistyped",
          definition: showing({ user: { name: "" } }),
        },
        call: () =>
          html`
            <w-wire-mistyped user="${42}"></w-wire-mistyped>
          `,
        expect: {
          attributes: ['user={"name":""}'],
          markup: 'user={"name":""}',
          served:
            `<w-wire-mistyped user="{&quot;name&quot;:&quot;&quot;}">` +
            `user={"name":""}</w-wire-mistyped>`,
          reports: [
            {
              kind: "invalid-attribute",
              component: "w-wire-mistyped",
            },
          ],
        },
      },
    );

    wire(
      ctx,
      "serializes whichever quote character the call site wrote the attribute with",
      {
        island: {
          name: "wire-quoting",
          definition: showing({ user: { name: "" } }),
        },
        // deno-fmt-ignore — the single quotes are the point of this case
        call: () =>
          html`<w-wire-quoting user='${{ name: "Ada" }}'></w-wire-quoting>`,
        expect: {
          attributes: ['user={"name":"Ada"}'],
          markup: 'user={"name":"Ada"}',
          served:
            `<w-wire-quoting user="{&quot;name&quot;:&quot;Ada&quot;}">` +
            `user={"name":"Ada"}</w-wire-quoting>`,
        },
      },
    );

    // A JSON blob can't be spliced into part of a string, so every segment of a
    // partial value takes the plain text path, leaving text no island can read
    // back rather than a half-serialized value that looks like one.
    wire(
      ctx,
      "never auto-serializes a partial hole, even when the joined result would be valid JSON",
      {
        island: {
          name: "wire-partial",
          definition: showing({ user: { name: "" } }),
        },
        call: () =>
          html`
            <w-wire-partial user="${{ name: "Ada" }}${""}"></w-wire-partial>
          `,
        expect: {
          attributes: ['user={"name":""}'],
          markup: 'user={"name":""}',
          served:
            `<w-wire-partial user="{&quot;name&quot;:&quot;&quot;}">` +
            `user={"name":""}</w-wire-partial>`,
          reports: [{ kind: "invalid-attribute", component: "w-wire-partial" }],
        },
      },
    );
  });

  // Presence alone means true for a boolean attribute, so a hole that is one's
  // whole value can't just be escaped like an ordinary value: the entire
  // `name="..."` has to appear or disappear.
  describe("boolean attributes appear or disappear", () => {
    it("renders as bare presence, or not at all, and is set and removed on a re-render", async () => {
      const box = ctx.component({
        attributes: { on: false },
        render: ({ on }) =>
          html`
            <input type="checkbox" checked="${on}" />
          `,
      });

      assertEquals(
        ctx.ssr(box, { on: true }),
        `<${box.tag} on><input type="checkbox" checked /></${box.tag}>`,
      );
      assertEquals(
        ctx.ssr(box, { on: false }),
        `<${box.tag}><input type="checkbox" /></${box.tag}>`,
      );

      const el = await ctx.mount(box, { on: true });
      assertEquals(q("input").hasAttribute("checked"), true);

      el.on = false;

      assertEquals(q("input").hasAttribute("checked"), false);
    });

    it("treats null as falsy, consistent with null rendering nothing elsewhere", () => {
      assertEquals(
        String(html`
          <input type="checkbox" checked="${null}" />
        `),
        `<input type="checkbox" />`,
      );
    });

    it("applies to every name on HTML's own list, and to no name that isn't on it", () => {
      assertEquals(
        String(html`
          <option selected="${true}">x</option><button disabled="${false}">
            y
          </button><input data-checked="${true}" />
        `),
        `<option selected>x</option><button>y</button><input data-checked="true" />`,
      );
    });

    wire(
      ctx,
      "decides an island's own prop by its declared type rather than its name",
      {
        island: {
          name: "wire-flag",
          definition: showing({ checked: false, disabled: "" }),
        },
        call: () =>
          html`
            <w-wire-flag
              checked="${true}"
              disabled="${"soon"}"
            ></w-wire-flag>
          `,
        expect: {
          attributes: ["checked=", "disabled=soon"],
          markup: 'checked=true disabled="soon"',
          served:
            `<w-wire-flag checked disabled="soon">` +
            `checked=true disabled="soon"</w-wire-flag>`,
        },
      },
    );

    it("sets and removes that prop's attribute as the parent re-renders", async () => {
      const child = ctx.component(
        "wire-flag-live",
        showing({ checked: false })(),
      );
      const parent = ctx.component({
        attributes: { on: false },
        render: ({ on }) =>
          html`
            <w-wire-flag-live checked="${on}"></w-wire-flag-live><button
              on-click="flip"
            >
              x
            </button>
          `,
        actions: { flip: ({ on }) => ({ on: !on }) },
      });

      await ctx.mountMarkup(`<${parent.tag}></${parent.tag}>`);
      const el = q(child.tag);
      assertEquals(el.hasAttribute("checked"), false);
      assertEquals(ctx.text(el), "checked=false");

      ctx.click(q(parent.tag), "button");

      assertEquals(el.getAttribute("checked"), "");
      assertEquals(ctx.text(el), "checked=true");
    });

    // The honest reading of `checked=`/`selected=`: the attribute is the
    // element's *default* — what a form reset restores, and what the live
    // property reads until script or a user has written to it — never its live
    // state. `.checked=` is the binding for that half.
    it("moves a checkbox's checked attribute on every re-render, and never its dirtied live property", async () => {
      const box = ctx.component({
        attributes: { on: false },
        render: ({ on }) =>
          html`
            <input type="checkbox" checked="${on}" /><button on-click="flip">
              x
            </button>
          `,
        actions: { flip: ({ on }) => ({ on: !on }) },
      });
      const el = await ctx.mount(box, { on: true });
      const input = q("input");
      assertEquals(input.hasAttribute("checked"), true);
      assertEquals(input.defaultChecked, true);

      ctx.click(el, "button");
      assertEquals(input.hasAttribute("checked"), false);
      assertEquals(input.defaultChecked, false);

      // HTML's dirty checkedness flag is set by any script write, not just a
      // differing one — this is the user checking the box.
      input.checked = false;
      ctx.click(el, "button");

      assertEquals(input.hasAttribute("checked"), true);
      assertEquals(input.defaultChecked, true);
      assertEquals(input.checked, false);
    });

    it("moves an <option>'s selected attribute the same way, and never its dirtied live property", async () => {
      const picker = ctx.component({
        attributes: { picked: false },
        // `multiple`, or a select with no selected option would silently
        // re-select one and mask the dirty flag below.
        render: ({ picked }) =>
          html`
            <select multiple>
              <option selected="${picked}" value="x">x</option>
            </select><button on-click="flip">t</button>
          `,
        actions: { flip: ({ picked }) => ({ picked: !picked }) },
      });
      const el = await ctx.mount(picker, { picked: true });
      const option = q("option");
      assertEquals(option.hasAttribute("selected"), true);
      assertEquals(option.defaultSelected, true);

      ctx.click(el, "button");
      assertEquals(option.hasAttribute("selected"), false);
      assertEquals(option.defaultSelected, false);

      option.selected = false;
      ctx.click(el, "button");

      assertEquals(option.hasAttribute("selected"), true);
      assertEquals(option.defaultSelected, true);
      assertEquals(option.selected, false);
    });

    it("toggles one with no separate live property at all, where the attribute is the whole story", async () => {
      const field = ctx.component({
        attributes: { off: false },
        render: ({ off }) =>
          html`
            <input disabled="${off}" /><button on-click="flip">x</button>
          `,
        actions: { flip: ({ off }) => ({ off: !off }) },
      });
      const el = await ctx.mount(field, { off: true });
      assertEquals(q("input").disabled, true);

      ctx.click(el, "button");

      assertEquals(q("input").disabled, false);
    });
  });

  // `.prop="${x}"` binds the element's *live* DOM property, which only exists
  // in a browser. What the server can express is the initial value, and only
  // where HTML gives that property a same-named reflecting attribute.
  describe("property bindings", () => {
    it("renders as the attribute it reflects: .value and .checked on an input, .selected on an option", () => {
      assertEquals(
        String(html`
          <input .value="${"hello"}" /><input .checked="${true}" /><input
            .checked="${false}"
          /><option .selected="${true}">x</option>
        `),
        `<input value="hello" /><input checked /><input /><option selected>x</option>`,
      );
    });

    it("escapes a bound value like any other attribute hole, and renders null as an empty attribute", () => {
      assertEquals(
        String(html`
          <input .value="${'a"b&c'}" /><input .value="${null}" />
        `),
        `<input value="a&quot;b&amp;c" /><input value="" />`,
      );
    });

    // Per element, not per property: a <textarea>'s default is its text
    // content and a <select> has no value attribute at all, so there is
    // nothing faithful to render for either.
    it("renders nothing for a property with no reflecting attribute, rather than inventing one", () => {
      assertEquals(
        String(html`
          <select .value="${"a"}"></select><textarea .value="${"b"}"></textarea>
          <div .scrollTop="${40}">x</div>
        `),
        `<select></select><textarea></textarea><div>x</div>`,
      );
    });

    it("leaves the same attribute bound the ordinary way alone, since the dot is what opts in", () => {
      assertEquals(
        String(html`
          <input value="${"default"}" />
        `),
        `<input value="default" />`,
      );
    });

    // The seed is already there and already agrees, so an implementation that
    // writes a property only where it differs from the served markup skips this
    // one — and `option.selected` is a property the attribute stops governing
    // the moment anything touches it, so nothing else puts it right afterwards.
    // Hydration has to apply a binding it finds already satisfied.
    it("applies a bound property at hydration even where the seeded attribute already agrees", async () => {
      const picker = ctx.component({
        attributes: { size: "" },
        render: ({ size }) =>
          html`
            <select>
              ${["small", "medium", "large"].map(
                (option) =>
                  html`
                  <option value="${option}" .selected="${option === size}">
                    ${option}
                  </option>
                `,
              )}
            </select>
          `,
      });
      const el = await ctx.mount(picker, { size: "medium" });

      assertEquals(ctx.node(el, 'option[value="medium"]').selected, true);
      assertEquals(ctx.node(el, 'option[value="small"]').selected, false);
    });

    it("writes the live property on every render, and the attribute once as its seed", async () => {
      const field = ctx.component({
        attributes: { text: "" },
        render: ({ text }) =>
          html`
            <input .value="${text}" /><button on-click="shout">x</button>
          `,
        actions: { shout: ({ text }) => ({ text: text.toUpperCase() }) },
      });
      const el = await ctx.mount(field, { text: "hi" });
      const input = q("input");
      assertEquals(input.value, "hi");
      assertEquals(input.getAttribute("value"), "hi");

      ctx.click(el, "button");

      assertEquals(input.value, "HI");
      assertEquals(input.getAttribute("value"), "hi");
    });

    it("seeds a boolean reflecting attribute by presence, and leaves it there as the property moves", async () => {
      const box = ctx.component({
        attributes: { on: false },
        render: ({ on }) =>
          html`
            <input type="checkbox" .checked="${on}" /><button on-click="flip">
              x
            </button>
          `,
        actions: { flip: ({ on }) => ({ on: !on }) },
      });
      const el = await ctx.mount(box, { on: true });
      const input = q("input");
      assertEquals(input.checked, true);
      assertEquals(input.hasAttribute("checked"), true);

      ctx.click(el, "button");

      assertEquals(input.checked, false);
      assertEquals(input.hasAttribute("checked"), true);
    });

    it('seeds a null binding\'s attribute as empty rather than as "null"', async () => {
      const field = ctx.component({
        attributes: {},
        render: () =>
          html`
            <input .value="${null}" />
          `,
      });
      await ctx.mount(field);

      assertEquals(q("input").getAttribute("value"), "");
    });

    it("assigns a property with no reflecting attribute without inventing one", async () => {
      const field = ctx.component({
        attributes: { text: "" },
        render: ({ text }) =>
          html`
            <textarea .value="${text}"></textarea>
          `,
      });
      await ctx.mount(field, { text: "body" });

      assertEquals(q("textarea").value, "body");
      assertEquals(q("textarea").hasAttribute("value"), false);
    });

    it("removes the .prop marker attribute on its first write, in a list item as much as anywhere", async () => {
      const list = ctx.component({
        attributes: { names: "" },
        render: ({ names }) =>
          html`
            <ul>${names.split(",").map(
              (name) =>
                html`
                <li><input .value="${name}" /></li>
              `,
            )}</ul>
          `,
      });
      await ctx.mount(list, { names: "a,b" });

      assertEquals(
        qa("input").map((input) => input.value),
        ["a", "b"],
      );
      assertEquals(
        qa("input").some((input) => input.hasAttribute(".value")),
        false,
      );
    });

    it("leaves the attribute and text holes beside it rendering their own values", async () => {
      const field = ctx.component({
        attributes: { text: "", label: "", cls: "" },
        render: ({ text, label, cls }) =>
          html`
            <input .value="${text}" class="${cls}" /><p>${label}</p>
          `,
      });
      const el = await ctx.mount(field, { text: "v", label: "L", cls: "c" });

      assertEquals(q("input").value, "v");
      assertEquals(q("input").getAttribute("class"), "c");
      assertEquals(ctx.text(el, "p"), "L");
    });

    // An island's attributes *are* its wire format, one per declared prop, so
    // the "does this property reflect?" question is a guaranteed yes for one of
    // its own — and the client's seed has to land on the still-detached
    // fragment, before the child upgrades and reads its own attributes, or the
    // child hydrates with the prop simply missing.
    wire(
      ctx,
      "renders an island's own prop exactly as the plain attribute would, serialization and all",
      {
        island: {
          name: "wire-bound",
          definition: showing({ count: 0, user: { name: "" }, open: false }),
        },
        call: () =>
          html`
            <w-wire-bound
              .count="${7}"
              .user="${{ name: "Ada" }}"
              .open="${false}"
            ></w-wire-bound>
          `,
        expect: {
          attributes: ["count=7", 'user={"name":"Ada"}'],
          markup: 'count=7 user={"name":"Ada"} open=false',
          served:
            `<w-wire-bound count="7" user="{&quot;name&quot;:&quot;Ada&quot;}">` +
            `count=7 user={"name":"Ada"} open=false</w-wire-bound>`,
        },
      },
    );

    // A property isn't necessarily a string, so there is nothing to join a
    // partial binding into. The dotted attribute lands in the output as
    // authored, where it is at least visible, and the mistake is reported.
    it("reports a partial binding, leaving it as an ordinary dotted attribute", () => {
      ctx.expectReport({
        kind: "invalid-template",
        component: null,
        includes: [
          `property binding ".value" is written with a partial value`,
          "write the whole value as one hole",
        ],
      });

      assertEquals(
        String(html`
          <input .value="a${"b"}" />
        `),
        `<input .value="ab" />`,
      );
    });

    it("reports one written with several holes once, not once per hole", () => {
      ctx.expectReport({
        kind: "invalid-template",
        component: null,
        includes: [`property binding ".value"`],
      });

      assertEquals(
        String(html`
          <input .value="${"a"}-${"b"}" />
        `),
        `<input .value="a-b" />`,
      );
    });

    // Why that is survivable: the island still expands, so the page renders and
    // hydrates, and the prop the dotted name failed to supply takes its default
    // like any attribute nobody wrote.
    it("still expands an island tag carrying an unrewritable one, defaulting the prop it didn't supply", () => {
      const child = ctx.component("wire-unbound", shown({ count: 0 }));
      const host = ctx.component({
        attributes: {},
        render: () =>
          html`
            <w-wire-unbound .count="a${"b"}"></w-wire-unbound>
          `,
      });
      ctx.expectReport({
        kind: "invalid-template",
        component: host.tag,
        includes: [`property binding ".count"`],
      });

      assertEquals(
        ctx.ssr(host),
        `<${host.tag}><${child.tag} count="0">count=0</${child.tag}></${host.tag}>`,
      );
    });
  });

  describe("attributes that aren't props", () => {
    it("stays on the island's tag through expansion, hydration and the parent's re-renders", async () => {
      const child = ctx.component("wire-passthrough", shown({ count: 0 }));
      const parent = ctx.component({
        attributes: { tick: 0 },
        render: ({ tick }) =>
          html`
            <w-wire-passthrough
              count="${tick}"
              class="keepme"
              id="here"
              data-x="y"
            ></w-wire-passthrough><button on-click="bump">t</button>
          `,
        actions: { bump: ({ tick }) => ({ tick: tick + 1 }) },
      });

      assertEquals(
        ctx.raw(
          `<${child.tag} count="1" class="keepme" id="here" data-x="y"></${child.tag}>`,
        ),
        `<${child.tag} count="1" class="keepme" id="here" data-x="y">count=1</${child.tag}>`,
      );

      await ctx.mountMarkup(`<${parent.tag} tick="1"></${parent.tag}>`);
      const el = q(child.tag);
      assertEquals(ctx.attributes(el), [
        "class=keepme",
        "count=1",
        "data-x=y",
        "id=here",
      ]);

      ctx.click(q(parent.tag), "button");

      assertEquals(ctx.attributes(el), [
        "class=keepme",
        "count=2",
        "data-x=y",
        "id=here",
      ]);
      assertEquals(ctx.text(el), "count=2");
    });

    it("escapes the value of one written with a hole, and gives a valueless one an empty value", () => {
      const child = ctx.component("wire-escaped", shown({ count: 0 }));
      const host = ctx.component({
        attributes: {},
        render: () =>
          html`
            <w-wire-escaped count="${1}" title="${`a "b" & c`}" hidden></w-wire-escaped>
          `,
      });

      assertEquals(
        ctx.ssr(host),
        `<${host.tag}><${child.tag} count="1" title="a &quot;b&quot; &amp; c" hidden="">` +
          `count=1</${child.tag}></${host.tag}>`,
      );
    });

    // An `on-<action>` on an island's tag is the parent's listener declaration,
    // and the parent's delegated listener finds which action fired by walking
    // the DOM for it — so it has to survive on both sides, and it does.
    wire(ctx, "keeps an on-<action> listener declaration on the tag", {
      island: { name: "wire-listened", definition: showing({ count: 0 }) },
      call: () =>
        html`
          <w-wire-listened
            count="${1}"
            on-change="save"
            class="x"
          ></w-wire-listened>
        `,
      expect: {
        attributes: ["class=x", "count=1", "on-change=save"],
        markup: "count=1",
        served: `<w-wire-listened count="1" on-change="save" class="x">count=1</w-wire-listened>`,
      },
    });

    it("lets a declared prop win over the raw attribute rather than emitting it twice", () => {
      const child = ctx.component(shown({ open: false, label: "" }));

      assertEquals(
        ctx.raw(
          `<${child.tag} open="true" label="hi" class="x"></${child.tag}>`,
        ),
        `<${child.tag} open label="hi" class="x">open=true label="hi"</${child.tag}>`,
      );
    });

    parity(
      ctx,
      "reads a valueless attribute on a non-Boolean prop as an empty string",
      {
        component: showing({ label: "" }),
        attributes: { label: null },
        expect: { markup: 'label=""' },
      },
    );
  });

  // Where the escaping earns its keep: what matters is not the markup but that
  // the value the far side parses back out is the one the call site passed in.
  describe("round trips", () => {
    const echo = (): Definition<{ label: string }> => ({
      attributes: { label: "" },
      render: ({ label }) =>
        html`
          ${label}
        `,
    });

    wire(
      ctx,
      "carries a value containing both quote characters out and back unchanged",
      {
        island: { name: "wire-roundtrip", definition: echo },
        call: () =>
          html`
            <w-wire-roundtrip
              label="${`a & "b" & O'Brien`}"
            ></w-wire-roundtrip>
          `,
        expect: {
          properties: { label: `a & "b" & O'Brien` },
          markup: `a &amp; "b" &amp; O'Brien`,
          served:
            `<w-wire-roundtrip label="a &amp; &quot;b&quot; &amp; O&#39;Brien">` +
            `a &amp; "b" &amp; O'Brien</w-wire-roundtrip>`,
        },
      },
    );

    // Island expansion is one regex pass over the finished markup, so a value
    // that looks like a registered tag would be expanded where it sits — and
    // since the expansion writes quoted attributes of its own, the attribute
    // holding it would end early and a component's markup would land on the
    // enclosing tag. Text position was never exposed to this (`<` is escaped
    // there), which is what made the attribute case easy to miss.
    it("carries a value that looks like an island tag, without expanding it", async () => {
      const bystander = ctx.component("wire-bystander", shown({ n: 0 }));
      const child = ctx.component("wire-injected", echo());
      const value = `<${bystander.tag}></${bystander.tag}>`;

      const markup = ctx.ssr(child, { label: value });

      // One opening tag in the whole string: the component's own.
      assertEquals(
        markup.match(new RegExp(`<${bystander.tag}[ >]`, "g")),
        null,
      );
      assertEquals(
        markup,
        `<${child.tag} label="&lt;${bystander.tag}>&lt;/${bystander.tag}>">` +
          `&lt;${bystander.tag}&gt;&lt;/${bystander.tag}&gt;</${child.tag}>`,
      );

      const el = await ctx.mount(child, { label: value });

      assertEquals(el.label, value);
      assertEquals(el.textContent, value);
    });
  });
});
