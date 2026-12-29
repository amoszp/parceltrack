// Notifications, and which carrier 17TRACK is told. The notification service,
// 17TRACK and the accounts service are all faked.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';

process.env.DB_PATH = ':memory:';
process.env.ACCOUNTS_URL = 'http://accounts.test';
process.env.TRACKING_PROVIDER = '17track';
process.env.TRACKING_API_KEY = 'test-key';
process.env.TRACKING_WEBHOOK_SECRET = 'shh';

const posts: { url: string; init: any }[] = [];
const calls: { path: string; body: any }[] = [];
let answers: number[] = [];
let registered = new Set<string>();
const reply = (data: unknown) => new Response(JSON.stringify(data));
globalThis.fetch = (async (input: unknown, init: any) => {
  const url = String(input);
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
  if (url.endsWith('/v1/verify')) {
    const id = Number(body.token);
    return id ? reply({ user: { id, username: `u${id}`, displayName: '', isAdmin: false } }) : new Response('{}', { status: 401 });
  }
  if (url.startsWith('https://api.17track.net/')) {
    const path = url.split('/').pop()!;
    calls.push({ path, body: body[0] });
    const known = registered.has(body[0].number);
    if (path === 'register') registered.add(body[0].number);
    const ok = path === 'changecarrier' ? known : path === 'register' ? !known : false;
    return reply({ code: 0, data: { accepted: ok ? [body[0]] : [], rejected: ok ? [] : [body[0]] } });
  }
  posts.push({ url, init });
  return new Response(null, { status: answers.shift() ?? 201 });
}) as typeof fetch;

const { encrypt, serviceOf } = await import('../lib/server/push.ts');
const { getStore } = await import('../lib/server/store.ts');
const h = await import('../lib/server/handlers.ts');
const { push } = getStore();

beforeEach(() => {
  posts.length = calls.length = 0;
  answers = [];
});

const settle = () => new Promise((r) => setTimeout(r, 30));
const req = (body: unknown, user = 1, method = 'POST') =>
  new Request('http://localhost/api/x', { method, headers: { 'content-type': 'application/json', cookie: `parceltrack_session=${user}` }, body: JSON.stringify(body) });

function phone(name: string) {
  const key = createECDH('prime256v1');
  const point = key.generateKeys();
  const auth = randomBytes(16);
  return {
    sub: { endpoint: `https://web.push.apple.com/${name}`, keys: { p256dh: point.toString('base64url'), auth: auth.toString('base64url') } },
    /** Reads a notification the way a phone does. */
    read(body: Uint8Array) {
      const b = Buffer.from(body);
      const [salt, from, ct] = [b.subarray(0, 16), b.subarray(21, 86), b.subarray(86)];
      const d = (k: Uint8Array, s: Uint8Array, i: any, n: number) => Buffer.from(hkdfSync('sha256', k, s, i, n));
      const ikm = d(key.computeSecret(from), auth, Buffer.concat([Buffer.from('WebPush: info\0'), point, from]), 32);
      const dec = createDecipheriv('aes-128-gcm', d(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), d(ikm, salt, 'Content-Encoding: nonce\0', 12));
      dec.setAuthTag(ct.subarray(-16));
      const text = Buffer.concat([dec.update(ct.subarray(0, -16)), dec.final()]);
      assert.equal(text.at(-1), 2);
      return JSON.parse(text.subarray(0, -1).toString());
    },
  };
}

const N = '990000000000002701';
const order = (extra: Record<string, unknown> = {}) => ({
  id: 'o1', name: 'Running shoes', platform: 'Nike', trackingNumber: N, carrier: 'EcoScooting', status: 'processed', progress: 10,
  lastUpdate: '2026-12-25T10:00:00.000Z', statusHistory: [], createdAt: '2026-12-25T10:00:00.000Z', notes: '', ...extra,
});
const ev = (day: number, description: string, location = '') => ({ time_iso: `2026-12-${day}T10:00:00+01:00`, description, location });
async function pushed(status: string, events: unknown[] = [], eta?: string, number = N) {
  posts.length = 0;
  const res = await h.seventeenWebhookHandler(new Request('http://localhost/api/webhooks/17track?key=shh', {
    method: 'POST',
    body: JSON.stringify({ event: 'TRACKING_UPDATED', data: { number, track_info: {
      latest_status: { status }, time_metrics: { estimated_delivery_date: { from: eta, to: eta } }, tracking: { providers: [{ events }] },
    } } }),
  }));
  assert.equal(res.status, 200);
  await settle();
}

