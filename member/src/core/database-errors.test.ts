import assert from 'node:assert/strict'
import test from 'node:test'
import { DrizzleQueryError } from 'drizzle-orm/errors'
import { conflictFromDatabase } from './database-errors'

// Drizzle が投げる形（元のエラーを包んだもの）を作る
const fromDrizzle = (original: object) =>
  new DrizzleQueryError('insert ...', [], Object.assign(new Error('database error'), original))

test('表にない一意の決まりに反したときは、一般的な重複の応答にする', () => {
  assert.equal(
    conflictFromDatabase(fromDrizzle({ code: '23505', constraint: 'some_other_unique' }))?.code,
    'application_conflict',
  )
})

test('対応を決めていないエラーは変換しない（呼び出し元がそのまま投げ直す）', () => {
  assert.equal(conflictFromDatabase(fromDrizzle({ code: '23514', constraint: 'members_some_check' })), null)
  assert.equal(conflictFromDatabase(fromDrizzle({ code: '23514' })), null)
  assert.equal(conflictFromDatabase(new Error('network')), null)
  assert.equal(conflictFromDatabase(undefined), null)
})
