import QRCode from 'qrcode';
import { restaurantUrl } from '@/lib/env';
import { QR_SOURCES } from '@/lib/storefront/events';

// QR codes of a restaurant's page. Each carries where it is used (?src=qr-table, qr-poster, ...), so
// the statistics can tell how many visits came from the tables, the posters or the flyers; the
// restaurant page takes the mark off the address once it has counted the visit.

export type QrSource = (typeof QR_SOURCES)[number];

export function qrSource(value: unknown): QrSource {
  return (QR_SOURCES as readonly string[]).includes(value as string) ? (value as QrSource) : 'qr-table';
}

/** The address a QR code opens. */
export function qrTarget(slug: string, source: QrSource): string {
  return `${restaurantUrl(slug)}?src=${source}`;
}

const OPTIONS = { margin: 2, errorCorrectionLevel: 'M' as const, color: { dark: '#1c1917ff', light: '#ffffffff' } };

/** Crisp at any size: for the page and the printed card. */
export function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { ...OPTIONS, type: 'svg' });
}

/** A large PNG (1024 px) to download and use in designs. */
export function qrPng(text: string): Promise<Buffer> {
  return QRCode.toBuffer(text, { ...OPTIONS, type: 'png', width: 1024 });
}
