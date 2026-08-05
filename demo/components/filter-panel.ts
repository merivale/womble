// Shows: form controls. A controlled input (property binding plus an action
// writing what was typed back into state) beside an uncontrolled one (a plain
// attribute, which is the field's *default*), a checkbox, a select, and the
// delimited string that stands in for a list — the way `class` and `rel` carry
// theirs.

import { define, html, type InferAttributes, Live, type Schema } from "womble";

export const FILTER_PANEL = "filter-panel";

// `tags` is a string, not an array: an array is not a field, and the checker
// says so. A short flat list that belongs to this component and nothing else
// is exactly the case HTML answers with a delimited attribute.
const attributes = {
  query: Live(""),
  note: Live(""),
  tags: "",
  size: "medium",
  compact: false,
} satisfies Schema;

export type FilterPanelAttributes = InferAttributes<typeof attributes>;

export const ALL_TAGS: readonly string[] = ["design", "infra", "docs", "ops"];

export const defineFilterPanel = (): Promise<void> =>
  define(FILTER_PANEL, {
    attributes,
    render: ({ query, note, tags, size, compact }) => {
      const picked = splitTags(tags);
      return html`
        <div class="${compact ? "panel panel-compact" : "panel"}">
          <label class="field">
            <span>Controlled — <code>.value</code> plus an action</span>
            <input
              type="text"
              placeholder="Type here"
              .value="${query}"
              on-input="setQuery"
            />
            <small>State says: ${query === "" ? "(empty)" : query}</small>
          </label>

          <label class="field">
            <span>Uncontrolled — <code>value</code>, the field's default</span>
            <input type="text" value="${note}" />
            <small>Typing here never reaches state, exactly as in static HTML.</small>
          </label>

          <div class="field">
            <span>Tags — one delimited string field</span>
            <div class="chips">
              ${ALL_TAGS.map(
                (tag) =>
                  html`
                  <button
                    type="button"
                    class="${picked.includes(tag) ? "chip chip-on" : "chip"}"
                    data-tag="${tag}"
                    on-click="toggleTag"
                  >
                    ${tag}
                  </button>
                `,
              )}
            </div>
            <small>Attribute: <code>tags="${tags}"</code> · parsed:
              ${picked.length === 0 ? "(none)" : picked}</small>
          </div>

          <label class="field">
            <span>Size</span>
            <select on-change="setSize">
              ${["small", "medium", "large"].map(
                (option) =>
                  html`
                  <option value="${option}" .selected="${
                    option === size
                  }">${option}</option>
                `,
              )}
            </select>
          </label>

          <label class="field-inline">
            <input type="checkbox" .checked="${compact}" on-change="setCompact" />
            Compact
          </label>
        </div>
      `;
    },
    actions: {
      // A controlled input's other half: without this the property binding
      // would re-assert the old value on the next render and undo the typing.
      setQuery: (_state, { event }) => ({
        query: (event?.target as HTMLInputElement).value,
      }),
      toggleTag: ({ tags }, { element }) => {
        const tag = element.dataset.tag as string;
        const picked = splitTags(tags);
        return {
          tags: (picked.includes(tag)
            ? picked.filter((entry) => entry !== tag)
            : [...picked, tag]
          ).join(","),
        };
      },
      setSize: (_state, { event }) => ({
        size: (event?.target as HTMLSelectElement).value,
      }),
      setCompact: (_state, { event }) => ({
        compact: (event?.target as HTMLInputElement).checked,
      }),
    },
  });

/** An empty attribute is an empty list, not a list containing `""`. */
export const splitTags = (tags: string): string[] =>
  tags
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "");
