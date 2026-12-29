import { randomBytes } from 'crypto';

/** An error whose message is safe and useful to show to the person using the app. */
export class AppError extends Error {
  constructor(public status: number, message: string, public code = 'error', public extra: Record<string, unknown> = {}) {
    super(message);
  }
}
export const newErrorId = () => 'E-' + randomBytes(3).toString('hex').toUpperCase();

export function isDbDown(e: unknown): boolean {
  const code = String((e as { code?: string })?.code ?? '');
  const msg = String((e as Error)?.message ?? '');
  return /^(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EPIPE|EAI_AGAIN|57P0\d|08\d\d\d|53300|XX000)$/.test(code) ||
    /connection timeout|Connection terminated|not currently accepting connections|timeout expired|timeout exceeded when trying to connect|ECONNREFUSED/i.test(msg);
}
