import { currentSender, SendRefused, simulatedSender, type Sender } from './email';
import { AppError } from './errors';
import { makeCheckedPdf as makePdf } from './pdf';
import { TEST_NOTE, type SendTools } from './proposals';

/** Failures that a signed-in person can cause on purpose, for the tests and the video. Off unless ALLOW_FAILURE_TESTS is "true". */
export type Failure = 'document' | 'approval' | 'email' | 'timeout' | 'log';
export const failureTestsOn = () => process.env.ALLOW_FAILURE_TESTS === 'true';

export function readFailure(raw: unknown, possible: Failure[]): Failure | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (!failureTestsOn()) throw new AppError(403, 'Failure tests are switched off.', 'failure_tests_off');
  if (!possible.includes(raw as Failure)) throw new AppError(400, 'This failure cannot be tested here.', 'bad_input');
  return raw as Failure;
}

/** Contacts nobody. In Gmail mode a drill uses it, so a drill can never send a real email. */
const nobody: Sender = async () => ({ id: 'drill' });

/** The normal tools, or, for a drill, tools that fail on purpose and never include a real sender. */
export function sendTools(failure: Failure | null): SendTools {
  if (!failure) return { makePdf, send: currentSender() };
  const simulated = (process.env.EMAIL_MODE || 'simulated') === 'simulated', send = simulated ? simulatedSender : nobody, test = { drill: true, note: simulated ? '' : TEST_NOTE };
  if (failure === 'document') return { ...test, makePdf, send, beforeDocument: () => { throw new Error('simulated failure'); } };
  if (failure === 'email') return { ...test, makePdf, send: async () => { throw new SendRefused('The address was refused (simulated failure)'); } };
  // The email is accepted, but the answer never arrives. This is the case where a second try would send twice.
  if (failure === 'timeout') return { ...test, makePdf, send: async (e) => { await send(e); throw new Error('No answer in time (simulated failure).'); } };
  return { ...test, makePdf, send, beforeRecord: () => { throw new Error('simulated failure'); } };
}
