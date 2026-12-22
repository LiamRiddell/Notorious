/**
 * @module
 * `@notorious/storage/remote`: what every remote storage adapter shares (#1447, ADR-0333), so the
 * S3-compatible and WebDAV adapters hold to the same fence. It checks the endpoint a person gave
 * before anything is sent (`parseRemoteEndpoint`), sends each request without following a
 * redirect and with a deadline and a size limit (`sendRemote`), reads a server's XML with no
 * entity expansion (`readXml`), and refuses a backend that overwrites a file it was asked to
 * create only if absent (`checkRefusesOverwrite`). It reaches the network only through the
 * `fetch` an adapter is given, and names no `Deno` API.
 */
export {
  type EndpointProblem,
  type EndpointRules,
  hostSkeleton,
  imitatesProvider,
  KNOWN_PROVIDER_DOMAINS,
  MAX_ENDPOINT_LENGTH,
  parseRemoteEndpoint,
  type RemoteEndpoint,
  StorageEndpointError,
} from "./src/remote/remoteEndpoint.ts";
export {
  MAX_LISTED_ENTRIES,
  MAX_LISTING_BYTES,
  type RemoteHooks,
} from "./src/remote/remoteHooks.ts";
export {
  type Fetcher,
  MAX_ERROR_BODY_BYTES,
  REMOTE_TIMEOUT_MS,
  type RemoteAnswer,
  type RemoteLimits,
  type RemoteRequest,
  sendRemote,
  SLOWEST_UPLOAD_BYTES_PER_MS,
} from "./src/remote/remoteRequest.ts";
export {
  childNamed,
  childrenNamed,
  readXml,
  XML_LIMITS,
  type XmlElement,
  type XmlLimits,
} from "./src/remote/xmlReader.ts";
export {
  checkRefusesOverwrite,
  type OverwriteProbe,
  probeName,
  type ProbeOutcome,
  StorageOverwritesError,
} from "./src/remote/overwriteCheck.ts";
