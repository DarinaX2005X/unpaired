/** @param {Record<string,string>} answers */
export function prepareAnswers(answers) {
  // The service accepts an empty optional answer. Preserve all nonblank text verbatim.
  return Object.fromEntries(Object.entries(answers).map(([id,value]) => [id,value.trim() ? value : '']))
}

// Only pre-commit validation failures allow replacing the blinded request.
// An uncertain outcome must keep all original recovery material intact.
/** @param {{answers:Record<string,string>}} pending @param {string} code */
export function editableDraft(pending,code) {
  if (['BAD_INPUT','REQUIRED','TOO_LARGE','PRIVATE_TEXT'].includes(code)) {
    return {draft:pending.answers,code}
  }
}
