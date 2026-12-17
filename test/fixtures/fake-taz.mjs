// Offline stand-in for the native taz CLI. It never touches a network or a wallet.
// The working directory holds scenario.json (the reply per action) and calls.jsonl.
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'

const argv = process.argv.slice(2)
const action = argv.at(-1)
let input = ''
process.stdin.setEncoding('utf8')
for await (const chunk of process.stdin) input += chunk
appendFileSync('calls.jsonl', JSON.stringify({argv, input}) + '\n')
const plan = JSON.parse(readFileSync('scenario.json', 'utf8'))[action] ??
  {out: '{"error":"operation failed"}', code: 1}
let body = {}
try { body = JSON.parse(input) } catch {}
let out = typeof plan.out === 'string' ? plan.out : JSON.stringify(plan.out ?? null)
// $txid echoes the requested ID; $next derives a distinct, deterministic payment ID.
out = out.replaceAll('$txid', body.txid ?? '')
  .replaceAll('$next', createHash('sha256').update(body.txid ?? '').digest('hex'))
  .repeat(plan.repeat ?? 1)
process.stdout.write(out, () => {
  // A hanging process keeps its partial output until the adapter kills it.
  if (plan.hang) setInterval(() => {}, 1000)
  else process.exit(plan.code ?? 0)
})
