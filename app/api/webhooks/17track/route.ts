import { seventeenWebhookHandler } from '@/lib/server/handlers';

export const POST = (req: Request) => seventeenWebhookHandler(req);
