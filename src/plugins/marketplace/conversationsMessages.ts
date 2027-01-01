import { DEFAULT_LOCALE, messageBundleContribution } from '../../domain/schema/i18n';
import type { Contribution } from '../../domain/schema/plugin/contribution';

/**
 * **The Conversations catalog, in the source language.** The namespace is the PLUGIN ID, so a third
 * party can translate what it does not own.
 */
export const CONVERSATIONS_NAMESPACE = 'com.microteia.conversations';

export const CONVERSATIONS_MESSAGES: Record<string, string> = {
  'package.name': 'Conversations',
  'package.category': 'Productivity',
  'package.description': 'An inbox for the WhatsApp messages people send to this organization, answered by the team from the workspace.',
  'package.summary': 'People write to the WhatsApp number of the organization and the team answers from here: each contact in one conversation, with a queue, tags, someone responsible for each one, internal notes and a retention period.',
  'nav.group.communication': 'Communication',
  'nav.inbox': 'Conversations',
  'nav.channels': 'Conversation channels',
  'tags.list': 'Conversation tags',
  'overview.body': '**Conversations** brings the WhatsApp messages people send to the organization into the workspace.\n\n- A new contact enters the **queue**, and only one person takes each conversation.\n- Whoever writes again within the period you choose is asked whether it is the **same subject**.\n- The team can ask the contact to **confirm who they are**, by the portal or by a code sent by email.\n- **Internal notes** stay with the team; the contact never sees them.\n- Messages and files are erased after the **retention period**, or at once when the contact asks.\n- The number and the account at Meta are **yours**: Meta charges you directly.',
  'overview.needs': 'What you need',
  'overview.needs.value': 'A Meta app with the WhatsApp Cloud API and a number that is not in use in the WhatsApp app',
  'overview.limit': 'Reply window',
  'overview.limit.value': '24 hours after the last message of the contact, a rule of WhatsApp',
  'permission.read': 'Read conversations',
  'permission.read.description': 'Read every conversation of the organization with its contacts, files included.',
  'permission.reply': 'Reply to conversations',
  'permission.reply.description': 'Take conversations from the queue, reply, write notes, transfer and close.',
  'permission.manage': 'Manage conversations',
  'permission.manage.description': 'Configure the channels, act on conversations other people are handling and erase the data of a contact.',
  'settings.section.title': 'Conversations',
  'settings.section.description': 'How the organization handles the people who write to it.',
  'settings.continue': 'Ask whether it is the same subject within (hours)',
  'settings.continue.description': 'When someone writes again within this period after a conversation was closed, they are asked whether it continues that one. Zero never asks.',
  'settings.retention': 'Keep conversations for (days)',
  'settings.retention.description': 'Counted from the last message. After that the conversation, its messages and its files are erased.',
  'settings.notice': 'First message notice',
  'settings.notice.description': 'Sent once to each new contact, for example with a link to the privacy notice. Empty sends nothing.',
  'settings.identityLink': 'Confirm identity by the portal link',
  'settings.identityLink.description': 'The person signs in to the portal and confirms that the number is theirs.',
  'settings.identityCode': 'Confirm identity by a code sent by email',
  'settings.identityCode.description': 'The code goes to the portal guest registered with that number. It needs the sign-in link by email turned on in the portal, and an email account for notifications.',
  'settings.identityDays': 'A confirmed identity is valid for (days)',
  'settings.identityDays.description': 'After that the person has to confirm again. Losing access to the portal ends it at once.',
};

export const conversationsMessagesContribution = (): Contribution =>
  messageBundleContribution({ locale: DEFAULT_LOCALE, namespace: CONVERSATIONS_NAMESPACE, messages: CONVERSATIONS_MESSAGES });
