/**
 * Unified Tracking API Layer
 *
 * TRACKING_PROVIDER picks the live-status provider and TRACKING_API_KEY holds
 * its key. Without a key the lookup returns `live: false` and the app keeps
 * working with manual status.
 *   17track   — https://api.17track.net/en/doc (v2.4; register once, then read for free)
 *   aftership — https://www.aftership.com/docs/tracking/3.x/quickstart (default)
 */
import type { OrderStatus } from '@/types';
import { seventeenCarrierCode } from './carriers.ts';

export interface TrackingEvent {
  timestamp: string;
  location: string;
  description: string;
}

export interface TrackingResult {
  live: boolean;
  trackingNumber: string;
  carrier?: string;
  status?: OrderStatus;
  estimatedDeliveryDate?: string;   // YYYY-MM-DD
  statusDetail?: string;             // short extra detail under the main status, e.g. "In customs"
  lastUpdate?: string;
  events: TrackingEvent[];
}

const AFTERSHIP_BASE = 'https://api.aftership.com/tracking/2024-07/trackings';
const SEVENTEEN_BASE = 'https://api.17track.net/track/v2.4';

const isoDate = (v: unknown): string | undefined =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : undefined;

// ─── AfterShip ─────────────────────────────────────────────────────────────

/**
 * Map AfterShip tag → internal status
 * Ref: https://developers.aftership.com/docs/tracking-status-list
 */
export function mapAfterShipStatus(tag: string): OrderStatus {
  switch (tag) {
    case 'InfoReceived':
    case 'Pending':        return 'processed';
    case 'InTransit':
    case 'AvailableForPickup':
    case 'AttemptFail':    return 'in_transit';
    case 'OutForDelivery': return 'out_for_delivery';
    case 'Delivered':      return 'delivered';
    case 'Exception':
    case 'Expired':        return 'issue';
    default:               return 'processed';
  }
}

export function mapAfterShip(trackingNumber: string, data: any): TrackingResult {
  const t = data?.data?.tracking;
  return {
    live: true,
    trackingNumber,
    carrier: t?.slug,
    status: mapAfterShipStatus(t?.tag ?? 'Pending'),
    estimatedDeliveryDate: isoDate(t?.expected_delivery),
    lastUpdate: t?.updated_at,
    events: (t?.checkpoints ?? []).map((cp: Record<string, string>) => ({
      timestamp: cp.checkpoint_time,
      location: [cp.city, cp.country_name].filter(Boolean).join(', '),
      description: cp.message,
    })),
  };
}

async function lookupAfterShip(trackingNumber: string, key: string): Promise<TrackingResult> {
  const res = await fetch(AFTERSHIP_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'as-api-key': key },
    body: JSON.stringify({ tracking: { tracking_number: trackingNumber } }),
  });
  if (!res.ok) throw new Error(`Tracking API error: ${res.status}`);
  return mapAfterShip(trackingNumber, await res.json());
}

// ─── 17TRACK ───────────────────────────────────────────────────────────────

/**
 * Map 17TRACK latest_status.status → internal status
 * Ref: https://api.17track.net/en/doc (main status list)
 */
export function mapSeventeenStatus(status: string): OrderStatus {
  switch (status) {
    case 'NotFound':
    case 'InfoReceived':       return 'processed';
    case 'InTransit':
    case 'AvailableForPickup': return 'in_transit';
    case 'OutForDelivery':     return 'out_for_delivery';
    case 'Delivered':          return 'delivered';
    case 'DeliveryFailure':
    case 'Exception':
    case 'Expired':            return 'issue';
    default:                   return 'processed';
  }
}

/**
 * Map 17TRACK latest_status.sub_status → a short extra detail under the main
 * status. Only the sub-statuses worth calling out get a label; the rest (the
 * "_Other" ones, and anything that would just repeat the main status) return
 * nothing so nothing redundant shows up.
 * Ref: https://api.17track.net/en/doc (sub-status list)
 */
export function mapSeventeenSubStatus(subStatus: string | undefined): string | undefined {
  switch (subStatus) {
    case 'InTransit_CustomsProcessing':         return 'In customs';
    case 'InTransit_CustomsReleased':           return 'Customs cleared';
    case 'InTransit_CustomsRequiringInformation': return 'Customs needs info';
    case 'InTransit_PickedUp':                  return 'Picked up';
    case 'InTransit_Departure':                 return 'Left facility';
    case 'InTransit_Arrival':                   return 'At facility';
    case 'DeliveryFailure_NoBody':               return 'No one home';
    case 'DeliveryFailure_Security':             return 'Security hold';
    case 'DeliveryFailure_Rejected':             return 'Refused';
    case 'DeliveryFailure_InvalidAddress':       return 'Bad address';
    case 'Exception_Returning':                  return 'Returning to sender';
    case 'Exception_Returned':                   return 'Returned to sender';
    case 'Exception_NoBody':                     return 'No one home';
    case 'Exception_Security':                   return 'Security hold';
    case 'Exception_Damage':                     return 'Damaged';
    case 'Exception_Rejected':                    return 'Refused';
    case 'Exception_Delayed':                     return 'Delayed';
    case 'Exception_Lost':                        return 'Lost';
    case 'Exception_Destroyed':                   return 'Destroyed';
    case 'Exception_Cancel':                      return 'Cancelled';
    default:                                      return undefined;
  }
}

