import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { currentVersion, fingerprint, readState, whatsNew, writeState } from './version.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'och-version-'))
const LOG = '# Changelog\n\n## 0.3.0 - Three\n\n- c1\n- c2\n\n## 0.2.0 - Two\n\n- b\n\n## 0.1.0 - One\n\n- a\n'

test('reads the version and the news newer than the one you had', () => {
  const root = tmp()
  fs.writeFileSync(path.join(root, 'CHANGELOG.md'), LOG)
  assert.equal(currentVersion(root), '0.3.0')
  assert.deepEqual(whatsNew(root, '0.1.0').map((n) => n.version), ['0.3.0', '0.2.0'])
  assert.deepEqual(whatsNew(root, '0.3.0'), [])
  assert.deepEqual(whatsNew(root, null, 1)[0].lines, ['- c1', '- c2'])   // unknown: the latest only, with max 1
})

test('notices a change in the code even without git, and remembers what was built', () => {
  const root = tmp()
  fs.mkdirSync(path.join(root, 'backend'))
  fs.writeFileSync(path.join(root, 'backend', 'a.py'), 'x = 1\n')
  fs.writeFileSync(path.join(root, 'CHANGELOG.md'), LOG)
  assert.equal(readState(root), null)
  writeState(root)
  assert.equal(readState(root).code, fingerprint(root))
  assert.equal(readState(root).version, '0.3.0')
  fs.writeFileSync(path.join(root, 'backend', 'a.py'), 'x = 22\n')
  assert.notEqual(readState(root).code, fingerprint(root))
})
