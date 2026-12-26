import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildMessageReactionSummary,
    collectDiscordUserIds,
    EventMessageRecord,
    LinkedPerson,
    ReactionUsersByEmoji,
} from './service';
import type { CommunityMessage } from '../../../lib/community/type';

const eventMessage: EventMessageRecord = {
    id: 'event-1',
    channelId: '123456789012345678',
    messageId: '223456789012345678',
    content: '参加確認',
    createdBy: 'admin-1',
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
};

const discordMessage: CommunityMessage = {
    id: eventMessage.messageId,
    channelId: eventMessage.channelId,
    content: eventMessage.content,
    createdAt: eventMessage.createdAt,
    author: {
        id: '323456789012345678',
        username: 'bot',
        displayName: null,
        bot: true,
    },
    reactions: [
        { emoji: '✅', count: 2 },
        { emoji: '🍱', count: 1 },
    ],
};

const reactionUsersByEmoji: ReactionUsersByEmoji[] = [
    {
        emoji: '✅',
        count: 2,
        users: [
            { id: '423456789012345678', username: 'taro', displayName: 'Taro', bot: false },
            { id: '523456789012345678', username: 'hanako', displayName: null, bot: false },
        ],
    },
    {
        emoji: '🍱',
        count: 1,
        users: [
            { id: '423456789012345678', username: 'taro', displayName: 'Taro', bot: false },
        ],
    },
];

const linkedPeople: LinkedPerson[] = [{
    discordUserId: '423456789012345678',
    userId: 'user-1',
    discordNickname: 'たろう',
    discordRoles: ['Member', 'Developer'],
}];

test('collectDiscordUserIds deduplicates users across reactions', () => {
    assert.deepEqual(collectDiscordUserIds(reactionUsersByEmoji), [
        '423456789012345678',
        '523456789012345678',
    ]);
});

test('複数のリアクションをした人は 1 人にまとまり、ログインしたことのある人には userId が付く', () => {
    const summary = buildMessageReactionSummary(
        eventMessage,
        discordMessage,
        reactionUsersByEmoji,
        linkedPeople,
    );

    assert.deepEqual(summary.reactions, [{ emoji: '✅', count: 2 }, { emoji: '🍱', count: 1 }]);
    assert.deepEqual(summary.people, [
        {
            discordUserId: '423456789012345678',
            discordUsername: 'taro',
            discordGlobalName: 'Taro',
            discordNickname: 'たろう',
            discordRoles: ['Member', 'Developer'],
            reactions: ['✅', '🍱'],
            userId: 'user-1',
        },
        {
            discordUserId: '523456789012345678',
            discordUsername: 'hanako',
            discordGlobalName: null,
            discordNickname: null,
            discordRoles: [],
            reactions: ['✅'],
            userId: null,
        },
    ]);
});
