import { assert, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { hasIcon } from "../module.ts";
import { Button, IconButton, KitProvider, STORIES, TextField, Toast } from "../react.ts";

Deno.test("kit: every story renders in both themes", () => {
  for (const theme of ["light", "dark"]) {
    for (const story of STORIES) {
      const html = renderToStaticMarkup(
        <KitProvider>
          <div data-theme={theme}>{story.render()}</div>
        </KitProvider>,
      );
      assert(html.length > 30, story.name);
      assert(!html.includes(">unknown<"), `${story.name} names an unknown icon`);
    }
  }
});

Deno.test("kit: buttons and fields carry their names for assistive technology", () => {
  const icon = renderToStaticMarkup(
    <KitProvider>
      <IconButton icon="undo-2" label="Undo" />
    </KitProvider>,
  );
  assertStringIncludes(icon, `aria-label="Undo"`);
  assertStringIncludes(
    renderToStaticMarkup(<Button variant="primary">Go</Button>),
    `data-variant="default"`,
  );
  const field = renderToStaticMarkup(
    <TextField label="Name" value="x" onChange={() => {}} error="Too short" />,
  );
  assertStringIncludes(field, `aria-invalid="true"`);
  assertStringIncludes(field, "Too short");
  assert(hasIcon("undo-2") && hasIcon("mouse-pointer-2") && hasIcon("trash-2"));
});

Deno.test("kit: hostile text is shown as text, never as markup", () => {
  const html = renderToStaticMarkup(<Button>{"<script>alert(1)</script>"}</Button>);
  assert(!html.includes("<script>"));
  assertStringIncludes(html, "&lt;script&gt;");
});

Deno.test("kit: the components take colors and sizes from tokens, never raw values", async () => {
  const source = await Deno.readTextFile(new URL("../src/react/components.tsx", import.meta.url));
  assert(!/#[0-9a-f]{3,8}\b/i.test(source), "a raw color");
  assert(!/\[\d+px\]/.test(source), "a raw size in a class");
});

/**
 * Every class attribute in rendered markup, as one list of classes.
 */
function classesIn(html: string): string[] {
  return [...html.matchAll(/class="([^"]*)"/g)].flatMap((match) => (match[1] ?? "").split(" "));
}

Deno.test("kit: text takes the kit's type styles and keeps its color beside them (#1180)", () => {
  const danger = classesIn(renderToStaticMarkup(<Toast tone="danger">Not saved</Toast>));
  assert(danger.includes("text-body") && danger.includes("text-destructive"), danger.join(" "));
  const error = classesIn(
    renderToStaticMarkup(
      <TextField label="Name" value="a/b" onChange={() => {}} error="No slashes" />,
    ),
  );
  for (const name of ["text-label", "text-body", "text-small", "text-destructive"]) {
    assert(error.includes(name), name);
  }
  const hint = classesIn(
    renderToStaticMarkup(<TextField label="Name" value="" onChange={() => {}} hint="A name" />),
  );
  assert(hint.includes("text-small") && hint.includes("text-muted-foreground"));
  const button = classesIn(renderToStaticMarkup(<Button variant="primary">Go</Button>));
  // The type style sits on the label, so the variant's color stays on the button.
  assert(button.includes("text-body-medium") && button.includes("text-primary-foreground"));
});

Deno.test("kit: the danger button's text is the kit's destructive foreground, never white (#1378)", () => {
  const danger = classesIn(renderToStaticMarkup(<Button variant="danger">Delete</Button>));
  assert(danger.includes("text-destructive-foreground"), danger.join(" "));
  assert(!danger.includes("text-white"), "white is 3:1 on the dark theme's destructive fill");
  // The other variants keep the base's own text colors.
  for (const variant of ["primary", "secondary", "ghost"] as const) {
    const classes = classesIn(renderToStaticMarkup(<Button variant={variant}>Go</Button>));
    assert(!classes.includes("text-destructive-foreground"), variant);
  }
});

Deno.test("kit: the danger button is filled whole in dark, never at 60 percent over the page (#3702)", () => {
  const danger = classesIn(renderToStaticMarkup(<Button variant="danger">Delete</Button>));
  assert(danger.includes("dark:bg-destructive"), danger.join(" "));
  assert(!danger.includes("dark:bg-destructive/60"), "60 percent is 3:1 under the dark text");
  // No other variant is changed.
  for (const variant of ["primary", "secondary", "ghost"] as const) {
    const classes = classesIn(renderToStaticMarkup(<Button variant={variant}>Go</Button>));
    assert(!classes.includes("dark:bg-destructive"), variant);
  }
});
