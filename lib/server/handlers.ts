/**
 * API logic as plain Web Request → Response functions. The files under app/api
 * only forward to these, so the same code runs in Next and in node:test.
 */
import {
  AccountsUnavailable, clearedSessionCookie, clientInfo, forgetToken, login, logout,
  readToken, sessionCookie, signup, verify, type User,
} from './accounts.ts';
import { OpError, getStore } from './store.ts';
import { validateTracking } from '../utils/validation.ts';
import { followEdited, lookupTracking, mapSeventeenTrack } from '../tracking/api.ts';
import { STATUS_CONFIG, STATUS_PROGRESS } from '../utils/status.ts';
import { shortDate } from '../utils/dates.ts';
import type { Order } from '../../types/index.ts';

const MAX_BODY = 1_000_000;

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

const error = (status: number, message: string, headers?: Record<string, string>) => json({ error: message }, status, headers);

/**
 * Reads a JSON body. Requiring application/json means a cross-site HTML form
 * can't post here (it would need a CORS preflight, which is never granted).
 */
async function readJson(req: Request): Promise<any> {
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) throw new HttpError(415, 'JSON body required');
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'body too large');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, 'invalid JSON');
  }
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Runs a handler and turns known errors into the right status code. */
async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpError) return error(err.status, err.message);
    if (err instanceof AccountsUnavailable) {
      console.error('[auth] accounts service unavailable:', err.message);
      return error(503, 'accounts service unavailable');
    }
    if (err instanceof OpError) return error(400, err.message);
    console.error('[api]', err);
    return error(500, 'internal error');
  }
}

async function requireUser(req: Request): Promise<User> {
  const token = readToken(req);
  const user = token ? await verify(token) : null;
  if (!user) throw new HttpError(401, 'login required');
  return user;
}

// ---------- session ----------

export const loginHandler = (req: Request) =>
  handle(async () => {
    const { username, password } = await readJson(req);
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
      return error(400, 'username and password are required');
    }
    if (username.length > 64 || password.length > 256) return error(401, 'wrong username or password');
    const { status, data } = await login(username, password, clientInfo(req));
    if (status !== 200) {
      return status === 429 ? error(429, 'too many attempts') : error(401, 'wrong username or password');
    }
    return json({ user: data.user }, 200, { 'set-cookie': sessionCookie(data.token) });
  });

export const signupHandler = (req: Request) =>
  handle(async () => {
    const { username, password, displayName } = await readJson(req);
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
      return error(400, 'username and password are required');
    }
    if (username.length > 64 || password.length > 256 || (typeof displayName === 'string' && displayName.length > 80)) {
      return error(400, 'too long');
    }
    const { status, data } = await signup(username, password, typeof displayName === 'string' ? displayName : '', clientInfo(req));
    if (status === 201) {
      // New accounts work at once: sign the user straight in.
      return json({ user: data.user }, 201, { 'set-cookie': sessionCookie(data.token) });
    }
    if (status === 429) return error(429, 'too many sign-ups');
    if (status === 409) return error(409, 'username taken');
    return error(400, data?.message ?? data?.error ?? 'invalid');
  });

export const logoutHandler = (req: Request) =>
  handle(async () => {
    const token = readToken(req);
    if (token) {
      forgetToken(token);
      await logout(token);
    }
    return new Response(null, { status: 204, headers: { 'set-cookie': clearedSessionCookie() } });
  });

export const meHandler = (req: Request) =>
  handle(async () => json({ user: await requireUser(req) }));

// ---------- orders ----------

export const listOrdersHandler = (req: Request) =>
  handle(async () => {
    const user = await requireUser(req);
    return json({ orders: getStore().list(user.id) });
  });

/** Create or replace one order; answers with the full list so the app can't drift. */
export const putOrderHandler = (req: Request, id: string) =>
  handle(async () => {
    const user = await requireUser(req);
    const body = await readJson(req);
    const order = body?.order;
    if (!order || order.id !== id) return error(400, 'order id mismatch');
    const store = getStore();
    const before = store.get(user.id, id);
    const saved = store.put(user.id, order);
    if (before) {
      const v = validateTracking(saved.trackingNumber);
      const guessed = v.candidates ? v.carrier : undefined; // digits only: the app's guess, not a choice
      followEdited(before, saved, guessed).catch((err) => console.error('[track]', String(err)));
    }
    return json({ orders: store.list(user.id) });
  });

