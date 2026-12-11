export type UserRole = 'ADMIN' | 'USER';

export interface UserDevice {
  id: string;
  gowaDeviceId: string;
  label: string;
  phoneJid: string | null;
  canSend: boolean;
}

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  devices: UserDevice[];
}

export interface AdminUserRecord {
  id: string;
  username: string;
  email: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  deviceAccess: Array<{
    id: string;
    deviceId: string;
    canSend: boolean;
    device: {
      id: string;
      gowaDeviceId: string;
      label: string;
      phoneJid: string | null;
    };
  }>;
}

export interface DeviceRecord {
  id: string;
  gowaDeviceId: string;
  label: string;
  phoneJid: string | null;
  createdAt?: string;
}

export interface GowaServerRecord {
  id: string;
  name: string;
  baseUrl: string;
  usernameMasked: string;
  hasCredentials: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceStatus {
  device_id: string;
  is_connected: boolean;
  is_logged_in: boolean;
}

export interface ChatItem {
  jid: string;
  name: string;
  last_message_time: string;
  ephemeral_expiration?: number;
  archived?: boolean;
  is_pinned?: boolean;
  pinned_at?: string | null;
  marked_unread?: boolean;
  is_unread?: boolean;
  is_saved_contact?: boolean;
  contact_notes?: string | null;
  unread_count?: number;
  last_message?: string;
}

export interface MessageReaction {
  emoji: string;
  sender_jid: string;
  sender_display_name?: string;
  is_from_me?: boolean;
  timestamp?: string;
}

export type MessageReceiptStatus = 'pending' | 'sent' | 'delivered' | 'read';
export type TypingPresenceState = 'typing' | 'recording';

export interface MessageItem {
  id: string;
  chat_jid: string;
  sender_jid: string;
  sender_display_name?: string;
  content: string;
  timestamp: string;
  is_from_me: boolean;
  media_type?: string;
  filename?: string;
  url?: string;
  file_length?: number;
  reactions?: MessageReaction[];
  quoted_message_id?: string;
  quoted_sender_jid?: string;
  quoted_sender_name?: string;
  quoted_content?: string;
  context_metadata?: string | Record<string, unknown>;
  ack?: number | string;
  status?: string;
  is_read?: boolean;
  is_edited?: boolean;
  edited?: boolean;
}

export interface GlobalSearchHit {
  chatJid: string;
  chatName: string;
  messageId: string;
  content: string;
  timestamp: string;
  senderName: string;
  isFromMe: boolean;
}

export interface ContactItem {
  jid: string;
  name: string;
}

export interface GroupParticipantItem {
  jid: string;
  name: string;
  isAdmin: boolean;
  isSuperAdmin: boolean;
}

export interface GroupInfoRecord {
  jid: string;
  name: string;
  topic: string;
  participantCount: number;
  participants: GroupParticipantItem[];
}

export interface ContactLabelItem {
  id: string;
  name: string;
  color: string;
  contactCount?: number;
}

export type ContactSapaan = 'Bapak' | 'Ibu';

export interface CrmContactRecord {
  id: string;
  jid: string;
  name: string;
  sapaan?: ContactSapaan | null;
  namaBc?: string | null;
  notes: string | null;
  labels: ContactLabelItem[];
}

export interface ChatTemplateRecord {
  id: string;
  title: string;
  category: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface BroadcastRecipientRecord {
  id: string;
  jid: string;
  name: string;
  status: string;
  errorMessage: string | null;
  sentAt: string | null;
}

export interface BroadcastCampaignRecord {
  id: string;
  name: string;
  message: string;
  status: string;
  minDelaySec: number;
  maxDelaySec: number;
  batchSize: number;
  batchSizeMax?: number;
  batchPauseSec: number;
  batchPauseMaxSec?: number;
  useInvisibleChars: boolean;
  useSpintax: boolean;
  appendUniqueSuffix: boolean;
  validateNumber?: boolean;
  simulateTyping?: boolean;
  dailyLimit?: number;
  enforceQuietHours?: boolean;
  activeStartHour?: number;
  activeEndHour?: number;
  cooldownHours?: number;
  shuffleRecipients?: boolean;
  totalCount: number;
  sentCount: number;
  failedCount: number;
  skippedCount?: number;
  createdAt: string;
  completedAt: string | null;
  recipients?: BroadcastRecipientRecord[];
}

export interface BroadcastBlacklistRecord {
  id: string;
  jid: string;
  reason: string | null;
  createdAt: string;
}

export interface AiCliPresetRecord {
  id: string;
  label: string;
  command: string;
  defaultArgs: string[];
  description: string;
  available: boolean;
}

export interface AiCliConfigRecord {
  id: string;
  name: string;
  preset: string;
  connectionType: 'local' | 'ssh';
  command: string;
  args: string[];
  systemPrompt: string;
  useKnowledgeBase: boolean;
  knowledgeBase: string;
  sshHost: string | null;
  sshPort: number;
  sshUsername: string | null;
  sshAuthType: 'password' | 'private_key';
  hasSshSecret?: boolean;
  hasSshPassphrase?: boolean;
  timeoutSec: number;
  isActive: boolean;
}

export interface SenderAgentMap {
  [gowaMessageId: string]: {
    name: string;
    username: string;
  };
}

export interface PinnedMessageRecord {
  id: string;
  deviceId: string;
  chatJid: string;
  messageId: string;
  senderJid: string;
  senderName: string;
  content: string;
  mediaType: string | null;
  filename: string | null;
  messageTime: string | null;
  note: string | null;
  pinnedByUserId: string;
  pinnedAt: string;
  pinnedByUser?: {
    id: string;
    name: string;
    username: string;
  };
}

export interface StatusItemRecord {
  id: string;
  sender_jid: string;
  sender_name: string;
  content: string;
  timestamp: string;
  is_from_me: boolean;
  media_type?: string;
  filename?: string;
  has_media: boolean;
}

export interface StatusGroupRecord {
  sender_jid: string;
  sender_name: string;
  latest_timestamp: string;
  is_from_me: boolean;
  items: StatusItemRecord[];
}
