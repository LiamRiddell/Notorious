/**
 * @module
 * The two requests that carry pictures (ADR-0621): `POST /items/<id>/images?role=&alt=` with the
 * picture's bytes as the body, and `GET /items/<id>/images/<picture id>` that answers them. They
 * sit behind the same host, origin and token checks as every other request. The body is capped
 * before and while it is read, its type is read from its bytes by the store, and a picture is sent
 * back with a type that cannot be sniffed into anything else and a policy that runs nothing.
 */
import { ArgumentError, LimitExceededError } from "@notorious/validation/errors";
import { FEEDBACK_IMAGE_LIMITS, FEEDBACK_IMAGE_ROLES, type FeedbackImageRole } from "./images.ts";
import type { FeedbackStore } from "./store.ts";

/**
 * What the routes need of the server around them.
 */
export interface ImageRouteParts {
  readonly store: FeedbackStore;
  /**
   * Tells the pages the store changed.
   */
  readonly refresh: () => Promise<void>;
  /**
   * The answer to a request for JSON, with its headers.
   */
  readonly json: (request: Request, body: unknown, status: number) => Response;
  /**
   * The headers that let a loopback page read an answer.
   */
  readonly cors: (request: Request) => Record<string, string>;
}

/**
 * Reads a request's body as bytes, refusing one past the picture limit before or while it is read.
 */
export async function readPictureBody(request: Request): Promise<Uint8Array> {
  // A declared length over the limit is refused unread; a body that grows past it is cut off.
  const limit = FEEDBACK_IMAGE_LIMITS.bytes;
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > limit) {
    throw new LimitExceededError({ message: "the picture is larger than the limit" });
  }
  const reader = request.body?.getReader();
  if (reader === undefined) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new LimitExceededError({ message: "the picture is larger than the limit" });
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    throw new ArgumentError({ message: "the address is not written correctly", cause: error });
  }
}

function roleOf(url: URL): FeedbackImageRole {
  const asked = url.searchParams.get("role") ?? "attached";
  const role = FEEDBACK_IMAGE_ROLES.find((known) => known === asked);
  if (role === undefined) {
    throw new ArgumentError({ message: "the role of a picture is not known" });
  }
  return role;
}

/**
 * Answers a request that stores or reads a picture, or null for any other request.
 */
export async function routeImages(
  request: Request,
  url: URL,
  parts: ImageRouteParts,
): Promise<Response | null> {
  // Only the two picture routes are answered here; every other address belongs to the server.
  const found = /^\/items\/([^/]+)\/images(?:\/([^/]+))?$/.exec(url.pathname);
  if (found === null) return null;
  const itemId = decoded(found[1] ?? "");
  const imageId = found[2] === undefined ? undefined : decoded(found[2]);
  if (request.method === "POST" && imageId === undefined) {
    const role = roleOf(url);
    const alt = (url.searchParams.get("alt") ?? "").slice(0, FEEDBACK_IMAGE_LIMITS.alt);
    const bytes = await readPictureBody(request);
    const image = await parts.store.addImage(itemId, bytes, { role, alt, by: "owner" });
    await parts.refresh();
    return parts.json(request, { id: image.id }, 201);
  }
  if (request.method === "GET" && imageId !== undefined) {
    const { image, bytes } = await parts.store.images.read(itemId, imageId);
    return new Response(bytes.slice().buffer, {
      headers: {
        ...parts.cors(request),
        "content-type": image.mime,
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "private, max-age=3600",
      },
    });
  }
  return null;
}
