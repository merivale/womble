// Form controls: the attribute is the default, the property is what's in the
// field now, and only one of the two is what a controlled input binds.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q, qa } from "womble/testing";
import { splitTags } from "../components/filter-panel.ts";
import { fire, testPage, text } from "./_page.ts";

describe("<filter-panel>", () => {
  const page = testPage();

  const panel = html`
    <filter-panel note="as authored" tags="design,ops" size="medium" />
  `;

  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    fire(input, "input");
  };

  it("starts every field at its declared default when nothing is written", async () => {
    const document = await page.load(html`
      <filter-panel />
    `);
    const element = q("filter-panel", document);

    assertEquals(element.query, "");
    assertEquals(element.tags, "");
    assertEquals(element.size, "medium");
    assertEquals(element.compact, false);
    assertEquals(text(document, ".field small"), "State says: (empty)");
  });

  it("writes what was typed into the controlled input's state", async () => {
    const document = await page.load(panel);

    type(qa("input[type=text]", document)[0], "release");

    assertEquals(q("filter-panel", document).query, "release");
    assertEquals(text(document, ".field small"), "State says: release");
  });

  it("re-asserts that state onto the property, wherever the value came from", async () => {
    const document = await page.load(panel);

    q("filter-panel", document).query = "from a script";

    assertEquals(qa("input[type=text]", document)[0].value, "from a script");
  });

  it("leaves the uncontrolled input to the user once it has been touched", async () => {
    const document = await page.load(panel);
    const uncontrolled = qa("input[type=text]", document)[1];

    assertEquals(uncontrolled.value, "as authored");
    uncontrolled.value = "typed over";

    // Any re-render at all — this one is another field committing.
    type(qa("input[type=text]", document)[0], "release");

    assertEquals(uncontrolled.value, "typed over");
    assertEquals(q("filter-panel", document).note, "as authored");
  });

  it("keeps a list in one delimited string field, and reflects it", async () => {
    const document = await page.load(panel);

    q('[data-tag="infra"]', document).click();

    assertEquals(q("filter-panel", document).tags, "design,ops,infra");
    assertEquals(
      q("filter-panel", document).getAttribute("tags"),
      "design,ops,infra",
    );
    assertEquals(qa(".chip-on", document).length, 3);
  });

  it("takes a tag back out of that string", async () => {
    const document = await page.load(panel);

    q('[data-tag="design"]', document).click();

    assertEquals(q("filter-panel", document).tags, "ops");
  });

  it("reads an empty attribute as an empty list, not a list of one empty string", () => {
    assertEquals(splitTags(""), []);
    assertEquals(splitTags("design, ops"), ["design", "ops"]);
  });

  it("binds an option's selected property, and follows a change", async () => {
    const document = await page.load(panel);
    const select = q("select", document);

    assertEquals(q('option[value="medium"]', document).selected, true);

    select.value = "large";
    fire(select, "change");

    assertEquals(q("filter-panel", document).size, "large");
    assertEquals(q('option[value="large"]', document).selected, true);
  });

  it("binds a checkbox's checked property both ways", async () => {
    const document = await page.load(panel);
    const checkbox = q("input[type=checkbox]", document);

    checkbox.checked = true;
    fire(checkbox, "change");

    assertEquals(q(".panel", document).className, "panel panel-compact");

    q("filter-panel", document).compact = false;

    assertEquals(checkbox.checked, false);
  });
});
