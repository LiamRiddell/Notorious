/**
 * @module
 * How long an agent's session lives (ADR-0665). After SESSION_IDLE_MS without a request a session
 * lets go of its board connections, which releases its locks and presence, and lives on; with no
 * event stream open it ends after SESSION_END_MS. An open stream counts as the agent being there,
 * and the time away counts from the stream's close.
 */
import { logFailure } from "@notorious/validation/errorReports";
import type { AgentSession } from "./session.ts";

/**
 * How long a session may go unused before it is closed and its locks released.
 */
export const SESSION_IDLE_MS = 30 * 60_000;

/**
 * How long a session may go unused before it ends, with no event stream open (ADR-0665). After
 * SESSION_IDLE_MS it has already let go of its locks and presence.
 */
export const SESSION_END_MS = 12 * 60 * 60_000;

/**
 * How long a session has been away: since its last request or the close of its event stream,
 * never negative when the clock moved back.
 */
export function awayFor(session: AgentSession, now: number): number {
  return Math.max(0, now - Math.max(session.lastActive, session.streamClosedAt));
}

/**
 * The session away the longest, when it is past SESSION_IDLE_MS with no event stream open, which
 * a full gateway ends to make room.
 */
export function idlestSession(
  sessions: Iterable<AgentSession>,
  now: number,
): AgentSession | undefined {
  let found: AgentSession | undefined;
  for (const session of sessions) {
    if (session.streaming || awayFor(session, now) <= SESSION_IDLE_MS) continue;
    if (found === undefined || awayFor(session, now) > awayFor(found, now)) found = session;
  }
  return found;
}

/**
 * Lets go of the board connections of every session unused for longer than SESSION_IDLE_MS, and
 * calls `end` for each one away longer than SESSION_END_MS with no event stream open.
 */
export function sweepSessions(
  sessions: Iterable<AgentSession>,
  now: number,
  end: (session: AgentSession) => void,
): void {
  for (const session of [...sessions]) {
    // A clock that moved back would keep a session for the hours it moved.
    if (session.lastActive > now) session.lastActive = now;
    if (session.streamClosedAt > now) session.streamClosedAt = now;
    if (awayFor(session, now) > SESSION_END_MS && !session.streaming) end(session);
    else if (now - session.lastActive > SESSION_IDLE_MS) {
      void session.release().catch((error) => logFailure(error, "agent"));
    }
  }
}
