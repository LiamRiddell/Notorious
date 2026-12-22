/**
 * @module
 * The SignPath adapter's settings (ADR-0346), read from environment variables and nowhere else:
 * a token, an organization id and a project and a signing policy are the owner's, so none of them
 * is in the repository. Every value is checked before it is used, and an error names the variable,
 * never its value, because a token pasted into the wrong variable must not be printed.
 */
import { check, text } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";

/**
 * The variable holding the API token of a SignPath user with permission to submit to the signing
 * policy, a CI user's token ideally. It is a secret.
 */
export const SIGNPATH_TOKEN_VARIABLE = "SIGNPATH_API_TOKEN";

/**
 * The variable holding the organization id, a GUID shown in SignPath's URL and on the signing
 * policy's page.
 */
export const SIGNPATH_ORGANIZATION_VARIABLE = "SIGNPATH_ORGANIZATION_ID";

/**
 * The variable holding the project's slug.
 */
export const SIGNPATH_PROJECT_VARIABLE = "SIGNPATH_PROJECT_SLUG";

/**
 * The variable holding the signing policy's slug, such as `release-signing`.
 */
export const SIGNPATH_POLICY_VARIABLE = "SIGNPATH_SIGNING_POLICY_SLUG";

/**
 * The variable holding the artifact configuration's slug, when the project's default is not the
 * one for this zip.
 */
export const SIGNPATH_CONFIGURATION_VARIABLE = "SIGNPATH_ARTIFACT_CONFIGURATION_SLUG";

/**
 * The variable holding how many seconds to wait for the request to finish, which includes the
 * time an approver takes.
 */
export const SIGNPATH_TIMEOUT_VARIABLE = "SIGNPATH_TIMEOUT_SECONDS";

/**
 * Every variable the adapter reads. Any of them present chooses the SignPath provider.
 */
export const SIGNPATH_VARIABLES: readonly string[] = [
  SIGNPATH_TOKEN_VARIABLE,
  SIGNPATH_ORGANIZATION_VARIABLE,
  SIGNPATH_PROJECT_VARIABLE,
  SIGNPATH_POLICY_VARIABLE,
  SIGNPATH_CONFIGURATION_VARIABLE,
  SIGNPATH_TIMEOUT_VARIABLE,
];

/**
 * The seconds to wait for a request when `SIGNPATH_TIMEOUT_SECONDS` is not set: an hour, since a
 * person approves each request.
 */
export const DEFAULT_TIMEOUT_SECONDS = 3600;

/**
 * The shortest wait accepted, in seconds.
 */
export const MIN_TIMEOUT_SECONDS = 30;

/**
 * The longest wait accepted, in seconds: a day.
 */
export const MAX_TIMEOUT_SECONDS = 86_400;

/**
 * What the adapter needs to submit a signing request.
 */
export interface SignPathSettings {
  /**
   * The API token. It is sent only as a bearer token to SignPath's own address.
   */
  readonly apiToken: string;
  /**
   * The organization id, a lowercase GUID.
   */
  readonly organizationId: string;
  /**
   * The project's slug.
   */
  readonly projectSlug: string;
  /**
   * The signing policy's slug.
   */
  readonly signingPolicySlug: string;
  /**
   * The artifact configuration's slug, when one is named.
   */
  readonly artifactConfigurationSlug?: string;
  /**
   * The seconds to wait for the request to finish.
   */
  readonly timeoutSeconds: number;
}

/**
 * The token: printable ASCII with no space, 16 to 1,024 characters, so it can be a header value
 * and no newline can end the header early.
 */
const TOKEN = text({ min: 16, max: 1024, pattern: /^[\x21-\x7e]+$/ });

/**
 * The organization id: a GUID with dashes.
 */
const ORGANIZATION = text({
  min: 36,
  max: 36,
  pattern: /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
});

/**
 * A slug: letters, digits, dots, dashes and underscores, starting with a letter or digit, so it
 * cannot add a path part or a query to the address it is put in.
 */
