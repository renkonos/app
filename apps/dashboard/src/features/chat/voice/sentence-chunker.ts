/**
 * Splits a growing assistant reply into sentence- and clause-sized chunks for TTS.
 *
 * The chat client exposes the *cumulative* assistant text on every render, not
 * per-token deltas, so a caller tracks how many characters it has already
 * spoken (`consumed`) and passes that offset back in. `takeSentences` returns
 * the sentences or clauses that have completed since then and the new offset; the
 * trailing incomplete fragment is deliberately left unconsumed so a mid-word
 * or mid-number buffer never gets spoken early. When the stream ends,
 * `flushRemainder` emits whatever fragment is left.
 *
 * A sentence completes at terminal punctuation (`.`/`!`/`?`, with any trailing
 * closing quote/bracket) that is *followed by whitespace* — the whitespace is
 * the proof that the next sentence has begun, which is what keeps "3.14" and
 * "Dr. Smith" from being split mid-buffer. A newline run also completes a
 * chunk (list items, headings).
 *
 * To minimize Time-To-First-Audio (TTFA) on long initial phrases, if an unsplit
 * fragment grows beyond 30 characters and contains a clause boundary
 * (`,`, `;`, `:`, `—`), the clause is also chunked for early speech playback.
 */
export type TakeResult = {
  sentences: string[];
  consumed: number;
};

// A boundary is terminal punctuation proven complete by trailing whitespace
// (the whitespace is what stops "3.14"/"Dr. Smith" splitting mid-buffer), or a
// newline run.
const BOUNDARY = /(?:[.!?]+["'”’)\]]*(?=\s)|\n+)\s*/g;
const CLAUSE_BOUNDARY = /(?:[,;:—]|--)\s+/g;
const MIN_CLAUSE_LENGTH = 30;

export function takeSentences(full: string, consumed: number): TakeResult {
  const pending = full.slice(consumed);
  const sentences: string[] = [];
  let end = 0;
  BOUNDARY.lastIndex = 0;
  for (
    let match = BOUNDARY.exec(pending);
    match !== null;
    match = BOUNDARY.exec(pending)
  ) {
    const boundaryEnd = match.index + match[0].length;
    const chunk = pending.slice(end, boundaryEnd).trim();
    if (chunk) sentences.push(chunk);
    end = boundaryEnd;
  }

  // If no terminal sentence boundary was found in the rest of pending,
  // check if the pending fragment is long enough to yield an early clause chunk.
  if (end === 0 && pending.length >= MIN_CLAUSE_LENGTH) {
    CLAUSE_BOUNDARY.lastIndex = 0;
    let clauseMatch = CLAUSE_BOUNDARY.exec(pending);
    while (clauseMatch !== null) {
      const clauseEnd = clauseMatch.index + clauseMatch[0].length;
      if (clauseMatch.index >= 18) {
        const chunk = pending.slice(0, clauseEnd).trim();
        if (chunk) {
          sentences.push(chunk);
          end = clauseEnd;
          break;
        }
      }
      clauseMatch = CLAUSE_BOUNDARY.exec(pending);
    }
  }

  return { sentences, consumed: consumed + end };
}

/** Emit the leftover fragment at stream end (empty if only whitespace remains). */
export function flushRemainder(full: string, consumed: number): string[] {
  const rest = full.slice(consumed).trim();
  return rest ? [rest] : [];
}
