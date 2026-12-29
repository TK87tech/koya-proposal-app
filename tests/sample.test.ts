import { readFileSync } from 'fs';
import { extractText, getDocumentProxy } from 'unpdf';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import SamplePage from '../app/sample/page';
import { GET as PDF } from '../app/sample/pdf/route';
import { checkProposal } from '../lib/checks';
import { findGaps } from '../lib/intake';
import { SAMPLE, SAMPLE_INTAKE } from '../lib/sample';

afterEach(() => vi.unstubAllEnvs());
it('the page and the PDF work without a database, and both say it is made up', async () => {
  vi.stubEnv('DATABASE_URL', ''); const html = renderToStaticMarkup(SamplePage()); const r = await PDF();
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(await r.arrayBuffer())), { mergePages: true });
  for (const x of [html, text.replace(/\s+/g, ' ')]) { expect(x).toMatch(/Made-up example/); expect(x).toMatch(/Obi Foods/); expect(x).toContain('USD 6,000'); expect(x).toContain('4 weeks'); expect(x).not.toMatch(/10,000|ada\.obi@/); }
  expect(r.headers.get('content-type')).toBe('application/pdf'); expect(html).toContain('href="/sample/pdf"');
});
it('the sample passes the same checks as a real proposal', () => { expect(findGaps(SAMPLE_INTAKE)).toEqual([]); expect(checkProposal(SAMPLE_INTAKE, SAMPLE.sections, []).filter((f) => f.severity === 'block')).toEqual([]); });
it('the daily cron calls the health check', () => expect(JSON.parse(readFileSync('vercel.json', 'utf8')).crons).toEqual([{ path: '/api/health', schedule: '0 5 * * *' }]));
