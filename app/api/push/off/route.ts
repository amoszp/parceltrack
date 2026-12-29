import { pushOffHandler } from '@/lib/server/handlers';

export const POST = (req: Request) => pushOffHandler(req);
