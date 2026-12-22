/**
 * @module
 * Radii nest (design specification 2.1.2 and 6.3, issue 1749): an item inset by `p` inside a
 * container of radius `R` takes `R` less `p`, so the two corners read as one curve (Apple's rule
 * for nested corners, density.md section 3). It holds for insets of 8 or less; a larger inset
 * gives the inner box the radius of its own size. Each container role is read from the kit's
 * tokens, never from a number written here: island 16 with padding 4 holds 12, palette 18 with a
 * list padding of 8 holds 10, a block header 10 with its title pill inset 4 holds 6, the minimap
 * 16 with padding 6 holds 10. The menu is the one role the reference whiteboard's measure overrules
 * (ADR-0429, a
 * `radius-menu` 20 shell padded 6 holds rows at 12, not 14), and it says so with a reason and the
 * exact gap, so a change to any of its numbers is noticed too. The check is a function, tried on
 * fixtures that must fail, and then on the real roles.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { RADIUS_TOKENS, SPACING_TOKENS } from "../src/tokens.ts";

/**
 * The largest inset at which a nested corner follows `R` less `p`.
 */
const NESTING_INSET_LIMIT = 8;

/**
 * A container role: its radius, its padding and its inner role's radius, each as the number the
 * kit's tokens give, and the declared departure from the rule when the reference whiteboard's
 * measure overrules it.
 */
interface Role {
  readonly name: string;
  readonly outer: number;
  readonly padding: number;
  readonly inner: number;
  /**
   * Why the inner radius is not `outer` less `padding`, and by how much it falls short.
   */
  readonly measured?: { readonly reason: string; readonly gap: number };
}

/**
 * What is wrong with `roles`, by name, or nothing.
 */
function nestingProblems(roles: readonly Role[]): string[] {
  // Each role is checked in order: its numbers, the inset limit, then its inner radius.
  const problems: string[] = [];
  for (const role of roles) {
    if (
      ![role.outer, role.padding, role.inner].every((value) => Number.isFinite(value))
    ) {
      problems.push(`${role.name}: a radius or a padding is not a number`);
      continue;
    }
    if (role.padding > NESTING_INSET_LIMIT) {
      problems.push(
        `${role.name}: an inset of ${role.padding} is over ${NESTING_INSET_LIMIT}`,
      );
      continue;
    }
    const gap = role.outer - role.padding - role.inner;
    const declared = role.measured?.gap ?? 0;
    if (gap !== declared) {
      problems.push(
        `${role.name}: ${role.outer} less ${role.padding} is ${role.outer - role.padding}, ` +
          `not ${role.inner}${declared === 0 ? "" : ` (declared short by ${declared})`}`,
      );
    }
    if (
      role.measured !== undefined && role.measured.reason.trim().length < 20
    ) {
      problems.push(`${role.name}: a departure needs its reason`);
    }
  }
  return problems;
}

/**
 * The number the kit's token table holds under `name`, or NaN when it has no such token.
 */
function token(table: Readonly<Record<string, number>>, name: string): number {
  return Object.hasOwn(table, name) ? Number(table[name]) : Number.NaN;
}

/**
 * The radius of the kit's token `name`, or NaN when the kit has no such token.
 */
function radius(name: string): number {
  return token(RADIUS_TOKENS, name);
}

/**
 * The spacing of the kit's token `name`, or NaN when the kit has no such token.
 */
function spacing(name: string): number {
  return token(SPACING_TOKENS, name);
}

/**
 * The container roles of the kit and the app's chrome, from their tokens.
 */
