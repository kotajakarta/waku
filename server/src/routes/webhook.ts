import { Router, type Request, type Response } from 'express';
import type { SseHub } from '../services/sseHub.js';

export function createWebhookRouter(sseHub: SseHub, webhookSecret?: string): Router {
  const router = Router();

  router.post('/gowa', (req: Request, res: Response): void => {
    if (webhookSecret) {
      const provided = req.headers['x-webhook-secret'];
      if (provided !== webhookSecret) {
        res.status(401).json({ error: 'Invalid webhook secret' });
        return;
      }
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const deviceId =
      (typeof body.device_id === 'string' && body.device_id) ||
      (typeof req.headers['x-device-id'] === 'string' && req.headers['x-device-id']) ||
      '*';

    sseHub.broadcast(deviceId, 'chat_update', {
      event: body.event ?? 'message',
      payload: body.payload ?? body,
      receivedAt: new Date().toISOString(),
    });

    res.json({ ok: true });
  });

  return router;
}
