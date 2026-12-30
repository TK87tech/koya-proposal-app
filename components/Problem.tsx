import type { ReactNode } from 'react';
import type { Failed } from './post';

/** What to do next, for each kind of failure. */
const NEXT: Record<string, string> = {
  pdf_failed: 'Send it again. If it fails twice, open "Preview PDF" to see if the document itself is the problem.',
  send_failed: 'Check the client\'s email address, then send it again. If you change the address, the new version needs a new approval.',
  send_uncertain: 'Look for the reference in the Sent folder, then record what you found. The app will not send it again before that.',
  earlier_unresolved: 'Answer the question about the earlier email on this page. Then you can send this version.',
  test_open: 'Press "Close the test" on this page. If the button is not there yet, wait 2 minutes and reload the page.',
  only_a_test: 'Press "Close the test". Then you can send for real.',
  old_version: 'Share the current version instead.',
  sent_not_logged: 'Do not send it again. Wait 2 minutes and reload this page. The app will then ask you to check the Sent folder and record the result.',
  made_up_address: 'Press "Edit the answers" and change the client\'s email. The new version needs a new approval.',
  left_out: 'Edit the marked text, then submit it for approval again.',
  sending: 'Wait a moment, then reload the page to see the result.',
  approval_failed: 'Reload the page to see the current status. If it still says "Waiting for approval", approve it again.',
  ai_failed: 'Press the button again, or write the sections by hand. Your answers are saved.',
  ai_unknown_form: 'Wait a minute, then press "Open the saved proposal" below. Do not enter the answers again.',
  ai_unknown: 'Wait a minute and reload this page. If there is still no draft, press "Write the draft". Your answers are saved.',
  ai_key: 'Tell the person who runs this app. Until then, you can write the sections by hand.',
  ai_limit: 'Try again later, or write the sections by hand. Your answers are saved.',
  ai_request: 'Tell the person who runs this app. Until then, you can write the sections by hand.',
  ai_refused: 'Look for anything unusual in the answers and the supporting material, then try again. You can also write the sections by hand.',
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
