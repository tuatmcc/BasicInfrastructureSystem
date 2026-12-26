import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseDisplayName } from './membership-certificate';

test('名簿の最初の表示名は、サーバーのニックネーム、Discord の表示名、ユーザー名の順に選ぶ', () => {
  const names = { nickname: 'サーバーの名前', providerDisplayName: 'Discord の名前', username: 'username' };
  assert.equal(chooseDisplayName(names), 'サーバーの名前');
  assert.equal(chooseDisplayName({ ...names, nickname: ' ' }), 'Discord の名前');
  assert.equal(chooseDisplayName({ ...names, nickname: null, providerDisplayName: null }), 'username');
});
