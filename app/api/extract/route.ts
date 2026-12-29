import { signedIn } from '@/lib/api';
import { AppError } from '@/lib/errors';
import { extractText, MAX_FILE } from '@/lib/extract';

export const POST = signedIn(async ({ req }) => {
  if (Number(req.headers.get('content-length')) > MAX_FILE + 10_000) throw new AppError(413, 'This file is larger than 4 MB. Paste the useful part as text.', 'file_too_large');
  let file: unknown;
  try { file = (await req.formData()).get('file'); } catch { /* answered below */ }
  if (!(file instanceof File)) throw new AppError(400, 'No file was received.', 'bad_input');
  return extractText(file.name, new Uint8Array(await file.arrayBuffer()));
}, false);
