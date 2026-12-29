/** Public tracking page for a carrier, falling back to 17TRACK (covers 2,000+ carriers). */
export function carrierTrackingUrl(carrier: string, trackingNumber: string): string {
  const n = encodeURIComponent(trackingNumber);
  const c = carrier.toLowerCase();

  if (c.includes('correos express')) return `https://t.17track.net/en#nums=${n}`;
  if (c.includes('correos')) return `https://www.correos.es/es/es/herramientas/localizador/envios/detalle?tracking-number=${n}`;
  if (/\bups\b/.test(c)) return `https://www.ups.com/track?tracknum=${n}`;
  if (c.includes('fedex')) return `https://www.fedex.com/fedextrack/?trknbr=${n}`;
  if (c.includes('usps')) return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`;
  if (c.includes('dhl express') || c === 'dhl') return `https://www.dhl.com/global-en/home/tracking/tracking-express.html?submit=1&tracking-id=${n}`;
  if (c.includes('gls')) return `https://gls-group.com/ES/es/seguimiento-envio/?match=${n}`;
  return `https://t.17track.net/en#nums=${n}`;
}

/** Carriers offered as quick picks when the number alone can't tell. */
export const COMMON_CARRIERS = [
  'Correos', 'SEUR', 'MRW', 'GLS', 'DHL Express', 'UPS', 'FedEx',
  'Amazon Logistics', 'Correos Express', 'CTT Express', 'InPost', 'Cainiao', 'EcoScooting',
];

/**
 * 17TRACK's own codes (its public carrier list). Only names that mean exactly
 * one carrier there: for the rest (GLS, DHL Parcel, ...) it detects by itself.
 */
const SEVENTEEN_CODES: Record<string, number> = {
  correos: 19181, 'correos express': 100048, seur: 100438, mrw: 100175, nacex: 100436,
  'ctt express': 100114, ctt: 16101, inpost: 100594, ecoscooting: 100435, tipsa: 100185,
  envialia: 100432, zeleris: 100144, celeritas: 100219, paack: 100364, sending: 100248, ontime: 100694,
  'dhl express': 100001, ups: 100002, fedex: 100003, usps: 21051, 'royal mail': 11031, 'swiss post': 19251,
  cainiao: 190271, yunexpress: 190008, yanwen: 190012, '4px': 190094, 'china post': 3011,
};

export const seventeenCarrierCode = (carrier: string): number | undefined =>
  SEVENTEEN_CODES[carrier.trim().toLowerCase().replace(/\s+/g, ' ')];
