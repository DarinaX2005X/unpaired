// A review records independent group totals, never individual receipts or ticket IDs.
/** @param {Pick<import('./types').Study,'responses'|'memoTest'|'stats'>} study */
export function groupEvidence(study) {
  const {responses,memoTest,stats}=study
  return {
    responses,
    memo: memoTest && stats ? {confirmed:stats.confirmed,acknowledged:stats.acknowledged} : null
  }
}

/**
 * @param {ReturnType<typeof groupEvidence>} a
 * @param {ReturnType<typeof groupEvidence>} b
 */
export function sameGroup(a,b) {
  return a.responses===b.responses && a.memo?.confirmed===b.memo?.confirmed &&
    a.memo?.acknowledged===b.memo?.acknowledged
}

/**
 * @param {import('./types').Question | undefined} before
 * @param {import('./types').Question | undefined} after
 */
export function matchingOptions(before, after) {
  if (!before || before.type !== after?.type) return false
  if (before.type === 'rating') return true
  if (before.type !== 'choice') return false
  const options = after.options ?? []
  return before.options?.length === options.length && before.options.every(o => options.includes(o))
}