export const deleteOrderHandler = (req: Request, id: string) =>
  handle(async () => {
    const user = await requireUser(req);
    const store = getStore();
    store.remove(user.id, id);
    return json({ orders: store.list(user.id) });
  });

/** Orders kept in the browser before accounts, copied once into an empty account. */
export const importHandler = (req: Request) =>
  handle(async () => {
    const user = await requireUser(req);
    const store = getStore();
    const imported = store.importOrders(user.id, await readJson(req));
    return json({ imported, orders: store.list(user.id) });
  });

// ---------- tracking lookup ----------

export const trackHandler = (req: Request) =>
  handle(async () => {
    // Signed-in only: a live lookup spends the provider's quota.
    await requireUser(req);
    const { trackingNumber, force, carrier } = await readJson(req);
    if (typeof trackingNumber !== 'string' || !trackingNumber.trim()) return error(400, 'Tracking number required');

    const validation = validateTracking(trackingNumber);
    // Block mistyped numbers unless the user chose "Add anyway"
    if (!validation.valid && !force) {
      return json(
        { error: 'invalid_format', warning: validation.warning, carrier: validation.carrier, canForce: validation.canForce },
        422
      );
    }
    try {
      const result = await lookupTracking(validation.normalized, typeof carrier === 'string' ? carrier : '');
      return json({ ...result, detectedCarrier: validation.carrier ?? result.carrier });
    } catch (err) {
      console.error('[track]', err);
      return error(502, 'Failed to look up tracking number');
    }
  });

// ---------- notifications ----------

const pushState = (userId: number, endpoint: unknown) => {
  const { push } = getStore();
  return { key: push.publicKey(), on: push.knows(userId, endpoint) };
};

/** What the switch shows: whether this very device gets them. */
export const pushStateHandler = (req: Request) =>
  handle(async () => {
    const user = await requireUser(req);
    return json(pushState(user.id, (await readJson(req))?.endpoint));
  });

/** On only once this device has really accepted a first one. */
export const pushOnHandler = (req: Request) =>
  handle(async () => {
    const user = await requireUser(req);
    const sub = (await readJson(req))?.sub;
    const { push } = getStore();
    if (!push.add(user.id, sub)) return error(400, 'invalid subscription');
    const first = { title: 'Notifications are on', body: 'Package changes will arrive here.', tag: 'setup', url: '/' };
    if (!(await push.send(user.id, first, sub.endpoint))) {
      push.forget(user.id, sub.endpoint);
      return error(502, 'not delivered');
    }
    return json(pushState(user.id, sub.endpoint));
  });

/** Off, and signing out: this device is forgotten. */
export const pushOffHandler = (req: Request) =>
  handle(async () => {
    const user = await requireUser(req);
    const endpoint = (await readJson(req))?.endpoint;
    getStore().push.forget(user.id, endpoint);
    return json(pushState(user.id, endpoint));
  });

type ProviderEvent = { timestamp: string; location: string; description: string };

/** The same event, whether it comes from the provider or was stored (trimmed). */
const eventKey = (e: ProviderEvent) => `${Date.parse(e.timestamp) || e.timestamp.trim()}|${e.description.trim().slice(0, 500)}`;

/** The newest event the order doesn't have yet. */
function newestUnseen(order: Order, events: ProviderEvent[]): ProviderEvent | undefined {
  const seen = new Set(order.statusHistory.map(eventKey));
  const time = (e: ProviderEvent) => Date.parse(e.timestamp) || 0;
  return events.filter((e) => !seen.has(eventKey(e))).reduce<ProviderEvent | undefined>((a, e) => (!a || time(e) > time(a) ? e : a), undefined);
}

