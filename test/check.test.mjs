// Pure parts of tools/verify/check.mjs: option parsing, output parsing, status
// aggregation and exit codes. No child process is started.
import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_SUITES, EXIT, STATUS, aggregate, chainStatus, failureExcerpt, parseArgs, parseCargo, parseSteps, parseTap, rustStatus, stepStatus, unitStatus, wslPath } from '../tools/verify/check.mjs'
import { redactPatterns } from '../tools/verify/lib.mjs'

const tap = (counts, extra = '') => extra + Object.entries({ tests: 0, suites: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0, ...counts })
  .map(([k, v]) => `# ${k} ${v}`).join('\n') + '\n# duration_ms 1234.5\n'

test('the runner selects the default suites and adds or narrows them on request', () => {
  assert.deepEqual(parseArgs([]).suites, [...DEFAULT_SUITES])
  assert.deepEqual(parseArgs(['--rust']).suites, ['unit', 'experiment', 'chain-offline', 'rust'])
  assert.deepEqual(parseArgs(['--all']).suites, ['unit', 'experiment', 'chain-offline', 'reliability', 'rust'])
  const cohort = parseArgs(['--cohort', '30'])
  assert.equal(cohort.cohort, 30)
  assert.ok(cohort.suites.includes('reliability'))
  assert.deepEqual(parseArgs(['--only', 'chain-offline,unit']).suites, ['unit', 'chain-offline'])
  assert.deepEqual(parseArgs(['--only=rust', '--wsl-distro', 'Ubuntu']).suites, ['rust'])
  assert.deepEqual(parseArgs(['--only', 'unit', '--cohort=8']).suites, ['unit', 'reliability'])
  for (const bad of [['--cohort', '5'], ['--cohort', '101'], ['--cohort', '1e2'], ['--only', 'live'], ['--only'], ['--online'], ['--wsl-distro', 'a b'], ['--rust-env']]) {
    assert.throws(() => parseArgs(bad), Error, bad.join(' '))
  }
})

test('TAP counters come from the final summary and a failure names the failing tests', () => {
  const passing = tap({ tests: 93, pass: 93 }, '# Subtest: nested\n    # tests 2\n    # pass 2\n')
  assert.deepEqual(unitStatus(0, parseTap(passing)), { status: STATUS.pass, reason: '93 of 93 tests passed' })
  const failing = 'ok 1 - first\nnot ok 2 - a store written in one mode is refused in the other\n  ---\n  error: \'Missing expected exception.\'\n  ...\n    not ok 1 - nested detail\n' + tap({ tests: 3, pass: 2, fail: 1 })
  const parsed = parseTap(failing)
  assert.deepEqual(parsed.failures, ['a store written in one mode is refused in the other'])
  const status = unitStatus(1, parsed)
  assert.equal(status.status, STATUS.fail)
  assert.match(status.reason, /^1 failed and 0 cancelled of 3 tests: a store written/)
  assert.deepEqual(failureExcerpt(failing), ['not ok 2 - a store written in one mode is refused in the other', "  error: 'Missing expected exception.'"])
  assert.equal(unitStatus(1, parseTap(tap({ tests: 4, pass: 3, cancelled: 1 }))).status, STATUS.fail)
  assert.equal(unitStatus(0, parseTap(tap({ tests: 0 }))).status, STATUS.fail)
  assert.equal(unitStatus(1, parseTap(tap({ tests: 2, pass: 2 }))).status, STATUS.fail, 'non-zero exit is never green')
  assert.equal(parseTap('random output\n'), null)
  assert.equal(unitStatus(0, null).status, STATUS.fail, 'missing summary is never green')
  assert.match(unitStatus(0, parseTap(tap({ tests: 5, pass: 4, skipped: 1 }))).reason, /4 of 5 tests passed \(1 skipped\)/)
})

test('step summaries from the experiment and reliability scripts decide their status', () => {
  const ok = 'Unpaired verification experiment\nPASS  start  12 ms\nPASSED  17 passed, 0 failed in 20.8 s\n'
  assert.deepEqual(stepStatus(0, parseSteps(ok)), { status: STATUS.pass, reason: '17 of 17 steps passed' })
  const bad = 'PASS  start  1 ms\nFAIL  two separate origins  report returned 500\nFAILED  1 passed, 1 failed in 3.0 s\n'
  const status = stepStatus(1, parseSteps(bad))
  assert.equal(status.status, STATUS.fail)
  assert.match(status.reason, /1 of 2 steps failed, first: two separate origins/)
  assert.equal(stepStatus(0, parseSteps('REFUSED  Refusing --host\nFAILED  0 passed, 0 failed in 0.1 s\n')).status, STATUS.fail)
  assert.equal(stepStatus(1, parseSteps(ok)).status, STATUS.fail, 'exit code must agree')
  assert.equal(stepStatus(130, null).status, STATUS.fail)
})

