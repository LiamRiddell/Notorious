/// <reference lib="dom" />
/**
 * @module
 * The transport the page uses (ADR-0621): the same as `HttpTransport`, and when a comment is sent it
 * also sends the picture taken when the item was picked. The comment goes first and never waits for
 * the picture; the picture follows as its own request, and the panel shows it when the server tells
 * the page the thread changed. A picture that could not be taken, or a server that refuses it, costs
 * only the picture.
 */
import type { FeedbackCapture } from "../schema.ts";
import { HttpTransport, type Outcome } from "./client.ts";
import { takenPicture } from "./pictures.ts";

/**
 * An `HttpTransport` that sends the picked item's picture along with its comment.
 */
export class PicturedTransport extends HttpTransport {
  override async submit(capture: FeedbackCapture): Promise<Outcome<string>> {
    const picture = takenPicture(capture);
    const answer = await super.submit(capture);
    if (answer.ok) {
      const id = answer.value;
      picture.then(async (taken) => {
        if (taken !== null) await this.uploadPicture(id, taken);
      }).catch((error: unknown) => reportError(error));
    }
    return answer;
  }
}
