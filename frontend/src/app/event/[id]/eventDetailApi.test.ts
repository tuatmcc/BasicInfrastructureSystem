import assert from 'node:assert/strict';
import test from 'node:test';
import { createCommunityClient, createMemberClient } from '@/lib/client';
import { loadEventDetail } from './eventDetailApi';

const people = [{ userId: 'user-1' }, { userId: null }, { userId: 'user-2' }];

// API の応答だけを置き換えて、loadEventDetail を動かす
const load = async (respond: { reactions: () => Response; search: () => Response }) => {
  const original = { fetch: globalThis.fetch, error: console.error };
  let searchedIds: unknown;
  console.error = () => {};
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/permission-certificate')) return Response.json({ certificate: 'certificate' });
    if (path.endsWith('/reactions')) return respond.reactions();
    searchedIds = JSON.parse(String(init?.body)).userIds;
    return respond.search();
  };
  try {
    const memberClient = createMemberClient();
    const detail = await loadEventDetail({ memberClient, communityClient: createCommunityClient(memberClient) }, 'event-1');
    return { detail, searchedIds };
  } finally {
    Object.assign(globalThis, { fetch: original.fetch });
    console.error = original.error;
  }
};

test('ログインしたことのある人だけを、member に問い合わせる', async () => {
  const { detail, searchedIds } = await load({
    reactions: () => Response.json({ people }),
    search: () => Response.json([{ userId: 'user-1' }]),
  });
  assert.deepEqual(searchedIds, ['user-1', 'user-2']);
  assert.deepEqual(detail, { summary: { people }, activeMembers: [{ userId: 'user-1' }] });
});

test('member から取得できないときは、0 人ではなく null にする', async () => {
  const failures = {
    '権限がない': () => Response.json({}, { status: 403 }),
    '壊れている': () => Response.json({}, { status: 500 }),
    '届かない': () => { throw new TypeError('fetch failed'); },
  };
  for (const [reason, search] of Object.entries(failures)) {
    const { detail } = await load({ reactions: () => Response.json({ people }), search });
    assert.deepEqual(detail, { summary: { people }, activeMembers: null }, reason);
  }
});

test('community から取得できないときは、理由を返し、member には問い合わせない', async () => {
  const { detail, searchedIds } = await load({
    reactions: () => Response.json({}, { status: 403 }),
    search: () => Response.json([]),
  });
  assert.deepEqual(detail, { error: '管理者権限がないため、リアクション集計は表示できません。' });
  assert.equal(searchedIds, undefined);
});