/** Maps one `data.accepted[]` entry of /gettrackinfo. */
export function mapSeventeenTrack(trackingNumber: string, item: any): TrackingResult {
  const info = item?.track_info ?? {};
  const provider = info?.tracking?.providers?.[0];
  const eta = info?.time_metrics?.estimated_delivery_date;
  const events: TrackingEvent[] = (provider?.events ?? []).map((e: any) => ({
    timestamp: e?.time_iso ?? e?.time_utc ?? '',
    location: typeof e?.location === 'string' ? e.location : '',
    description: e?.description ?? '',
  }));
  return {
    live: true,
    trackingNumber,
    carrier: provider?.provider?.name,
    status: mapSeventeenStatus(info?.latest_status?.status ?? 'NotFound'),
    estimatedDeliveryDate: isoDate(eta?.to) ?? isoDate(eta?.from),
    statusDetail: mapSeventeenSubStatus(info?.latest_status?.sub_status),
    lastUpdate: info?.latest_event?.time_iso ?? info?.latest_event?.time_utc,
    events,
  };
}

async function seventeenCall(path: string, key: string, body: unknown): Promise<any> {
  const res = await fetch(`${SEVENTEEN_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', '17token': key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Tracking API error: ${res.status}`);
  return res.json();
}

/**
 * Has 17TRACK follow a number, with the right carrier when its code is known.
 * Registering spends one quota per new number; an already-registered one comes
 * back in `rejected`, which is fine. Changing the carrier goes first because
 * it is free, and registering the number again under another one is not.
 */
async function followSeventeen(number: string, key: string, carrier?: number): Promise<void> {
  if (carrier) {
    const changed = await seventeenCall('/changecarrier', key, [{ number, carrier_new: carrier }]);
    if (changed?.data?.accepted?.length) return;
  }
  const res = await seventeenCall('/register', key, [carrier ? { number, carrier } : { number }]);
  if (res?.code !== 0) console.error('[track] 17TRACK refused the request, code', res?.code);
}

async function lookupSeventeen(trackingNumber: string, key: string, carrier?: number): Promise<TrackingResult> {
  await followSeventeen(trackingNumber, key, carrier);
  // Reading a registered number is free.
  const data = await seventeenCall('/gettrackinfo', key, [{ number: trackingNumber }]);
  const item = data?.data?.accepted?.find((a: any) => a?.number === trackingNumber) ?? data?.data?.accepted?.[0];
  if (!item) return { live: false, trackingNumber, events: [] };
  return mapSeventeenTrack(trackingNumber, item);
}

// ─── Entry point ───────────────────────────────────────────────────────────

const usesSeventeen = () => (process.env.TRACKING_PROVIDER ?? 'aftership').toLowerCase() === '17track';

/** `carrier` is the user's own choice, never a guess: a wrong one finds nothing. */
export async function lookupTracking(trackingNumber: string, carrier = ''): Promise<TrackingResult> {
  const key = process.env.TRACKING_API_KEY ?? '';
  if (!key) return { live: false, trackingNumber, events: [] };
  return usesSeventeen()
    ? lookupSeventeen(trackingNumber, key, seventeenCarrierCode(carrier))
    : lookupAfterShip(trackingNumber, key);
}

/**
 * After an edit: a new number has to be followed too, and a corrected carrier
 * passed on. What it finds arrives later through the webhook.
 */
export async function followEdited(
  before: { trackingNumber: string; carrier: string },
  after: { trackingNumber: string; carrier: string },
  guessed?: string
): Promise<void> {
  const key = process.env.TRACKING_API_KEY ?? '';
  if (!key || !usesSeventeen()) return;
  const renumbered = before.trackingNumber !== after.trackingNumber;
  const code = after.carrier === guessed ? undefined : seventeenCarrierCode(after.carrier);
  if (!renumbered && (!code || before.carrier === after.carrier)) return;
  if (!/\d{5}/.test(after.trackingNumber)) return; // a placeholder, not worth a quota
  await followSeventeen(after.trackingNumber, key, code);
}