test("the standard's own example (RFC 8291)", () => {
  const out = encrypt(
    'When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    'BTBZMqHH6r4Tts7J_aSIgg',
    { key: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'), salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url') }
  );
  assert.equal(
    out.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
  );
});

test('only the official notification services, and only valid devices', () => {
  for (const url of ['http://web.push.apple.com/x', 'https://push.apple.com.evil.com/x', 'https://notpush.apple.com/x', 'https://127.0.0.1/x',
    'https://web.push.apple.com:8443/x', 'https://web.push.apple.com@evil.com/x', 'https://evil.com\\@web.push.apple.com/x', '', null, 5]) {
    assert.equal(serviceOf(url), null, String(url));
  }
  const good = phone('x').sub;
  for (const sub of [null, {}, { ...good, keys: {} }, { ...good, keys: { ...good.keys, auth: 'AAAA' } }, { ...good, endpoint: 'https://evil.com/x' },
    { ...good, keys: { ...good.keys, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url') } }]) {
    assert.equal(push.add(1, sub), false);
  }
});

test('the switch: signed in only, on after a delivered first one, off forgets the device', async () => {
  const { sub } = phone('switch');
  for (const f of [h.pushStateHandler, h.pushOnHandler, h.pushOffHandler]) {
    assert.equal((await f(new Request('http://localhost/api/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }))).status, 401);
  }
  assert.equal((await h.pushOnHandler(req({ sub: { endpoint: 'https://evil.com/x' } }))).status, 400);
  answers = [403];
  assert.equal((await h.pushOnHandler(req({ sub }))).status, 502);
  assert.equal(push.knows(1, sub.endpoint), false);
  assert.equal((await (await h.pushOnHandler(req({ sub }))).json()).on, true);
  assert.equal((await (await h.pushStateHandler(req({ endpoint: sub.endpoint }))).json()).on, true);
  assert.equal((await (await h.pushStateHandler(req({ endpoint: sub.endpoint }, 2))).json()).on, false);
  assert.equal((await (await h.pushOffHandler(req({ endpoint: sub.endpoint }, 2))).json()).on, false); // not theirs: stays
  assert.equal(push.knows(1, sub.endpoint), true);
  assert.equal((await (await h.pushOffHandler(req({ endpoint: sub.endpoint }))).json()).on, false);
  assert.equal(push.knows(1, sub.endpoint), false);
});

test('a device belongs to whoever is signed in on it, five per user', () => {
  const { sub } = phone('shared');
  push.add(8, sub);
  push.add(9, sub);
  assert.equal(push.knows(8, sub.endpoint), false);
  assert.equal(push.knows(9, sub.endpoint), true);
  for (let i = 0; i < 9; i++) push.add(8, phone(`n${i}`).sub);
  assert.equal(push.knows(8, 'https://web.push.apple.com/n3'), false);
  assert.equal(push.knows(8, 'https://web.push.apple.com/n8'), true);
});

test('every change arrives once, small ones included, and nothing else does', async () => {
  const mine = phone('mine');
  const other = phone('other');
  push.add(1, mine.sub);
  push.add(2, other.sub);
  getStore().put(1, order());
  const got = () => posts.map((p) => mine.read(p.init.body));

  const e1 = ev(26, 'Picked up', 'Madrid');
  await pushed('InTransit', [e1]);
  assert.deepEqual(got(), [{ title: 'Running shoes', body: 'In transit · Picked up, Madrid', tag: 'order-o1', url: '/?order=o1' }]);
  assert.equal(posts[0].url, mine.sub.endpoint); // only to its owner

  // Signed so that the service accepts it
  const [, t, k] = /^vapid t=(.+), k=(.+)$/.exec(posts[0].init.headers.Authorization)!;
  const p = Buffer.from(k, 'base64url');
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: p.subarray(1, 33).toString('base64url'), y: p.subarray(33).toString('base64url') } });
  const [head, claims, s] = t.split('.');
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url').toString()).aud, 'https://web.push.apple.com');

  await pushed('InTransit', [e1]); // 17TRACK repeating itself
  assert.equal(posts.length, 0);

  const e2 = ev(27, 'Arrived at the facility', 'Tenerife');
  await pushed('InTransit', [e2, e1]); // same status, one more movement
  assert.deepEqual(got().map((n) => n.body), ['Arrived at the facility, Tenerife']);
  assert.equal(getStore().get(1, 'o1')!.statusHistory.length, 2);

  await pushed('InTransit', [e2, e1], '2020-01-05T00:00:00+01:00'); // only the date
  assert.deepEqual(got().map((n) => n.body), ['Expected 5 Jan 2020']);

  await pushed('OutForDelivery', [ev(29, 'Out for delivery'), ev(28, 'Sorted'), e2, e1], '2020-01-05T00:00:00+01:00'); // two at once: one, the latest
  assert.deepEqual(got().map((n) => n.body), ['Out for delivery']);

  await pushed('NotFound');
  await pushed('InTransit', [], undefined, 'NOBODYHASTHIS1');
  assert.equal(posts.length, 0);
});

test('delivered keeps its date when a late movement comes in', async () => {
  getStore().put(1, order({ id: 'o2', trackingNumber: 'LATE00000001', status: 'delivered', deliveredAt: '2026-12-20T10:00:00.000Z' }));
  await pushed('Delivered', [ev(21, 'Signed')], undefined, 'LATE00000001');
  assert.equal(getStore().get(1, 'o2')!.deliveredAt, '2026-12-20T10:00:00.000Z');
  assert.equal(posts.length, 1);
});

test('a device that is gone is forgotten, and long texts still fit', async () => {
  const gone = phone('gone');
  push.add(3, gone.sub);
  getStore().put(3, order({ id: 'o3', trackingNumber: 'LONG00000001', name: '😀'.repeat(100) }));
  answers = [410];
  await pushed('InTransit', [ev(26, '漢'.repeat(900), '漢'.repeat(500))], undefined, 'LONG00000001');
  assert.equal(posts.length, 1);
  assert.ok(posts[0].init.body.length <= 4096);
  assert.equal(push.knows(3, gone.sub.endpoint), false);
});

test('17TRACK is told the carrier the user picked, and guesses otherwise', async () => {
  await h.trackHandler(req({ trackingNumber: 'TESTNUMBER11111', carrier: 'ecoscooting', force: true }));
  assert.deepEqual(calls.filter((c) => c.path === 'register').map((c) => c.body), [{ number: 'TESTNUMBER11111', carrier: 100435 }]);
  calls.length = 0;
  await h.trackHandler(req({ trackingNumber: 'TESTNUMBER22222', carrier: 'GLS', force: true })); // several there: it decides
  assert.deepEqual(calls.map((c) => [c.path, c.body]), [['register', { number: 'TESTNUMBER22222' }], ['gettrackinfo', { number: 'TESTNUMBER22222' }]]);
});

test('edits reach 17TRACK only when the number or the carrier changes', async () => {
  const put = async (extra: Record<string, unknown>) => {
    calls.length = 0;
    await h.putOrderHandler(req({ order: order({ id: 'e1', carrier: 'Unknown', trackingNumber: 'AMAZONPENDING', ...extra }) }, 5, 'PUT'), 'e1');
    await settle();
    return calls.map((c) => [c.path, c.body]);
  };
  const number = 'EDITED0000012345';
  assert.deepEqual(await put({}), []); // adding goes through /api/track
  assert.deepEqual(await put({ notes: 'x' }), []);
  assert.deepEqual(await put({ trackingNumber: 'STILLPENDING' }), []); // a placeholder costs nothing
  assert.deepEqual(await put({ trackingNumber: number }), [['register', { number }]]);
  assert.deepEqual(await put({ trackingNumber: number, carrier: 'EcoScooting' }), [['changecarrier', { number, carrier_new: 100435 }]]);
  assert.deepEqual(await put({ trackingNumber: number, carrier: 'EcoScooting', status: 'delivered' }), []);
  // Twelve digits: the app fills in FedEx as a guess, which must not be passed on as a fact
  assert.deepEqual(await put({ trackingNumber: '123456789012', carrier: 'FedEx' }), [['register', { number: '123456789012' }]]);
});
