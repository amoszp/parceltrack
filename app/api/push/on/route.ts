import { pushOnHandler } from '@/lib/server/handlers';

export const POST = (req: Request) => pushOnHandler(req);
