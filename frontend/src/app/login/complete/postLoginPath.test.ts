import assert from 'node:assert/strict'
import test from 'node:test'
import { getPostLoginPath } from './postLoginPath'

test('ログイン後は、権限と在籍状態に合ったページを開く', () => {
  assert.equal(getPostLoginPath({ permissions: ['event.manage'], memberStatus: null }), '/')
  assert.equal(getPostLoginPath({ permissions: ['member.read_private'], memberStatus: 'active' }), '/admin/members')
  assert.equal(getPostLoginPath({ permissions: [], memberStatus: 'active' }), '/me')
  for (const memberStatus of ['pending', 'rejected', 'withdrawn', null]) {
    assert.equal(getPostLoginPath({ permissions: [], memberStatus }), '/join')
  }
})
