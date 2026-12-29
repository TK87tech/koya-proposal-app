const LABEL: Record<string, [string, string]> = {
  draft: ['Draft', 'plain'], submitted: ['Waiting for approval', 'warn'], changes_requested: ['Changes requested', 'stop'], approved: ['Approved', 'good'],
  sending: ['Sending', 'warn'], sent: ['Sent', 'good'], failed: ['Not sent', 'stop'], uncertain: ['Not known if sent', 'stop'],
};
export function Status({ value, simulated }: { value: string; simulated?: boolean }) {
  const [text, tone] = LABEL[value] ?? [value, 'plain'];
  return <span className={`tag ${tone}`}>{text}{simulated ? ' (simulated)' : ''}</span>;
}
