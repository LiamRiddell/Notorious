/**
 * @module
 * The signing provider interface of the Windows download (ADR-0346, which builds on ADR-0341).
 * `package:windows` asks a provider to sign the launcher and the runtime library, then verifies
 * them itself with `signtool verify /pa`, so no provider is trusted to say its own work is good.
 * Three adapters implement the interface, and only an adapter knows what it signs with:
 *
 * - `certificate`, a PFX file and its password, through `signtool` (`tools/signWindows.ts`);
 * - `signpath`, SignPath's service, through its REST API (`tools/signPath.ts`);
 * - `presigned`, files an earlier CI step already signed (SignPath's GitHub action does that),
 *   which the stage only verifies.
 *
 * Everything is configured through environment variables, never a file in the repository. The
 * provider is the one named by `WINDOWS_SIGNING_PROVIDER`, or, when that is not set, the one
 * whose variables are present; with variables of two providers present the stage refuses and asks
 * for the choice, and with none present the build is unsigned and the stage says so.
 *
 * ```mermaid
 * flowchart LR
 *   Env[environment variables] --> Choose{which provider?}
 *   Choose -->|none present| Unsigned[say the build is unsigned]
 *   Choose -->|two present, none named| Refuse[refuse]
 *   Choose -->|certificate| Certificate[signtool and the PFX]
 *   Choose -->|signpath| SignPath[SignPath REST API]
 *   Choose -->|presigned| Presigned[files signed by an earlier step]
 *   Certificate --> Verify[signtool verify /pa]
 *   SignPath --> Verify
 *   Presigned --> Verify
 *   Verify --> Zip[the zip is made from the signed files]
 * ```
 */
import { join } from "@std/path";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import {
  CERTIFICATE_VARIABLE,
  certificateProvider,
  findSigntool,
  MACHINE_TOOLS,
  PASSWORD_VARIABLE,
  readSigningSettings,
  SIGNED_FILES,
  type SigningSettings,
  type SigningTools,
  SIGNTOOL_VARIABLE,
  verifyFiles,
} from "./signWindows.ts";
import { type SignPathOptions, signPathProvider } from "./signPath.ts";
import { readSignPathSettings, SIGNPATH_VARIABLES } from "./signPathSettings.ts";

/**
 * What a provider is asked to sign.
 */
export interface SigningJob {
  /**
   * The folder holding the files, such as `dist/notorious`.
   */
  readonly buildFolder: string;
  /**
   * A folder the provider may write temporary files into and must leave clean.
   */
  readonly scratchFolder: string;
  /**
   * The names of the files to sign, relative to `buildFolder`.
   */
  readonly files: readonly string[];
  /**
   * A short plain description of the build, such as `Notorious 0.15.0`, for a provider that shows
   * it to the person who approves.
   */
  readonly label: string;
}

/**
 * The small interface we own for anything that can sign the Windows build. A provider replaces
 * each file in the job with its signed copy, or throws and leaves every file as it was or
 * unsigned; it never reports a file signed that is not, because the caller verifies them anyway.
 */
export interface SigningProvider {
  /**
   * The provider's name, as `WINDOWS_SIGNING_PROVIDER` spells it.
   */
  readonly name: SigningProviderName;
  /**
   * One plain line saying what signs, safe to print: it holds no secret.
   */
  readonly description: string;
  /**
   * Text that must never reach a message, a log or the screen: a password or a token.
   */
  readonly secrets: readonly string[];
  /**
   * Signs the job's files in place.
   */
  readonly sign: (job: SigningJob) => Promise<void>;
}

/**
 * The variable that names the provider, when the variables present do not say it.
 */
export const SIGNING_PROVIDER_VARIABLE = "WINDOWS_SIGNING_PROVIDER";

/**
 * The providers there are.
 */
export const SIGNING_PROVIDER_NAMES = ["certificate", "signpath", "presigned"] as const;

/**
 * The name of one provider.
 */
export type SigningProviderName = (typeof SIGNING_PROVIDER_NAMES)[number];

/**
 * A provider and the variable that names `signtool`, which every provider needs to verify.
 */
export interface SigningPlan {
  /**
   * The provider that signs.
   */
  readonly provider: SigningProvider;
  /**
   * The `signtool.exe` `WINDOWS_SIGNTOOL` names, when it names one.
   */
  readonly signtool?: string;
}

/**
 * How the adapters reach the machine and the network. Tests give their own; the task gives none.
 */
export interface ProviderOptions {
  /**
   * Where `signtool` is looked for and how a program is run.
   */
  readonly tools?: SigningTools;
  /**
   * The SignPath adapter's network, clock and printing.
   */
  readonly signPath?: SignPathOptions;
}

/**
 * True when an environment value holds something: a missing variable and a secret a workflow
 * could not find (an empty string) both mean nothing.
 */
function holds(value: string | undefined): boolean {
  return value !== undefined && value.trim() !== "";
}

/**
 * The text that says a build is unsigned, printed when no provider is configured.
 */
export const UNSIGNED_PROVIDER_NOTICE =
  `The build is unsigned: no signing provider is configured (set ${CERTIFICATE_VARIABLE} and ${PASSWORD_VARIABLE}, ` +
  `or the SIGNPATH_ variables, or ${SIGNING_PROVIDER_VARIABLE}), so Windows SmartScreen will warn on first launch.`;

/**
 * The presigned adapter: signs nothing, and checks that the files an earlier CI step signed are
 * there, so the caller can verify them.
 */
