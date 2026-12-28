import { splitSentences } from './text';

/** No passage is longer than this, even a single run-on sentence. */
const MAX = 600;

const endsSentence = (text: string) => /[.!?۔؟:;]["')\]]?$/u.test(text);

/**
 * Splits text into passages of about one sentence.
 *
 * Passages are deliberately small: a passage is what a question is matched against, and a paragraph
 * that covers parking, pets and breakfast matches none of those questions well. The surrounding
 * passages are added back at retrieval time, so the answer still sees the context.
 *
 * A heading (a short line without closing punctuation) or a fragment of a few characters is kept
 * with the sentence that follows it.
 */
export function chunkText(text: string): string[] {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const units: string[] = [];
  for (const paragraph of paragraphs) {
    for (const sentence of splitSentences(paragraph)) {
      for (let i = 0; i < sentence.length; i += MAX) units.push(sentence.slice(i, i + MAX));
    }
  }

  const chunks: string[] = [];
  let carried = '';
  for (const unit of units) {
    const joined = carried ? `${carried}${endsSentence(carried) ? ' ' : '\n'}${unit}` : unit;
    if (joined.length > MAX) {
      chunks.push(carried);
      carried = unit;
      continue;
    }
    const isFragment = joined.length < 15 || (joined.length < 40 && !endsSentence(joined));
    if (isFragment) {
      carried = joined;
    } else {
      chunks.push(joined);
      carried = '';
    }
  }
  if (carried) {
    // A trailing fragment has nothing after it: attach it to the previous passage if it fits.
    const last = chunks.at(-1);
    if (last && last.length + carried.length + 1 <= MAX) chunks[chunks.length - 1] = `${last} ${carried}`;
    else chunks.push(carried);
  }
  return chunks;
}
