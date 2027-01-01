import type { MarketplacePlugin } from '../../domain/entities/MarketplacePlugin';
import { nav, navGroup, settingsSection } from '../contributionBuilders';
import { accessPermissionContribution } from '../../domain/schema/access';
import { conversationsMessagesContribution } from './conversationsMessages';
import { conversationsPtBrContribution } from './conversationsMessagesPtBr';

const message = (key: string): string => `@com.microteia.conversations/${key}`;

/**
 * **Conversations** — the switch that turns on the inbox for people who write to the organization.
 *
 * Like the AI Assistant, the extension carries the DECISION and almost nothing else. The reserved
 * collections, the two pages and the transport belong to the kernel; what this package owns is the menu
 * entries, the permissions, the settings and `backend.functions`: the four Cloud Functions leave the
 * package baseline and are deployed only in the projects of organizations that installed it. Turning it
 * off stops the webhook from accepting messages.
 */
export const conversationsPlugin: MarketplacePlugin = {
  manifest: {
    id: 'com.microteia.conversations',
    version: '1.2.0',
    kernel: '^2.0.0',
    name: message('package.name'),
    description: message('package.description'),
    category: message('package.category'),
    publisher: { name: 'Microteia' },
    contributes: [
      conversationsMessagesContribution(),
      conversationsPtBrContribution(),
      accessPermissionContribution({
        id: 'conversation-inbox.read',
        name: message('permission.read'),
        description: message('permission.read.description'),
      }),
      accessPermissionContribution({
        id: 'conversation-inbox.reply',
        name: message('permission.reply'),
        description: message('permission.reply.description'),
        requires: ['conversation-inbox.read'],
      }),
      accessPermissionContribution({
        id: 'conversation-inbox.manage',
        name: message('permission.manage'),
        description: message('permission.manage.description'),
        requires: ['conversation-inbox.reply'],
      }),
      navGroup({ key: 'communication', label: message('nav.group.communication'), order: 6 }),
      nav({
        key: 'conversation-inbox',
        label: message('nav.inbox'),
        icon: 'chat3',
        order: 6,
        group: 'communication',
        requiredPermissions: ['conversation-inbox.read'],
      }),
      nav({
        key: 'conversation-channels',
        label: message('nav.channels'),
        icon: 'smartphone',
        order: 7,
        group: 'communication',
        requiredPermissions: ['conversation-inbox.manage'],
      }),
      settingsSection({
        key: 'conversations',
        title: message('settings.section.title'),
        description: message('settings.section.description'),
        icon: 'chat3',
        order: 37,
        properties: [
          {
            key: 'conversations.continueWithinHours',
            label: message('settings.continue'),
            description: message('settings.continue.description'),
            type: 'number',
            default: 72,
            min: 0,
            max: 720,
            scopes: ['tenant'],
          },
          {
            key: 'conversations.retentionDays',
            label: message('settings.retention'),
            description: message('settings.retention.description'),
            type: 'number',
            default: 365,
            min: 1,
            max: 3650,
            scopes: ['tenant'],
          },
          {
            key: 'conversations.firstContactNotice',
            label: message('settings.notice'),
            description: message('settings.notice.description'),
            type: 'text',
            default: '',
            scopes: ['tenant'],
          },
          {
            key: 'conversations.identityPortalLink',
            label: message('settings.identityLink'),
            description: message('settings.identityLink.description'),
            type: 'boolean',
            default: true,
            scopes: ['tenant'],
          },
          {
            key: 'conversations.identityCode',
            label: message('settings.identityCode'),
            description: message('settings.identityCode.description'),
            type: 'boolean',
            default: true,
            scopes: ['tenant'],
          },
          {
            key: 'conversations.identityValidForDays',
            label: message('settings.identityDays'),
            description: message('settings.identityDays.description'),
            type: 'number',
            default: 90,
            min: 1,
            max: 365,
            scopes: ['tenant'],
          },
        ],
      }),
    ],
    backend: {
      // The names spelled out, as an author outside would write them. `backendShape.test.ts` compares
      // them with what `functions/index.ts` exports.
      functions: ['conversationWebhook', 'onConversationEvent', 'manageConversations', 'sweepConversations'],
      // The inbox lists by status, newest first; "Mine" narrows it to one person, and tags narrow both.
      indexes: [
        {
          collectionGroup: 'conversationThreads',
          queryScope: 'COLLECTION',
          fields: [
            { fieldPath: 'status', order: 'ASCENDING' },
            { fieldPath: 'lastMessageAt', order: 'DESCENDING' },
          ],
        },
        {
          collectionGroup: 'conversationThreads',
          queryScope: 'COLLECTION',
          fields: [
            { fieldPath: 'assigneeId', order: 'ASCENDING' },
            { fieldPath: 'status', order: 'ASCENDING' },
            { fieldPath: 'lastMessageAt', order: 'DESCENDING' },
          ],
        },
        {
          collectionGroup: 'conversationThreads',
          queryScope: 'COLLECTION',
          fields: [
            { fieldPath: 'tagIds', arrayConfig: 'CONTAINS' },
            { fieldPath: 'status', order: 'ASCENDING' },
            { fieldPath: 'lastMessageAt', order: 'DESCENDING' },
          ],
        },
        {
          collectionGroup: 'conversationThreads',
          queryScope: 'COLLECTION',
          fields: [
            { fieldPath: 'tagIds', arrayConfig: 'CONTAINS' },
            { fieldPath: 'assigneeId', order: 'ASCENDING' },
            { fieldPath: 'status', order: 'ASCENDING' },
            { fieldPath: 'lastMessageAt', order: 'DESCENDING' },
          ],
        },
      ],
    },
  },
  summary: message('package.summary'),
  overview: {
    type: 'stack',
    gap: 'lg',
    children: [
      { type: 'markdown', content: message('overview.body') },
      {
        type: 'keyValue',
        items: [
          { label: message('overview.needs'), value: message('overview.needs.value') },
          { label: message('overview.limit'), value: message('overview.limit.value') },
        ],
      },
    ],
  },
  // The tags are ordinary organization data: this only declares where they live.
  tagLists: [{ collection: 'conversationTags', label: message('tags.list') }],
  workflows: [],
};
