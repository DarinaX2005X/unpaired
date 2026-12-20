// Kept local to the authenticated Research view. No participant IDs are linked across rounds.
/**
 * @param {import('../shared/types').Thread[]} threads
 * @param {import('../shared/types').Metric | null} metric
 * @param {import('../shared/types').Quote[]} quotes
 */
export function evidenceFor(threads, metric, quotes) {
  // A manual count has no membership list. Only show the author's explicit citations.
  if (!metric || !('questionId' in metric)) {
    const ids = new Set(quotes.map(q => q.threadId))
    return threads.filter(t => ids.has(t.id))
  }
  return threads.filter(t => metric.values.includes(t.answers[metric.questionId]))
}

/**
 * @param {import('../shared/types').Question | undefined} before
 * @param {import('../shared/types').Question | undefined} after
 */
export function matchingOptions(before, after) {
  if (!before || before.type !== after?.type) return false
  if (before.type === 'rating') return true
  if (before.type !== 'choice') return false
  const options = after.options ?? []
  return before.options?.length === options.length && before.options.every(o => options.includes(o))
}

/** @param {string} count @param {string} total @param {number} responses */
export function validCount(count, total, responses) {
  return /^\d+$/.test(count) && /^\d+$/.test(total) &&
    Number(total) > 0 && Number(count) <= Number(total) && Number(total) <= responses
}
