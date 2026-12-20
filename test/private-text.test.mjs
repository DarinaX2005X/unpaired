import {test} from 'node:test'
import assert from 'node:assert/strict'
import {privateDetail,removeDetails} from '../shared/private-text.mjs'
import {editableDraft} from '../src/submission.mjs'

test('local review can remove multiple likely identifiers without changing surrounding words',()=>{
  const wallet='utest1'+'q'.repeat(104)
  const link='http://127.0.0.1:4322/#claim/'+'x'.repeat(250)
  const original='I copied '+link+' instead of '+wallet+'.'
  assert.equal(privateDetail(original),'private link')
  assert.equal(removeDetails(original),'I copied [removed] instead of [removed].')
  assert.equal(privateDetail(removeDetails(original)),null)
  assert.equal(privateDetail(original),'private link')
  const answers={wording:original}
  assert.deepEqual(editableDraft({answers},'PRIVATE_TEXT'),{draft:answers,code:'PRIVATE_TEXT'})
})

test('recognizable wallet and private pass formats are distinct from a description of a task',()=>{
  for(const sample of ['sandbox-'+'a'.repeat(32)+'-'+'f'.repeat(32),'t1'+'a'.repeat(33),
    'zs1'+'p'.repeat(75),'u1'+'a'.repeat(103),'#pass/'+'a'.repeat(43),
    'uview1'+'a'.repeat(150),'#receipt/'+'x'.repeat(43),'0000-9999-AAAA-1111']){
    assert.ok(privateDetail(sample))
    assert.equal(removeDetails(sample),'[removed]')
  }
  for(const text of ['I expected utest1 at the start.', 'I sent 0.05 TAZ.', 'Lunch on Friday', 'In 2026-12-20']){
    assert.equal(privateDetail(text),null)
    assert.equal(removeDetails(text),text)
  }
})
