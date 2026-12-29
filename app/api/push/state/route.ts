import { pushStateHandler } from '@/lib/server/handlers';

export const POST = (req: Request) => pushStateHandler(req);
