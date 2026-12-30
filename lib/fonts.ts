import { readFileSync } from 'fs';
import { join } from 'path';
import * as fontkit from 'fontkit';

/** Full fonts, so names such as Anyanwụ print correctly. Hanken Grotesk has no naira sign, so what it lacks comes from Public Sans. */
export const fontFile = (file: string) => join(process.cwd(), 'assets', 'fonts', file);
export const FONTS = { regular: ['HankenGrotesk_400Regular.ttf', 'PublicSans_400Regular.ttf'], bold: ['HankenGrotesk_650SemiBold.ttf', 'PublicSans_600SemiBold.ttf'] } as const;

let known: Set<number> | undefined;
/** Characters that both the normal and the bold text can print, read from the font files themselves. */
function printable(): Set<number> {
  if (known) return known;
  const read = (files: readonly string[]) => new Set(files.flatMap((f) => (fontkit.create(readFileSync(fontFile(f))) as fontkit.Font).characterSet));
  const bold = read(FONTS.bold);
  return (known = new Set([...read(FONTS.regular)].filter((c) => bold.has(c))));
}

/** Pasted text often contains special spaces, special hyphens and invisible marks. The PDF prints the normal ones, so nobody has to hunt for them. */
export const printed = (text: string) => text.replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '').replace(/[\u2010\u2011]/g, '-').replace(/[\u2000-\u200a\u202f\u205f\u3000]/g, ' ');

/** The characters in a text that the PDF cannot print, each once. An invisible one is given by its number. */
export function unprintable(text: string): string[] {
  const all = printable();
  return [...new Set(printed(text).replace(/[\n\r\t]/g, ''))].filter((ch) => !all.has(ch.codePointAt(0)!))
    .map((ch) => (/[\p{C}\p{Z}\p{M}]/u.test(ch) ? `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}` : ch));
}