const SLUG = text({ min: 1, max: 100, pattern: /^[A-Za-z0-9][A-Za-z0-9._-]*$/ });

/**
 * True when an environment value holds something: a missing variable and a secret a workflow
 * could not find (an empty string) both mean nothing.
 */
function holds(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== "";
}

/**
 * The value of a variable read through a schema. The error names the variable, not the value.
 */
function readValue(
  schema: typeof SLUG,
  name: string,
  value: string,
  shape: string,
): string {
  const result = check(schema, value.trim(), name);
  if (!result.ok) throw new ArgumentError({ message: `${name} is not ${shape}` });
  return result.value;
}

/**
 * The wait in seconds: the default when the variable is not set, a whole number from
 * `MIN_TIMEOUT_SECONDS` to `MAX_TIMEOUT_SECONDS` otherwise.
 */
function readTimeout(value: string | undefined): number {
  if (!holds(value)) return DEFAULT_TIMEOUT_SECONDS;
  const seconds = Number(value.trim());
  if (
    !/^\d{1,6}$/.test(value.trim()) || seconds < MIN_TIMEOUT_SECONDS ||
    seconds > MAX_TIMEOUT_SECONDS
  ) {
    throw new ArgumentError({
      message:
        `${SIGNPATH_TIMEOUT_VARIABLE} must be a whole number of seconds from ${MIN_TIMEOUT_SECONDS} to ${MAX_TIMEOUT_SECONDS}`,
    });
  }
  return seconds;
}

/**
 * Reads the settings from the environment. Undefined when no SignPath variable holds anything,
 * which means the provider is not configured; throws, naming the missing variables, when some are
 * set and the four required ones are not all there; throws, naming the variable, when a value is
 * malformed.
 */
export function readSignPathSettings(
  variable: (name: string) => string | undefined,
): SignPathSettings | undefined {
  // No SignPath variable at all means the provider is not configured, which is not an error.
  if (!SIGNPATH_VARIABLES.some((name) => holds(variable(name)))) return undefined;
  const required = [
    SIGNPATH_TOKEN_VARIABLE,
    SIGNPATH_ORGANIZATION_VARIABLE,
    SIGNPATH_PROJECT_VARIABLE,
    SIGNPATH_POLICY_VARIABLE,
  ];
  const missing = required.filter((name) => !holds(variable(name)));
  if (missing.length > 0) {
    throw new ArgumentError({
      message: `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not set; ` +
        "set all of the SignPath variables to sign with SignPath, or none to leave the build unsigned",
    });
  }
  const read = (name: string) => variable(name) ?? "";
  const configuration = variable(SIGNPATH_CONFIGURATION_VARIABLE);
  const base = {
    apiToken: readValue(TOKEN, SIGNPATH_TOKEN_VARIABLE, read(SIGNPATH_TOKEN_VARIABLE), "a token"),
    organizationId: readValue(
      ORGANIZATION,
      SIGNPATH_ORGANIZATION_VARIABLE,
      read(SIGNPATH_ORGANIZATION_VARIABLE),
      "an organization id (a GUID)",
    ).toLowerCase(),
    projectSlug: readValue(
      SLUG,
      SIGNPATH_PROJECT_VARIABLE,
      read(SIGNPATH_PROJECT_VARIABLE),
      "a slug",
    ),
    signingPolicySlug: readValue(
      SLUG,
      SIGNPATH_POLICY_VARIABLE,
      read(SIGNPATH_POLICY_VARIABLE),
      "a slug",
    ),
    timeoutSeconds: readTimeout(variable(SIGNPATH_TIMEOUT_VARIABLE)),
  };
  return holds(configuration)
    ? {
      ...base,
      artifactConfigurationSlug: readValue(
        SLUG,
        SIGNPATH_CONFIGURATION_VARIABLE,
        configuration,
        "a slug",
      ),
    }
    : base;
}
