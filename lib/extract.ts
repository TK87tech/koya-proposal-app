import { AppError } from './errors';

export const MAX_FILE = 4_000_000, MAX_TEXT = 30_000;

/** Reads the text of a supporting file. The file itself is not kept. */
export async function extractText(name: string, bytes: Uint8Array): Promise<{ text: string; cut: boolean }> {
  if (bytes.length > MAX_FILE) throw new AppError(413, 'This file is larger than 4 MB. Paste the useful part as text.', 'file_too_large');
  const kind = name.toLowerCase().split('.').pop();
  let text: string;
  try {
    if (kind === 'txt' || kind === 'md') text = new TextDecoder().decode(bytes);
    else if (kind === 'docx') text = (await (await import('mammoth')).extractRawText({ buffer: Buffer.from(bytes) })).value;
    else if (kind === 'pdf') { const { extractText: read, getDocumentProxy } = await import('unpdf'); text = (await read(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text; }
    else throw new AppError(415, 'Use a .txt, .md, .docx or .pdf file.', 'file_type');
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(422, 'This file could not be read. It may be damaged or locked. Paste the text instead.', 'file_unreadable');
  }
  text = text.replace(/\0/g, '').replace(/\r\n?/g, '\n').trim();
  if (!text) throw new AppError(422, 'No text was found in this file. A scanned document is only a picture. Paste the text instead.', 'file_empty');
  return { text: text.slice(0, MAX_TEXT), cut: text.length > MAX_TEXT };
}
