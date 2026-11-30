import type { PrismaClient } from '@prisma/client';
import { decryptSecret } from '../lib/crypto.js';
import {
  createGowaClient,
  type GowaClient,
  type GowaClientConfig,
  type GowaDownloadedMedia,
  type GowaMediaResult,
} from './gowaClient.js';

export interface DynamicGowaClient extends GowaClient {
  invalidate(): void;
}

export function createDynamicGowaClient(
  prisma: PrismaClient,
  encryptionKey: string,
  fallbackConfig: GowaClientConfig
): DynamicGowaClient {
  let cachedClient: GowaClient | null = null;
  let activeBaseUrl = fallbackConfig.baseUrl.replace(/\/+$/, '');

  async function resolveClient(): Promise<GowaClient> {
    if (cachedClient) return cachedClient;

    try {
      const activeServer = await prisma.gowaServer.findFirst({
        where: { isActive: true },
        orderBy: { updatedAt: 'desc' },
      });

      if (activeServer) {
        const username = activeServer.usernameEncrypted
          ? decryptSecret(activeServer.usernameEncrypted, encryptionKey)
          : '';
        const password = activeServer.passwordEncrypted
          ? decryptSecret(activeServer.passwordEncrypted, encryptionKey)
          : '';
        activeBaseUrl = activeServer.baseUrl.replace(/\/+$/, '');
        cachedClient = createGowaClient({
          baseUrl: activeBaseUrl,
          username,
          password,
        });
        return cachedClient;
      }
    } catch {
      // Fall back to .env configuration if DB lookup fails
    }

    activeBaseUrl = fallbackConfig.baseUrl.replace(/\/+$/, '');
    cachedClient = createGowaClient(fallbackConfig);
    return cachedClient;
  }

  return {
    get baseUrl(): string {
      return activeBaseUrl;
    },

    invalidate(): void {
      cachedClient = null;
    },

    async listDevices(): Promise<unknown> {
      return (await resolveClient()).listDevices();
    },

    async createDevice(deviceId: string): Promise<unknown> {
      return (await resolveClient()).createDevice(deviceId);
    },

    async deleteDevice(deviceId: string): Promise<unknown> {
      return (await resolveClient()).deleteDevice(deviceId);
    },

    async getDeviceStatus(deviceId: string): Promise<unknown> {
      return (await resolveClient()).getDeviceStatus(deviceId);
    },

    async getLoginQr(deviceId: string): Promise<unknown> {
      return (await resolveClient()).getLoginQr(deviceId);
    },

    async logoutDevice(deviceId: string): Promise<unknown> {
      return (await resolveClient()).logoutDevice(deviceId);
    },

    async reconnectDevice(deviceId: string): Promise<unknown> {
      return (await resolveClient()).reconnectDevice(deviceId);
    },

    async getChats(deviceId, params): Promise<unknown> {
      return (await resolveClient()).getChats(deviceId, params);
    },

    async getChatMessages(deviceId, chatJid, params): Promise<unknown> {
      return (await resolveClient()).getChatMessages(deviceId, chatJid, params);
    },

    async sendMessage(deviceId, payload): Promise<unknown> {
      return (await resolveClient()).sendMessage(deviceId, payload);
    },

    async sendImage(deviceId, payload): Promise<unknown> {
      return (await resolveClient()).sendImage(deviceId, payload);
    },

    async sendFile(deviceId, payload): Promise<unknown> {
      return (await resolveClient()).sendFile(deviceId, payload);
    },

    async sendVideo(deviceId, payload): Promise<unknown> {
      return (await resolveClient()).sendVideo(deviceId, payload);
    },

    async sendAudio(deviceId, payload): Promise<unknown> {
      return (await resolveClient()).sendAudio(deviceId, payload);
    },

    async editMessage(deviceId, messageId, payload): Promise<unknown> {
      return (await resolveClient()).editMessage(deviceId, messageId, payload);
    },

    async getGroupInfo(deviceId, groupId): Promise<unknown> {
      return (await resolveClient()).getGroupInfo(deviceId, groupId);
    },

    async reactMessage(deviceId, messageId, payload): Promise<unknown> {
      return (await resolveClient()).reactMessage(deviceId, messageId, payload);
    },

    async revokeMessage(deviceId, messageId, payload): Promise<unknown> {
      return (await resolveClient()).revokeMessage(deviceId, messageId, payload);
    },

    async markMessageRead(deviceId, messageId, payload): Promise<unknown> {
      return (await resolveClient()).markMessageRead(deviceId, messageId, payload);
    },

    async getContacts(deviceId): Promise<unknown> {
      return (await resolveClient()).getContacts(deviceId);
    },

    async getGroups(deviceId): Promise<unknown> {
      return (await resolveClient()).getGroups(deviceId);
    },

    async getNewsletters(deviceId): Promise<unknown> {
      return (await resolveClient()).getNewsletters(deviceId);
    },

    async getAvatar(deviceId, phone): Promise<unknown> {
      return (await resolveClient()).getAvatar(deviceId, phone);
    },

    async updateAvatar(deviceId, payload): Promise<unknown> {
      return (await resolveClient()).updateAvatar(deviceId, payload);
    },

    async checkUserOnWhatsApp(deviceId, phone): Promise<{ is_on_whatsapp: boolean }> {
      return (await resolveClient()).checkUserOnWhatsApp(deviceId, phone);
    },

    async sendChatPresence(deviceId, phone, action): Promise<unknown> {
      return (await resolveClient()).sendChatPresence(deviceId, phone, action);
    },

    async downloadMessageMedia(
      deviceId: string,
      messageId: string,
      phone: string
    ): Promise<GowaDownloadedMedia> {
      return (await resolveClient()).downloadMessageMedia(deviceId, messageId, phone);
    },

    async fetchMedia(mediaUrl: string): Promise<GowaMediaResult> {
      return (await resolveClient()).fetchMedia(mediaUrl);
    },
  };
}
