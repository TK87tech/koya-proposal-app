import { createServer as http, type Server } from 'http';
import { createServer as tcp, type AddressInfo, type Server as TcpServer, type Socket } from 'net';

/** Stand-ins for Claude and Gmail on this computer. The app's real code and the real libraries talk to them, but nothing leaves. */
const listen = (s: Server | TcpServer) => new Promise<number>((ok) => s.listen(0, '127.0.0.1', () => ok((s.address() as AddressInfo).port)));

export interface Answer { status?: number; body?: unknown; stop?: string; hangUp?: boolean }
export const GOOD = { introduction: 'Thank you for speaking with us.', scope: 'One shared inbox.', approach: 'We will start with your team.', deliverables: '- Automation workflow.', material_used: [], questions: [] };
export async function fakeClaude() {
  const got: { headers: Record<string, unknown>; body: any }[] = [], answers: Answer[] = [];
  const s = http((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; }).on('end', () => {
      got.push({ headers: req.headers, body: JSON.parse(raw) });
      const a = answers.shift() ?? { body: GOOD };
      if (a.hangUp) { req.socket.destroy(); return; }
      res.writeHead(a.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(a.status ? { type: 'error', error: { type: 'some_error', message: 'details with sk-ant-test-key' } } : {
        id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-test-model', stop_reason: a.stop ?? 'end_turn', stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 340 },
        content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? GOOD) }],
      }));
    });
  });
  return { url: `http://127.0.0.1:${await listen(s)}`, got, answers, stop: () => new Promise((ok) => { s.closeAllConnections(); s.close(ok); }) };
}

export type Mishap = '' | 'no-greeting' | 'bad-login' | 'bad-address' | 'bad-message' | 'drop-at-login' | 'silent-after-data' | 'drop-after-data' | 'closing-after-data' | 'drop-second-connection';
export async function fakeGmail() {
  const box: string[] = [], state = { mishap: '' as Mishap, connections: 0 }, open = new Set<Socket>();
  const s = tcp((c) => {
    open.add(c); c.on('close', () => open.delete(c)).on('error', () => {});
    const n = ++state.connections, bad = state.mishap; let data = false, buf = '';
    if (bad === 'no-greeting') return;
    if (bad === 'drop-second-connection' && n % 2 === 0) { c.destroy(); return; }
    c.write('220 stand-in\r\n');
    c.on('data', (d) => {
      buf += d.toString('latin1');
      for (;;) {
        if (data) {
          const end = buf.indexOf('\r\n.\r\n'); if (end < 0) return;
          const message = buf.slice(0, end); buf = buf.slice(end + 5); data = false;
          if (bad === 'bad-message') { c.write('552 5.7.0 blocked\r\n'); continue; }
          box.push(message); // Accepted, whatever happens to the answer.
          if (bad === 'silent-after-data') continue;
          if (bad === 'drop-after-data') { c.destroy(); return; }
          if (bad === 'closing-after-data') { c.end('421 4.7.0 closing'); return; }
          c.write('250 ok\r\n'); continue;
        }
        const at = buf.indexOf('\r\n'); if (at < 0) return;
        const line = buf.slice(0, at).toUpperCase(); buf = buf.slice(at + 2);
        if (line.startsWith('EHLO')) c.write('250-stand-in\r\n250 AUTH PLAIN\r\n');
        else if (line.startsWith('AUTH')) { if (bad === 'drop-at-login') { c.destroy(); return; } c.write(bad === 'bad-login' ? '535 5.7.8 bad credentials for someone@example.com\r\n' : '235 ok\r\n'); }
        else if (line.startsWith('RCPT') && bad === 'bad-address') c.write('550 5.1.1 no such user\r\n');
        else if (line.startsWith('DATA')) { data = true; c.write('354 go\r\n'); }
        else if (line.startsWith('QUIT')) c.end('221 bye\r\n');
        else c.write('250 ok\r\n');
      }
    });
  });
  const port = await listen(s);
  return { port, box, state, server: { host: '127.0.0.1', port, secure: false, connectionTimeout: 400, greetingTimeout: 400, socketTimeout: 400 }, stop: () => new Promise((ok) => { for (const c of open) c.destroy(); s.close(ok); }) };
}
