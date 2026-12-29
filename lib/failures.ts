import { currentSender, SendRefused } from './email';
import { AppError } from './errors';
import { makePdf } from './pdf';
import type { SendTools } from './proposals';

/** Failures that a signed-in person can cause on purpose, for the tests and the video. Off unless ALLOW_FAILURE_TESTS is "true". */
export type Failure = 'document' | 'approval' | 'email' | 'timeout' | 'log';
export const failureTestsOn = () => process.env.ALLOW_FAILURE_TESTS === 'true';

export function readFailure(raw: unknown, possible: Failure[]): Failure | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (!failureTestsOn()) throw new AppError(403, 'Failure tests are switched off.', 'failure_tests_off');
  if (!possible.includes(raw as Failure)) throw new AppError(400, 'This failure cannot be tested here.', 'bad_input');
  return raw as Failure;
}

/** The normal tools, with one of them broken when a failure is being tested. The rest of the sending code does not know. */
export function sendTools(failure: Failure | null): SendTools {
  const send = currentSender();
  if (failure === 'document') return { send, makePdf: async () => { throw new Error('simulated failure'); } };
  if (failure === 'email') return { makePdf, send: async () => { throw new SendRefused('the address was refused (simulated failure)'); } };
  // The email is accepted, but the answer never arrives. This is the case where a second try would send twice.
  if (failure === 'timeout') return { makePdf, send: async (e) => { await send(e); throw new Error('No answer in time (simulated failure).'); } };
  if (failure === 'log') return { makePdf, send, beforeRecord: () => { throw new Error('simulated failure'); } };
  return { makePdf, send };
}
