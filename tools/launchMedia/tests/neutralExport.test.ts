import { assertEquals, assertThrows } from "@std/assert";
import {
  fileNameOf,
  leaksPersonalPath,
  NEUTRAL_EXPORT_FOLDER,
  neutralFilePath,
  requireNeutral,
} from "../neutralExport.ts";

/**
 * The folders of the machine running the test that a recording must never show.
 */
function personalFolders(): string[] {
  const names = ["USERPROFILE", "HOME", "TEMP", "TMP", "TMPDIR", "LOCALAPPDATA", "APPDATA"];
  const found = names.map((name) => Deno.env.get(name) ?? "");
  return [...found, Deno.cwd()].filter((each) => each !== "");
}

Deno.test("the neutral folder holds neither the home folder, the temp folder nor the working folder", () => {
  for (const folder of personalFolders()) {
    assertEquals(
      NEUTRAL_EXPORT_FOLDER.toLowerCase().includes(folder.toLowerCase().replaceAll("/", "\\")),
      false,
      folder,
    );
  }
  assertEquals(leaksPersonalPath(NEUTRAL_EXPORT_FOLDER, personalFolders()), false);
  assertEquals(leaksPersonalPath(neutralFilePath("Sprint plan.pdf"), personalFolders()), false);
});

Deno.test("leaksPersonalPath: the given folders, with either slash and any case, and app data and temp folders", () => {
  assertEquals(leaksPersonalPath("c:/users/maker/documents", ["C:\\Users\\Maker"]), true);
  assertEquals(leaksPersonalPath("C:\\Users\\Maker\\AppData\\Local\\Temp\\x", []), true);
  assertEquals(leaksPersonalPath("D:\\tmp\\launch-release\\site", []), true);
  assertEquals(leaksPersonalPath("C:\\Users\\Sam\\Documents", ["C:\\Users\\Maker"]), false);
});

Deno.test("leaksPersonalPath: an empty given folder never matches everything", () => {
  assertEquals(leaksPersonalPath("C:\\Users\\Sam\\Documents", [""]), false);
  assertEquals(leaksPersonalPath("", []), false);
});

Deno.test("fileNameOf: the last part after a backslash or a slash, or the whole text", () => {
  assertEquals(fileNameOf("C:\\a\\b\\Sprint plan.pdf"), "Sprint plan.pdf");
  assertEquals(fileNameOf("/home/x/plan.pdf"), "plan.pdf");
  assertEquals(fileNameOf("plan.pdf"), "plan.pdf");
  assertEquals(fileNameOf("C:\\a\\"), "");
});

Deno.test("neutralFilePath: puts the file name of any path, even a hostile one, in the neutral folder", () => {
  assertEquals(
    neutralFilePath("C:\\Users\\Maker\\AppData\\Local\\Temp\\Documents\\Sprint plan.pdf"),
    "C:\\Users\\Sam\\Documents\\Exports\\Sprint plan.pdf",
  );
  assertEquals(
    neutralFilePath("..\\..\\Windows\\evil.pdf"),
    "C:\\Users\\Sam\\Documents\\Exports\\evil.pdf",
  );
});

Deno.test("requireNeutral: the folder and files in it pass; look-alikes and other places are refused", () => {
  requireNeutral(NEUTRAL_EXPORT_FOLDER);
  requireNeutral(`${NEUTRAL_EXPORT_FOLDER}\\Sprint plan.pdf`);
  for (
    const refused of [
      "",
      "C:\\Users\\Sam\\Documents",
      `${NEUTRAL_EXPORT_FOLDER}2\\x.pdf`,
      "C:\\Users\\Maker\\AppData\\Local\\Temp\\claude\\Documents",
    ]
  ) {
    assertThrows(() => requireNeutral(refused));
  }
});
