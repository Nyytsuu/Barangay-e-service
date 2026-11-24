import type { Config } from './config.ts';

export type Channel = 'email' | 'sms';
export type SendInput = { id: string; channel: Channel; destination: string; subject: string; body: string };
export type SendResult =
  | { status: 'accepted'; providerId: string }
  | { status: 'retry' | 'failed' | 'unknown'; errorCode: string; retryAfterSeconds?: number };

function retryDelay(value: string | null): number {
  const seconds = value && /^\d+$/.test(value.trim())
    ? Number(value)
    : value ? (Date.parse(value) - Date.now()) / 1000 : NaN;
  return Number.isFinite(seconds) ? Math.max(1, Math.min(3600, Math.ceil(seconds))) : 60;
}

/** Provider acceptance is not proof of delivery to the recipient. */
export async function sendMessage(config: Config, input: SendInput, fetcher: typeof fetch = fetch): Promise<SendResult> {
  const settings = config.delivery;
  if (!(input.channel === 'email' ? settings.emailEnabled : settings.smsEnabled)) {
    return { status: 'failed', errorCode: 'CHANNEL_DISABLED' };
  }
  let response: Response;
  try {
    const common = { method: 'POST', signal: AbortSignal.timeout(10_000), redirect: 'error' as const };
    if (input.channel === 'email') {
      response = await fetcher('https://api.resend.com/emails', {
        ...common,
        headers: { Authorization: `Bearer ${settings.resendApiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': input.id },
        body: JSON.stringify({ from: settings.emailFrom, to: [input.destination], subject: input.subject, text: input.body }),
      });
    } else {
      response = await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${settings.twilioAccountSid}/Messages.json`, {
        ...common,
        headers: {
          Authorization: `Basic ${Buffer.from(`${settings.twilioAccountSid}:${settings.twilioAuthToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: input.destination, From: settings.twilioFrom, Body: input.body }).toString(),
      });
    }
  } catch {
    // A lost response may follow a successful send. Do not automatically send again.
    return { status: 'unknown', errorCode: 'PROVIDER_CONNECTION_UNCERTAIN' };
  }
  if (response.status === 429) {
    await response.body?.cancel().catch(() => {});
    return { status: 'retry', errorCode: 'PROVIDER_RATE_LIMIT', retryAfterSeconds: retryDelay(response.headers.get('retry-after')) };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    const definiteRejection = response.status >= 400 && response.status < 500 && response.status !== 408;
    return { status: definiteRejection ? 'failed' : 'unknown', errorCode: `PROVIDER_HTTP_${response.status}` };
  }
  try {
    const result: unknown = await response.json();
    const providerId = typeof result === 'object' && result !== null
      ? (result as Record<string, unknown>)[input.channel === 'email' ? 'id' : 'sid'] : undefined;
    const validId = typeof providerId === 'string' && (input.channel === 'email'
      ? /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(providerId)
      : /^(SM|MM)[0-9a-f]{32}$/i.test(providerId));
    if (validId) return { status: 'accepted', providerId: providerId as string };
  } catch { /* An incomplete response cannot establish whether the send succeeded. */ }
  return { status: 'unknown', errorCode: 'PROVIDER_RESPONSE_INVALID' };
}
