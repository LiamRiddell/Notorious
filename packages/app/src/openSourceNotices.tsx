/**
 * @module
 * Settings, About's open source part (#1201): where the running version's source is (the
 * repository at its tag, the offer of the source AGPL-3.0 asks of every copy), written out and
 * opened in the browser by `app.link.open`, and "Open source licenses", a sheet with the license
 * Notorious is under and the third-party notices the build carries, read from the core only when
 * asked (`app.notices.read`). The page's first script has few bytes to spare (#1174), so this
 * part is kept small: the button shows the wait, and the sheet opens once there is an answer.
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import type { OpenSourceNoticesView } from "@notorious/protocol";
import { useTranslate } from "./language.ts";
import { unlessCoreFailed } from "./bridge.ts";

/**
 * Where Notorious's source is published.
 */
export const SOURCE_REPOSITORY = "https://github.com/LiamRiddell/Notorious";

/**
 * The source of a version: the repository at its release tag (`v0.6.0`), or the repository
 * itself for a build with no released version (a development build is `0.0.0`) or a version that
 * is not one.
 */
export function sourceAddress(version: string): string {
  const released = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version) && version !== "0.0.0";
  return released ? `${SOURCE_REPOSITORY}/tree/v${version}` : SOURCE_REPOSITORY;
}

/**
 * The licenses sheet when it is open: the license and the notices, or the core's reason it
 * could not read them.
 */
export type NoticesSheet =
  | { readonly notices: OpenSourceNoticesView }
  | { readonly reason: string };

/**
 * About's open source part. Without a way to read the notices or open a link (a story without
 * a core), its button is not drawn; the source's address always is.
 */
export function OpenSourceLicenses(
  props: {
    readonly version: string;
    readonly readNotices?: (() => Promise<OpenSourceNoticesView>) | undefined;
    readonly openLink?: ((address: string) => Promise<boolean>) | undefined;
    readonly initial?: NoticesSheet;
  },
): ReactNode {
  const say = useTranslate();
  const [sheet, setSheet] = useState(props.initial ?? null);
  const [reading, setReading] = useState(false);
  const [unopened, setUnopened] = useState(false);
  const { readNotices, openLink } = props;
  const address = sourceAddress(props.version);
  const read = (): void => {
    setReading(true);
    readNotices?.().then(
      (notices) => setSheet({ notices }),
      (failure: unknown) => setSheet({ reason: String(failure).slice(0, 300) }),
    ).finally(() => setReading(false));
  };
  const follow = (): void => {
    openLink?.(address).then(
      (shown) => setUnopened(!shown),
      (error) => setUnopened(unlessCoreFailed(error, true)),
    );
  };
  const button = (label: "settings.about.licenses" | "settings.about.sourceOpen") => (
    <Nui.Button
      variant="outline"
      size="sm"
      loading={label === "settings.about.licenses" && reading}
      onClick={label === "settings.about.licenses" ? read : follow}
    >
      {say(label)}
    </Nui.Button>
  );
  return (
    <>
      <Nui.PropertyRow label={say("settings.about.source")} value={address} mono />
      {unopened ? <p role="status">{say("settings.about.sourceUnopened")}</p> : null}
      <div className="flex flex-wrap gap-[var(--space-2)]">
        {readNotices && button("settings.about.licenses")}
        {openLink && button("settings.about.sourceOpen")}
      </div>
      {sheet && (
        <Nui.Sheet
          title={say("settings.about.licenses")}
          description={say("settings.about.licensesDescription")}
          actions={[say("settings.about.licensesDone")]}
          onAction={() => setSheet(null)}
          onClose={() => setSheet(null)}
        >
          {"reason" in sheet
            ? (
              <Nui.Notice tone="danger" title={say("settings.about.licensesFailed")}>
                {sheet.reason}
              </Nui.Notice>
            )
            : <NoticeTexts notices={sheet.notices} />}
        </Nui.Sheet>
      )}
    </>
  );
}

/**
 * The license and the notices, each under its heading as plain characters, never markup, or a
 * line saying the build does not carry it.
 */
function NoticeTexts(props: { readonly notices: OpenSourceNoticesView }): ReactNode {
  const say = useTranslate();
  const texts = [
    ["settings.about.licenseHeading", props.notices.license],
    ["settings.about.noticesHeading", props.notices.notices],
  ] as const;
  return texts.map(([heading, text]) => (
    <section key={heading}>
      <h3 className="text-heading">{say(heading)}</h3>
      <pre className="whitespace-pre-wrap font-mono text-small">
        {text ?? say("settings.about.licensesMissing")}
      </pre>
    </section>
  ));
}
