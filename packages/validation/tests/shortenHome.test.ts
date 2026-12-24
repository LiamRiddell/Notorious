/**
 * Home folders written as `~` (#3933): the one function the crash log and every message a person
 * sees share. Windows, macOS and Linux paths, either slash or both in one path, any letter case,
 * a name with spaces, a name that is part of another path, and hostile text that must neither
 * leak a name nor take long to read.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { shortenHome } from "../errors.ts";

Deno.test("shorten home: a Windows home folder, in any case and with either slash or both", () => {
  assertEquals(shortenHome("C:\\Users\\Sam\\AppData\\x.js"), "~\\AppData\\x.js");
  assertEquals(shortenHome("c:\\users\\SAM\\x"), "~\\x");
  assertEquals(shortenHome("D:\\USERS\\Ann Lee\\x"), "~\\x");
  assertEquals(shortenHome("C:/Users/Sam\\Documents/x"), "~\\Documents/x");
  assertEquals(shortenHome("C:\\\\Users\\\\sam\\\\x"), "~\\\\x");
  assertEquals(
    shortenHome("file:///C:/Users/example/AppData/core.js:1:2"),
    "file:///~/AppData/core.js:1:2",
  );
  assertEquals(shortenHome("\\\\?\\C:\\Users\\sam\\x"), "\\\\?\\~\\x");
  assertEquals(shortenHome("/mnt/c/Users/sam/x"), "~/x");
});

Deno.test("shorten home: a name with spaces goes whole, and words after the name stay", () => {
  assertEquals(
    shortenHome("Could not save C:\\Users\\Sam Lee\\Documents\\vault: access denied"),
    "Could not save ~\\Documents\\vault: access denied",
  );
  assertEquals(
    shortenHome("The folder C:\\Users\\sam does not exist"),
    "The folder ~ does not exist",
  );
  assertEquals(shortenHome("C:\\Users\\Mary Ann Smith Jones Lee Wu\\x"), "~\\x");
  assertEquals(
    shortenHome("Cannot write 'C:\\Users\\sam' or (C:\\Users\\sam\\x)"),
    "Cannot write '~' or (~\\x)",
  );
  assertEquals(shortenHome("C:\\Users\\O'Brien\\x"), "~\\x");
  assertEquals(shortenHome("/Users/Mary Ann/Library/x"), "~/Library/x");
  assertEquals(shortenHome("C:\\Users\\sam, then /home/ann failed"), "~, then ~ failed");
});

Deno.test("shorten home: a macOS or Linux home folder, and each line of a stack on its own", () => {
  assertEquals(shortenHome("/Users/sam/Library/x"), "~/Library/x");
  assertEquals(
    shortenHome("at f (/home/sam/notorious/core.js:3:5)"),
    "at f (~/notorious/core.js:3:5)",
  );
  assertEquals(shortenHome("C:/Users/Ann/a\nC:/Users/Bo/b\n/home/cy/c"), "~/a\n~/b\n~/c");
  assertEquals(shortenHome("/HOME/sam/x"), "~/x");
});

Deno.test("shorten home: a folder that only looks like a home folder is left alone", () => {
  for (
    const text of [
      "/srv/home/x and /opt/app",
      "/var/Users/x",
      "/usr/home/x",
      "C:\\Work\\x",
      "C:\\Users",
      "Users\\sam",
      "the home folder",
      "",
      "~/notes",
    ]
  ) {
    assertEquals(shortenHome(text), text);
  }
});

Deno.test("shorten home: the home folder given is shortened whole, never a user name that is part of another path", () => {
  assertEquals(shortenHome("C:\\Work\\x", "C:\\Work"), "~\\x");
  assertEquals(shortenHome("C:\\Work\\x", "C:\\Work\\"), "~\\x", "a slash at the end of the home");
  assertEquals(shortenHome("C:/Work\\me/x", "C:\\Work\\me"), "~/x", "either slash, or both");
  assertEquals(shortenHome("c:\\work\\ME\\x", "C:\\Work\\me"), "~\\x", "letter case on Windows");
  // A name that starts another name is never cut in two.
  assertEquals(
    shortenHome("C:\\Profiles\\alice\\x and C:\\Profiles\\al\\y", "C:\\Profiles\\al"),
    "C:\\Profiles\\alice\\x and ~\\y",
  );
  assertEquals(
    shortenHome("/data/alice/x and /data/al.txt and /data/al/y", "/data/al"),
    "/data/alice/x and /data/al.txt and ~/y",
  );
  // The same words deeper inside another path are not the home folder.
  assertEquals(shortenHome("/srv/data/al/x", "/data/al"), "/srv/data/al/x");
  assertEquals(shortenHome("D:\\data\\al\\x", "C:\\data\\al"), "D:\\data\\al\\x");
  // On a system that tells case apart, another case is another folder.
  assertEquals(shortenHome("/work/x", "/Work"), "/work/x");
  // A home with spaces and one with characters a pattern would read as its own.
  assertEquals(shortenHome("C:\\Data\\Sam Lee\\x", "C:\\Data\\Sam Lee"), "~\\x");
  assertEquals(shortenHome("/a.b(c)/x and /aXb(c)/x", "/a.b(c)"), "~/x and /aXb(c)/x");
  assertEquals(shortenHome("/q/x", ".*"), "/q/x");
});

Deno.test("shorten home: a home too short to be one, or not text, is never used", () => {
  assertEquals(shortenHome("/a/b", "/"), "/a/b");
  assertEquals(shortenHome("/a/b", "//"), "/a/b");
  assertEquals(shortenHome("/a/b", ""), "/a/b");
  assertEquals(shortenHome("C:\\a", "C:"), "C:\\a");
  assertEquals(shortenHome("/__proto__/x", "/__proto__"), "~/x");
});

Deno.test("shorten home: hostile text neither leaks a name nor takes long to read", () => {
  const started = performance.now();
  const spaces = `C:\\Users\\${"a ".repeat(100_000)}`;
  const slashes = `${"C:\\Users\\".repeat(30_000)}x`;
  const names = `/home/${"b".repeat(500_000)}`;
  const quotes = `C:\\Users\\${"o'".repeat(100_000)}`;
  for (const text of [spaces, slashes, names, quotes]) {
    assertFalse(shortenHome(text).includes("bbb"));
  }
  assert(performance.now() - started < 2_000, "read in time");
  // Look-alike and control characters do not turn a home folder into something else.
  assertEquals(shortenHome("C:\\Users\\sam\u200b\\x"), "~\\x");
  assertEquals(shortenHome("<script>C:\\Users\\sam\\x</script>"), "<script>~\\x</script>");
});
