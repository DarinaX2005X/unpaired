// Recognize accidental pastes before a request is built. These are format cues,
// not a Zcash decoder or a guarantee that prose cannot identify a person.
const rules = [
  {name:'private link', pattern:/(?:https?:\/\/[^\s#<>"']{1,255})?#(?:pass|claim|receipt|join)\/[\w-]{32,}/gi},
  {name:'wallet address', pattern:/\b(?:sandbox-[a-f0-9]{32}-[a-f0-9]{32}|(?:u|utest|zs|ztestsapling)1[02-9ac-hj-np-z]{52,}|(?:t1|t3|tm|t2)[1-9A-HJ-NP-Za-km-z]{33})\b/gi},
  {name:'wallet key', pattern:/\b(?:uview|uviewtest|uivk|uivktest|secret-extended-key-main|secret-extended-key-test)1[02-9ac-hj-np-z]{52,}\b/gi},
  {name:'memo phrase', pattern:/\b[0-9a-f]{4}(?:-[0-9a-f]{4}){3}\b/gi},
]

/** @param {string} value */
export function privateDetail(value) {
  for(const {name,pattern} of rules){
    pattern.lastIndex=0
    if(pattern.test(value))return name
  }
  return null
}

/** @param {string} value */
export function removeDetails(value) {
  for(const {pattern} of rules)value=value.replace(pattern,'[removed]')
  return value
}