/**
 * One notification with everything a single update changed. The carrier's own
 * event text is noisy and long, so it only appears when there's nothing
 * shorter to say; a changed status or status detail (e.g. "In customs")
 * replaces it instead of stacking alongside it.
 */
function changeNotice(before: Order, after: Order, event?: ProviderEvent) {
  const label = before.status !== after.status ? STATUS_CONFIG[after.status].label : '';
  const detail = after.statusDetail && after.statusDetail !== before.statusDetail && after.statusDetail !== label
    ? after.statusDetail
    : '';
  const what = !detail && event
    ? [event.description.trim().slice(0, 140), event.location.trim().slice(0, 60)].filter(Boolean).join(', ')
    : '';
  const parts = [
    label && !what?.toLowerCase().startsWith(label.toLowerCase()) ? label : '',
    detail,
    what,
    after.estimatedDeliveryDate && after.estimatedDeliveryDate !== before.estimatedDeliveryDate && after.status !== 'delivered'
      ? `Expected ${shortDate(after.estimatedDeliveryDate)}`
      : '',
  ];
  return {
    title: after.name,
    body: parts.filter(Boolean).join(' · '),
    tag: `order-${after.id}`,
    url: `/?order=${encodeURIComponent(after.id)}`,
  };
}

// ---------- tracking webhook ----------

/** 17TRACK pushes don't send our own content-type; read the body regardless. */
async function readPushJson(req: Request): Promise<any> {
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'body too large');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, 'invalid JSON');
  }
}

/**
 * Receives 17TRACK's push notification for a registered number (configured as
 * the webhook URL in 17TRACK's own dashboard, with `?key=TRACKING_WEBHOOK_SECRET`
 * appended so only a request carrying that secret is accepted) and updates the
 * matching order's status server-side. No session: the order is found by
 * tracking number across every user. Always answers 200 once the body parses,
 * so 17TRACK doesn't keep retrying a push that simply didn't match anything.
 */
export const seventeenWebhookHandler = (req: Request) =>
  handle(async () => {
    const secret = process.env.TRACKING_WEBHOOK_SECRET;
    if (!secret || new URL(req.url).searchParams.get('key') !== secret) return error(404, 'not found');

    const body = await readPushJson(req);
    const data = body?.data;
    const number = typeof data?.number === 'string' ? data.number : '';
    if (!number) return json({ ok: true });

    // "Tracking stopped" pushes carry no status, and NotFound means the carrier
    // has nothing yet. Neither may overwrite the status the order already has.
    const pushed = data?.track_info?.latest_status?.status;
    if (typeof pushed !== 'string' || !pushed || pushed === 'NotFound') return json({ ok: true });

    const result = mapSeventeenTrack(number, data);
    if (!result.status) return json({ ok: true });

    const store = getStore();
    const found = store.findByTrackingNumber(number);
    if (!found) return json({ ok: true });
    const { userId, order } = found;
    const etaChanged = !!result.estimatedDeliveryDate && result.estimatedDeliveryDate !== order.estimatedDeliveryDate;
    const detailChanged = result.statusDetail !== order.statusDetail;
    result.events = result.events.slice(0, 200); // as many as an order keeps
    const event = newestUnseen(order, result.events);
    if (order.status === result.status && !etaChanged && !detailChanged && !event) return json({ ok: true });
    const now = new Date().toISOString();
    const saved = store.put(userId, {
      ...order,
      status: result.status,
      progress: STATUS_PROGRESS[result.status],
      estimatedDeliveryDate: result.estimatedDeliveryDate ?? order.estimatedDeliveryDate,
      statusDetail: result.statusDetail,
      lastUpdate: result.lastUpdate ?? now,
      deliveredAt: result.status === 'delivered' && (order.status !== 'delivered' || !order.deliveredAt) ? now : order.deliveredAt,
      statusHistory: result.events.length
        ? result.events.map((e) => ({ ...e, status: result.status }))
        : order.statusHistory,
    });
    // Not awaited: 17TRACK only needs to know that the update was taken.
    store.push.send(userId, changeNotice(order, saved, event)).catch((err) => console.error('[push]', String(err)));
    return json({ ok: true });
  });
