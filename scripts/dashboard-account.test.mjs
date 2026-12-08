import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_USER, passwordProblem, userName } from './dashboard-account.mjs'

test('the user name is admin when left empty, or the one you type', () => {
  assert.equal(DEFAULT_USER, 'admin')
  for (const empty of ['', '   ', undefined]) assert.equal(userName(empty), 'admin')
  assert.equal(userName('  carlos '), 'carlos')
  assert.equal(userName('me@home.dev'), 'me@home.dev')
})

test('a user name with spaces or odd characters is refused', () => {
  for (const bad of ['two words', 'semi;colon', 'x'.repeat(65), 'quote"s']) assert.equal(userName(bad), null)
})

test('the password is typed twice; any non-empty one is accepted', () => {
  assert.equal(passwordProblem('', ''), 'The password cannot be empty')
  assert.equal(passwordProblem('one', 'two'), 'The passwords do not match')
  assert.equal(passwordProblem('1', '1'), '')
  assert.equal(passwordProblem(' spaced pass ', ' spaced pass '), '')
})
