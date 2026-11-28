import type { Response } from 'express';

export interface SseClient {
  id: string;
  res: Response;
  deviceId: string;
}

export class SseHub {
  private readonly clients = new Map<string, SseClient>();

  public addClient(client: SseClient): void {
    this.clients.set(client.id, client);
  }

  public removeClient(clientId: string): void {
    this.clients.delete(clientId);
  }

  public broadcast(deviceId: string, eventName: string, data: unknown): void {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.clients.values()) {
      if (client.deviceId === deviceId || client.deviceId === '*') {
        client.res.write(payload);
      }
    }
  }
}