function kitRoles(): readonly Role[] {
  // Every container role of the kit and the app's chrome, each radius read from its token.
  return [
    {
      name: "island",
      outer: radius("radius-island"),
      padding: spacing("island-padding"),
      inner: radius("radius-island-item"),
    },
    {
      name: "menu",
      outer: radius("radius-menu"),
      padding: spacing("menu-padding"),
      inner: radius("radius-menu-row"),
      measured: {
        reason:
          "The reference whiteboard's item menu draws a radius 20 shell with 6 padding around rows at radius 12 (ADR-0429, parity/contextMenu.md).",
        gap: 2,
      },
    },
    {
      name: "command palette",
      outer: radius("radius-2xl"),
      padding: spacing("space-2"),
      inner: radius("radius-lg"),
    },
    {
      name: "block header",
      outer: radius("radius-lg"),
      padding: spacing("space-1"),
      inner: radius("radius-sm"),
    },
    {
      name: "minimap",
      outer: radius("radius-island"),
      padding: spacing("space-1-5"),
      inner: radius("radius-lg"),
    },
  ];
}

Deno.test("radius nesting: inner is outer less padding for insets of 8 or less", () => {
  const good: Role[] = [
    { name: "a", outer: 16, padding: 4, inner: 12 },
    { name: "b", outer: 18, padding: 8, inner: 10 },
    { name: "c", outer: 10, padding: 0, inner: 10 },
  ];
  assertEquals(nestingProblems(good), []);
});

Deno.test("radius nesting: a role whose inner radius is off, over the inset limit or not a number fails", () => {
  // One broken role for each way the check must refuse: a wrong inner, a wide inset, no number.
  const broken = nestingProblems([
    { name: "off", outer: 16, padding: 4, inner: 10 },
    { name: "wide", outer: 24, padding: 12, inner: 12 },
    { name: "none", outer: Number.NaN, padding: 4, inner: 12 },
    {
      name: "unreasoned",
      outer: 20,
      padding: 6,
      inner: 12,
      measured: { reason: "x", gap: 2 },
    },
    {
      name: "drift",
      outer: 20,
      padding: 6,
      inner: 10,
      measured: { reason: "A long enough reason to read.", gap: 2 },
    },
  ]);
  assertEquals(broken.length, 5);
  assertStringIncludes(broken[0] ?? "", "off: 16 less 4 is 12, not 10");
  assertStringIncludes(broken[1] ?? "", "an inset of 12 is over 8");
  assertStringIncludes(broken[2] ?? "", "not a number");
  assertStringIncludes(broken[3] ?? "", "needs its reason");
  assertStringIncludes(broken[4] ?? "", "declared short by 2");
});

Deno.test("radius nesting: a name the kit does not have is not a number, and prototype names are not tokens", () => {
  for (
    const name of ["__proto__", "constructor", "toString", "radius-nothing"]
  ) {
    assert(Number.isNaN(radius(name)), name);
    assert(Number.isNaN(spacing(name)), name);
  }
});

Deno.test("radius nesting: every container role of the kit nests, the menu by its declared measure", () => {
  const roles = kitRoles();
  assertEquals(nestingProblems(roles), []);
  // The numbers the specification names, read from the tokens.
  const byName = new Map(roles.map((role) => [role.name, role]));
  assertEquals(
    [
      byName.get("island")?.outer,
      byName.get("island")?.padding,
      byName.get("island")?.inner,
    ],
    [16, 4, 12],
  );
  assertEquals(
    [
      byName.get("command palette")?.outer,
      byName.get("command palette")?.padding,
      byName.get("command palette")?.inner,
    ],
    [18, 8, 10],
  );
  assertEquals(
    [
      byName.get("block header")?.outer,
      byName.get("block header")?.padding,
      byName.get("block header")?.inner,
    ],
    [10, 4, 6],
  );
  assertEquals(
    [
      byName.get("minimap")?.outer,
      byName.get("minimap")?.padding,
      byName.get("minimap")?.inner,
    ],
    [16, 6, 10],
  );
  assertEquals(
    [
      byName.get("menu")?.outer,
      byName.get("menu")?.padding,
      byName.get("menu")?.inner,
    ],
    [20, 6, 12],
  );
});
