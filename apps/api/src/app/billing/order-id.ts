/** RFC 4122 UUID (version 1–5); rejects hyphen-only garbage before Postgres. */
export const ORDER_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isPaymentOrderId(value: string): boolean {
  return ORDER_ID_RE.test(value);
}