import {test} from 'node:test'
import assert from 'node:assert/strict'
import {evidenceFor, matchingOptions, validCount} from '../src/roundEvidence.mjs'

const meaning = {id:'meaning',type:'choice',options:['intended','screen','other','unsure']}
const metric = {questionId:meaning.id,values:meaning.options.slice(1)}
const responses = answers => answers.map((value,i)=>({id:String(i),answers:{meaning:value},messages:[]}))

test('a finding selects original responses including uncertainty without merging the two cohorts',()=>{
  const before=responses(['screen','other','unsure','intended','screen','intended','other','intended','unsure','screen','screen','intended'])
  const after=responses(['screen','unsure',...Array(10).fill('intended')])
  before[0].messages.push({from:'participant',text:'intended'})
  assert.equal(evidenceFor(before,metric,[]).length,8)
  assert.deepEqual(evidenceFor(after,metric,[]).map(t=>t.answers.meaning),['screen','unsure'])
  assert.equal(evidenceFor([],metric,[]).length,0)
  assert.equal(evidenceFor(responses(['','other','intended']),metric,[]).length,1)
  assert.equal(evidenceFor(responses(Array(200).fill('unsure')),metric,[]).length,200)
})

test('manual counts only identify explicit citations, including repeated quotes from one thread',()=>{
  const group=responses(['screen','unsure'])
  assert.deepEqual(evidenceFor(group,{count:1,total:2},[]),[])
  assert.deepEqual(evidenceFor(group,null,[{threadId:'1'},{threadId:'1'}]),[group[1]])
  assert.equal(validCount('0','2',2),true)
  assert.equal(validCount('2','0',2),false)
  assert.equal(validCount('3','2',3),false)
  assert.equal(validCount('1','3',2),false)
  assert.equal(validCount('','2',2),false)
})

test('missing or replaced options do not read as zero responses after a change',()=>{
  assert.equal(matchingOptions(meaning,{...meaning,options:[...meaning.options].reverse()}),true)
  assert.equal(matchingOptions(meaning,{...meaning,options:['intended','new']}),false)
  assert.equal(matchingOptions(meaning,{...meaning,type:'rating'}),false)
  assert.equal(matchingOptions(meaning,undefined),false)
  assert.equal(matchingOptions({type:'rating'},{type:'rating'}),true)
})
