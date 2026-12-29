import type { ReactNode } from 'react';
import type { Failed } from './post';

/** What to do next, for each kind of failure. */
const NEXT: Record<string, string> = {
  pdf_failed: 'Press Send again. If it fails twice, open "Preview PDF" to see if the document itself is the problem.',
  send_failed: 'Check the client\'s email address, then press Send again. If you change the address, the new version needs a new approval.',
  send_uncertain: 'Look for the reference in the Sent folder, then record what you found. The app will not send it again before that.',
  sent_not_logged: 'Do not send it again. Wait 2 minutes and reload this page. The app will then ask you to check the Sent folder and record the result.',
  sending: 'Wait a moment, then reload the page to see the result.',
  approval_failed: 'Reload the page to see the current status. If it still says "Waiting for approval", approve it again.',
  ai_failed: 'Press the button again, or write the sections by hand. Your answers are saved.',
  db_down: 'Keep this page open so you do not lose your text. Wait a minute, then try the same action again.',
  unexpected: 'Keep this page open, then try again. If it happens again, give the error number to the person who runs this app.',
  offline: 'Keep this page open. Try again when you are connected.',
  signed_out: 'Your session ended. Sign in again in a new tab, then come back here and repeat the action. Your text stays on this page.',
  daily_limit: 'The limit protects the budget. You can still write and edit by hand.',
  own_proposal: 'Ask another approver to review it.',
  last_editor: 'Ask another approver, or ask the salesperson to make the last change.',
  not_approved: 'Submit the current version for approval first.',
  wrong_status: 'Reload the page to see the current status.',
  flag_gone: 'Reload the page to see the current checks.',
};

export function Problem({ error, children }: { error: Failed; children?: ReactNode }) {
  const next = NEXT[error.code];
  return (
    <div className="notice stop" role="alert">
      <p><strong>What happened</strong> {error.message}</p>
      {next && <p><strong>What to do next</strong> {next}{error.code === 'signed_out' && <> <a href="/sign-in" target="_blank" rel="noreferrer">Open the sign-in page</a></>}</p>}
      {children}
    </div>
  );
}
