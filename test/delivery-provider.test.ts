import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig, type Config } from '../src/config.ts';
import { sendMessage, type SendInput } from '../src/delivery-provider.ts';

function config(): Config {
  return {
    ...readConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', JWT_SECRET: 'delivery-provider-test-secret-'.repeat(3) }),
    delivery: {
      emailEnabled: true, smsEnabled: true, resendApiKey: 'fake-resend-key', emailFrom: 'updates@example.test',
      twilioAccountSid: `AC${'a'.repeat(32)}`, twilioAuthToken: 'fake-twilio-token', twilioFrom: '+15005550006',
      pollIntervalMs: 1000, maxAttempts: 5,
    },
  };
}
const input: SendInput = {
  id: 'd1f6f7ca-8576-4ea8-b718-78071de5a992', channel: 'email', destination: 'resident@example.test',
  subject: 'Barangay update', body: 'Sign in to view your request update.',
};

test('email adapter sends the exact recipient and a stable idempotency key', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('authorization'), 'Bearer fake-resend-key');
    assert.equal(headers.get('idempotency-key'), input.id);
    assert.deepEqual(JSON.parse(init?.body as string), {
      from: 'updates@example.test', to: [input.destination], subject: input.subject, text: input.body,
    });
    assert.ok(init?.signal instanceof AbortSignal);
    return Response.json({ id: input.id });
  };
  assert.deepEqual(await sendMessage(config(), input, fetcher), { status: 'accepted', providerId: input.id });
  assert.equal(calls, 1);
});

test('SMS adapter encodes a Twilio message and treats its SID as provider acceptance', async () => {
  const settings = config();
  const sid = `SM${'b'.repeat(32)}`;
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, `https://api.twilio.com/2010-04-01/Accounts/${settings.delivery.twilioAccountSid}/Messages.json`);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('authorization'), `Basic ${Buffer.from(`${settings.delivery.twilioAccountSid}:fake-twilio-token`).toString('base64')}`);
    assert.equal(headers.get('content-type'), 'application/x-www-form-urlencoded');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(init?.body as string)), {
      To: '+639171234567', From: '+15005550006', Body: 'Code: 123456 & sign in',
    });
    return Response.json({ sid, status: 'queued' }, { status: 201 });
  };
  assert.deepEqual(await sendMessage(settings, { ...input, channel: 'sms', destination: '+639171234567', body: 'Code: 123456 & sign in' }, fetcher),
    { status: 'accepted', providerId: sid });
});

test('disabled channels never contact a provider', async () => {
  const settings = config();
  settings.delivery.emailEnabled = false;
  settings.delivery.smsEnabled = false;
  const fetcher: typeof fetch = async () => { throw new Error('Must not call provider'); };
  for (const channel of ['email', 'sms'] as const) {
    assert.deepEqual(await sendMessage(settings, { ...input, channel }, fetcher), { status: 'failed', errorCode: 'CHANNEL_DISABLED' });
  }
});

test('definite rate limits are retryable with bounded provider backoff', async () => {
  for (const channel of ['email', 'sms'] as const) {
    for (const [header, seconds] of [['120', 120], ['99999', 3600], ['0', 1], ['invalid', 60]] as const) {
      const fetcher: typeof fetch = async () => new Response('private provider details', { status: 429, headers: { 'Retry-After': header } });
      assert.deepEqual(await sendMessage(config(), { ...input, channel }, fetcher), {
        status: 'retry', errorCode: 'PROVIDER_RATE_LIMIT', retryAfterSeconds: seconds,
      });
    }
  }
});

test('ambiguous failures are not retried and provider secrets are never returned', async () => {
  for (const channel of ['email', 'sms'] as const) {
    for (const status of [400, 401, 403, 408, 422, 500, 503]) {
      let calls = 0;
      const fetcher: typeof fetch = async () => { calls++; return new Response('SECRET recipient and token', { status }); };
      const result = await sendMessage(config(), { ...input, channel }, fetcher);
      assert.deepEqual(result, { status: status >= 500 || status === 408 ? 'unknown' : 'failed', errorCode: `PROVIDER_HTTP_${status}` });
      assert.equal(calls, 1);
      assert.equal(JSON.stringify(result).includes('SECRET'), false);
    }
    const disconnected: typeof fetch = async () => { throw new Error('SECRET connection details'); };
    assert.deepEqual(await sendMessage(config(), { ...input, channel }, disconnected), {
      status: 'unknown', errorCode: 'PROVIDER_CONNECTION_UNCERTAIN',
    });
    for (const body of ['not-json', '{}', '{"id":"bad","sid":"bad"}', 'null']) {
      const incomplete: typeof fetch = async () => new Response(body, { status: 200 });
      assert.deepEqual(await sendMessage(config(), { ...input, channel }, incomplete), {
        status: 'unknown', errorCode: 'PROVIDER_RESPONSE_INVALID',
      });
    }
  }
});
