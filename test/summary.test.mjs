import test from 'node:test'
import assert from 'node:assert/strict'
import {aggregateSummary} from '../src/aggregateSummary.mjs'

test('counts export uses only ordinal positions, known categories and aggregate numbers', () => {
  const privateText = 'private name and conversation'
  const study = {title:privateText, round:{ordinal:2,changeNote:privateText}, questions:[
    {type:'text',id:'t',prompt:privateText},
    {type:'choice',id:'c',options:[privateText,'other']},
    {type:'rating',id:'r'}
  ]}
  const threads = [{id:privateText,answers:{t:privateText,c:privateText,r:'3'},messages:[privateText]},
    {answers:{t:' ',r:'1'}}]
  assert.deepEqual(aggregateSummary(study,threads,'sandbox'),{
    format:'unpaired-counts-v1', environment:'sandbox', example:false, round:2, responses:2,
    questions:[
      {number:1,type:'text',answered:1,skipped:1},
      {number:2,type:'choice',answered:1,skipped:1,counts:[1,0]},
      {number:3,type:'rating',answered:2,skipped:0,counts:[1,0,1,0,0]}
    ]
  })
  assert.equal(aggregateSummary(study,[],'testnet').questions[2].answered,0)
  assert.throws(()=>aggregateSummary({...study,round:{ordinal:privateText}},threads,'testnet'))
})
