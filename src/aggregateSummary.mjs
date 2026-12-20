// Construct the download from numbers and fixed vocabulary only. Even study
// titles, option labels and finding statements can contain participant text.
/**
 * @param {import('../shared/types').Study} study
 * @param {import('../shared/types').Thread[]} threads
 * @param {import('../shared/types').Mode} mode
 */
export function aggregateSummary(study, threads, mode) {
  const ordinal = study.round.ordinal
  if (!Number.isSafeInteger(ordinal) || ordinal < 1) throw Error('Invalid round')
  return {
    format: 'unpaired-counts-v1',
    environment: mode === 'testnet' ? 'testnet' : 'sandbox',
    example: study.example === true,
    round: ordinal,
    responses: threads.length,
    questions: study.questions.map((q, index) => {
      const values = threads.map(t => t.answers[q.id]).filter(v => typeof v === 'string' && v.trim())
      const totals = {number:index + 1, answered:values.length, skipped:threads.length - values.length}
      if (q.type === 'text') return {...totals, type:'text'}
      const choices = q.type === 'rating' ? ['1','2','3','4','5'] : q.options
      if (!choices || !['rating','choice'].includes(q.type)) throw Error('Unknown question')
      return {...totals, type:q.type, counts:choices.map(value => values.filter(v => v === value).length)}
    })
  }
}