export function presignedProvider(): SigningProvider {
  return {
    name: "presigned",
    description: "an earlier CI step (the files were signed before this task)",
    secrets: [],
    sign: async (job) => {
      for (const name of job.files) {
        try {
          if (!(await Deno.stat(join(job.buildFolder, name))).isFile) {
            throw new NotFoundError({ message: `${name} is not a file in the build folder` });
          }
        } catch (error) {
          if (!(error instanceof Deno.errors.NotFound)) throw error;
          throw new NotFoundError({ message: `${name} is missing from the build folder` });
        }
      }
    },
  };
}

/**
 * The provider named by `WINDOWS_SIGNING_PROVIDER`, or undefined when it is not set. Throws on
 * a name that is not a provider, naming the ones there are.
 */
export function namedProvider(
  variable: (name: string) => string | undefined,
): SigningProviderName | undefined {
  const given = variable(SIGNING_PROVIDER_VARIABLE);
  if (!holds(given)) return undefined;
  const wanted = (given ?? "").trim().toLowerCase();
  const found = SIGNING_PROVIDER_NAMES.find((name) => name === wanted);
  if (found === undefined) {
    throw new ArgumentError({
      message: `${SIGNING_PROVIDER_VARIABLE} must be one of ${SIGNING_PROVIDER_NAMES.join(", ")}`,
    });
  }
  return found;
}

/**
 * The providers whose variables are present, when none is named.
 */
export function providersWithVariables(
  variable: (name: string) => string | undefined,
): SigningProviderName[] {
  const present: SigningProviderName[] = [];
  if ([CERTIFICATE_VARIABLE, PASSWORD_VARIABLE].some((name) => holds(variable(name)))) {
    present.push("certificate");
  }
  if (SIGNPATH_VARIABLES.some((name) => holds(variable(name)))) present.push("signpath");
  return present;
}

/**
 * Makes the named provider from the variables. Throws, naming what is missing or malformed,
 * when its configuration is incomplete, so a build meant to be signed is never packed unsigned.
 */
function makeProvider(
  name: SigningProviderName,
  variable: (name: string) => string | undefined,
  options: ProviderOptions,
): SigningProvider {
  if (name === "presigned") return presignedProvider();
  if (name === "signpath") {
    const settings = readSignPathSettings(variable);
    if (settings === undefined) {
      throw new ArgumentError({
        message: `${SIGNING_PROVIDER_VARIABLE} is signpath, but no SIGNPATH_ variable is set`,
      });
    }
    return signPathProvider(settings, options.signPath);
  }
  const settings = readSigningSettings(variable);
  if (settings === undefined) {
    throw new ArgumentError({
      message:
        `${SIGNING_PROVIDER_VARIABLE} is certificate, but ${CERTIFICATE_VARIABLE} and ${PASSWORD_VARIABLE} are not set`,
    });
  }
  return certificateProvider(settings, options.tools ?? MACHINE_TOOLS);
}

/**
 * Reads the signing plan from the environment: undefined for an unsigned build, the provider
 * otherwise. Throws when the provider named is unknown, when the variables of two providers are
 * present and none is named, or when the provider's own variables are incomplete or malformed.
 */
export function readSigningPlan(
  variable: (name: string) => string | undefined,
  options: ProviderOptions = {},
): SigningPlan | undefined {
  const named = namedProvider(variable);
  const present = providersWithVariables(variable);
  if (named === undefined && present.length > 1) {
    throw new ArgumentError({
      message: `the variables of ${
        present.join(" and ")
      } are both set; set ${SIGNING_PROVIDER_VARIABLE} to the one that signs`,
    });
  }
  const chosen = named ?? present[0];
  if (chosen === undefined) return undefined;
  const provider = makeProvider(chosen, variable, options);
  const signtool = variable(SIGNTOOL_VARIABLE);
  return holds(signtool) ? { provider, signtool: (signtool ?? "").trim() } : { provider };
}

/**
 * The plan for the certificate provider with the given settings: the PFX adapter, and the
 * `signtool` the settings name, if any. The task reads a plan from the environment instead; this
 * is for a caller that holds the settings already.
 */
export function certificatePlan(
  settings: SigningSettings,
  tools: SigningTools = MACHINE_TOOLS,
): SigningPlan {
  const provider = certificateProvider(settings, tools);
  return settings.signtool === undefined ? { provider } : { provider, signtool: settings.signtool };
}

/**
 * Signs the job's files with the plan's provider, then verifies them with `signtool verify /pa`.
 * `signtool` is found before anything is signed, so a missing tool is refused first. Throws when
 * the provider fails or a signature does not verify; the caller then packs nothing. Anything the
 * provider calls secret is removed from the message of a failure.
 */
export async function signWithPlan(
  plan: SigningPlan,
  buildFolder: string,
  scratchFolder: string,
  label: string,
  tools: SigningTools = MACHINE_TOOLS,
): Promise<readonly string[]> {
  await findSigntool(tools.search, plan.signtool);
  try {
    await plan.provider.sign({ buildFolder, scratchFolder, files: SIGNED_FILES, label });
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw withoutSecrets(error, plan.provider.secrets);
  }
  await verifyFiles(buildFolder, plan, tools, plan.provider.secrets);
  return SIGNED_FILES;
}

/**
 * The error as it was thrown, or, if its message holds a secret, an `InvalidOperationError`
 * saying the same with the secret taken out. A provider already keeps its secrets out of its
 * messages; this is the second lock.
 */
export function withoutSecrets(error: Error, secrets: readonly string[]): Error {
  const leaked = secrets.some((secret) => secret !== "" && error.message.includes(secret));
  if (!leaked) return error;
  const message = secrets.reduce(
    (text, secret) => (secret === "" ? text : text.split(secret).join("***")),
    error.message,
  );
  return new InvalidOperationError({ message });
}
