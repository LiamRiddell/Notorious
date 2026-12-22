/**
 * @module
 * How long the open vault keeps every change, in Settings' Vault section (ADR-0299 addendum): four
 * choices shown as the core has them, a choice that shows at once while the core takes it, and a
 * refusal that puts the core's value back and says why under the control.
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import {
  DEFAULT_RETENTION,
  isRetention,
  type Retention,
  RETENTION_CHOICES,
} from "@notorious/protocol";
import { useTranslate } from "./language.ts";
import type { AppSnapshot } from "./types.ts";

/**
 * How each retention choice reads in Settings.
 */
export const RETENTION_LABELS: Readonly<Record<Retention, string>> = {
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
  forever: "Forever",
};

/**
 * The longest reason from the core that Settings shows.
 */
const MAX_REASON = 200;

/**
 * How long the open vault keeps every change, as shown: the vault's own setting, or the default
 * from an older core that does not send one.
 */
export function shownRetention(vault: AppSnapshot["vault"]): Retention {
  return vault?.retention ?? DEFAULT_RETENTION;
}

/**
 * The retention choice a control answered, or null for anything that is not one.
 */
export function retentionChoice(value: unknown): Retention | null {
  return isRetention(value) ? value : null;
}

/**
 * What Settings says when the core refuses a retention change: its reason, cut to a line.
 */
export function retentionRefusal(failure: unknown): string {
  const reason = failure instanceof Error ? failure.message.trim() : "";
  const shown = reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON - 1)}…` : reason;
  return shown === ""
    ? "Notorious could not change how long history is kept."
    : `Notorious could not change how long history is kept: ${shown}`;
}

/**
 * How long the open vault keeps every change: four choices, shown as the core has them. A
 * choice shows at once while the core takes it; a refusal puts the core's value back and says
 * why under the control.
 */
export function HistoryKept(
  props: {
    readonly retention: Retention;
    readonly setRetention: (retention: Retention) => Promise<void>;
  },
): ReactNode {
  const translate = useTranslate();
  const [pending, setPending] = useState<Retention | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const choose = (value: string) => {
    const retention = retentionChoice(value);
    if (retention === null || retention === (pending ?? props.retention)) return;
    setPending(retention);
    setRefusal(null);
    props.setRetention(retention).then(
      () => setPending(null),
      (failure: unknown) => {
        setPending(null);
        setRefusal(retentionRefusal(failure));
      },
    );
  };
  return (
    <Nui.Field
      label={translate("settings.history.title")}
      description={translate("settings.history.description")}
      data-setting="history"
      {...(refusal === null ? {} : { error: refusal })}
    >
      <Nui.SegmentedControl
        label={translate("settings.history.title")}
        items={RETENTION_CHOICES.map((choice) => ({
          value: choice,
          label: RETENTION_LABELS[choice],
        }))}
        value={pending ?? props.retention}
        onValueChange={choose}
      />
    </Nui.Field>
  );
}
