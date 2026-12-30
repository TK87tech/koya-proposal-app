/** The main button for sending and approving. While a failure is selected it says that it runs a test, so nobody expects a real email. */
export function ActionButton({ label, busyLabel, busy, disabled, failure, again = false, simulated, real = 'send for real', onClick }: { label: string; busyLabel: string; busy: boolean; disabled: boolean; failure: string; again?: boolean; simulated: boolean; real?: string; onClick: () => void }) {
  const text = failure ? (busy ? 'Running the test' : again ? 'Repeat the test' : 'Run the test') : busy ? busyLabel : `${label}${simulated ? ' (simulated)' : ''}`;
  return <>{failure && <p className="muted small">Choose &#39;No, run normally&#39; to {simulated ? 'send normally' : real}.</p>}<button className="main" disabled={disabled} onClick={onClick}>{text}</button></>;
}
