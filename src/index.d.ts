export interface Invoice {
  invoiceId: string;
  amount: number;
  baseAmount: number;
  uniqueCode: number;
  qris: string;
  expiresAt: string;
  webhookSecret: string;
  raw: Record<string, unknown>;
}

export interface PaymentConfirmedEvent {
  type: 'payment.confirmed';
  invoiceId: string;
  amount: number | null;
  paidAt: string;
  issuer: string;
  shopeeTxId: string;
  isLate: boolean;
  payload: Record<string, unknown>;
}

export type WebhookEvent =
  | PaymentConfirmedEvent
  | { type: 'test'; payload: Record<string, unknown> }
  | { type: 'ignored'; payload: Record<string, unknown> };

export class DetekPayError extends Error {
  status: number;
  data: unknown;
  constructor(message: string, options?: { status?: number; data?: unknown });
}

export function verifyWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined | null,
  secret: string,
): boolean;

export function parseWebhook(
  rawBody: string | Buffer,
  signatureHeader: string | undefined | null,
  secret?: string,
): WebhookEvent;

export interface DetekPayOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class DetekPay {
  constructor(apiKey: string, options?: DetekPayOptions);
  createInvoice(input: { amount: number; webhookUrl?: string }): Promise<Invoice>;
  getPayment(invoiceId: string): Promise<Record<string, unknown>>;
  getStatus(invoiceId: string): Promise<Record<string, unknown>>;
  keyInfo(): Promise<Record<string, unknown>>;
  keyInfoText(): Promise<string>;
  merchantStatus(): Promise<Record<string, unknown>>;
  testWebhook(webhookUrl: string, scenario?: string): Promise<Record<string, unknown>>;
  waitForPaid(
    invoiceId: string,
    options?: { intervalMs?: number; timeoutMs?: number },
  ): Promise<Record<string, unknown>>;
}

export default DetekPay;
