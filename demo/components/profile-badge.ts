// Shows: an object field travelling as JSON, a number field, a boolean
// attribute, and what happens to an attribute the component can't use — HTML's
// missing value default and invalid value default, which Womble copies rather
// than inventing its own.

import { define, html, type InferAttributes, type Schema } from "womble";

export const PROFILE_BADGE = "profile-badge";

// Each declaration doubles as the default that field falls back to: an absent
// attribute resolves silently, an unusable one resolves to the same value and
// is reported. Resolution is per field, not per part of one — an object
// attribute missing a nested key falls back whole.
const attributes = {
  person: { name: "Nobody", role: "unassigned", avatar: "👤" },
  level: 1,
  compact: false,
} satisfies Schema;

export type ProfileBadgeAttributes = InferAttributes<typeof attributes>;

export const defineProfileBadge = (): Promise<void> =>
  define(PROFILE_BADGE, {
    attributes,
    render: ({ person, level, compact }) =>
      html`
        <div class="${compact ? "badge badge-compact" : "badge"}">
          <span class="badge-avatar">${person.avatar}</span>
          <span class="badge-who">
            <strong>${person.name}</strong>
            <small>${person.role} · level ${level}</small>
          </span>
          <button type="button" class="chip" on-click="promote">Promote</button>
        </div>
      `,
    actions: {
      // `level` is config, so this writes straight back to the attribute:
      // inspect the element and watch `level="2"` appear in the DOM.
      promote: ({ level }) => ({ level: level + 1 }),
    },
  });