test('the offline record check passes only on OFFLINE with exit code 0 and no failed line', () => {
  const ok = 'Evidence files\n  PASS  Both files.\n  PASS  Branch.\n\nResult: OFFLINE. The evidence files are consistent.\n'
  assert.equal(chainStatus(0, ok).status, STATUS.pass)
  assert.match(chainStatus(0, ok).reason, /2 of 2 checks/)
  assert.equal(chainStatus(3, 'Evidence files\n  FAIL  Branch.\n\nResult: INVALID. Missing.\n').status, STATUS.fail)
  assert.equal(chainStatus(0, 'Result: VERIFIED. live\n').status, STATUS.fail, 'only the offline mode is expected here')
})

test('cargo results are summed and missing tools are UNAVAILABLE rather than failures', () => {
  const two = 'running 13 tests\ntest result: ok. 13 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out\n' +
    'test result: ok. 2 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out\n'
  assert.deepEqual(parseCargo(two), { ok: true, passed: 15, failed: 0, ignored: 1, binaries: 2 })
  assert.equal(rustStatus(0, two).status, STATUS.pass)
  assert.equal(rustStatus(101, 'test result: FAILED. 12 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out\n').status, STATUS.fail)
  assert.equal(rustStatus(101, 'error: no matching package named `tonic` found\nnote: offline mode (via `--offline`) can sometimes cause surprising resolution failures').status, STATUS.unavailable)
  assert.equal(rustStatus(101, 'error: linker `cc` not found').status, STATUS.unavailable)
  assert.equal(rustStatus(101, 'error[E0308]: mismatched types').status, STATUS.fail, 'a build error is a failure')
})

test('aggregation: only PASS everywhere exits 0, any FAIL exits 1, otherwise UNAVAILABLE exits 2', () => {
  const r = (name, status, selected = true) => ({ name, status, selected })
  const skippedOff = r('rust', STATUS.skipped, false)
  assert.equal(aggregate([r('unit', STATUS.pass), r('experiment', STATUS.pass), skippedOff]).exitCode, EXIT.passed)
  assert.equal(aggregate([r('unit', STATUS.pass), r('rust', STATUS.unavailable)]).exitCode, EXIT.unavailable)
  assert.equal(aggregate([r('unit', STATUS.fail), r('rust', STATUS.unavailable)]).exitCode, EXIT.failed)
  assert.equal(aggregate([r('unit', STATUS.pass), r('rust', STATUS.skipped)]).exitCode, EXIT.unavailable, 'a selected suite that did not run is not green')
  assert.equal(aggregate([skippedOff]).exitCode, EXIT.unavailable, 'nothing selected is not green')
  assert.equal(aggregate([r('unit', STATUS.pass)], { interrupted: true }).exitCode, EXIT.interrupted)
  assert.deepEqual(aggregate([r('unit', STATUS.fail), r('experiment', STATUS.pass), skippedOff]).counts, { pass: 1, fail: 1, unavailable: 0, skipped: 0 })
  assert.deepEqual([EXIT.passed, EXIT.failed, EXIT.unavailable], [0, 1, 2])
})

test('WSL paths and masking of child output', () => {
  assert.equal(wslPath('C:\\Users\\me\\repo\\tools\\taz'), '/mnt/c/Users/me/repo/tools/taz')
  assert.equal(wslPath('D:/x/y'), '/mnt/d/x/y')
  assert.equal(wslPath('/home/me/env.sh'), '/home/me/env.sh')
  const secret = 'Q2hhbmdlZC1zZWNyZXQtMTIzNDU2Nzg5MGFiY2RlZg'
  const text = `invite http://127.0.0.1:5000/join#${secret} token=${secret} ?code=abc12345 Bearer ${secret} utest1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq unpaired-verify-AbC123xyz9`
  const masked = redactPatterns(text)
  assert.ok(!masked.includes(secret), masked)
  assert.ok(!masked.includes('abc12345') && !masked.includes('utest1q') && !masked.includes('AbC123xyz9'), masked)
  assert.equal(redactPatterns('PASS  two separate origins with separate roles  147 ms'), 'PASS  two separate origins with separate roles  147 ms')
})
