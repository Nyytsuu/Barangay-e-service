import { z } from 'zod';

export interface Config {
  nodeEnv: 'development' | 'test' | 'production';
  host: string; port: number; databasePath: string;
  jwtSecret: string; jwtTtlSeconds: number; corsOrigins: string[];
  delivery: {
    emailEnabled: boolean; smsEnabled: boolean; resendApiKey: string; emailFrom: string;
    twilioAccountSid: string; twilioAuthToken: string; twilioFrom: string;
    pollIntervalMs: number; maxAttempts: number;
  };
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const values = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_PATH: z.string().min(1).default('./data/barangay.sqlite'),
    JWT_SECRET: z.string().min(48).refine(v => !v.startsWith('replace-'), 'Generate a random JWT_SECRET'),
    JWT_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    EMAIL_ENABLED: z.enum(['true','false']).default('false'),
    SMS_ENABLED: z.enum(['true','false']).default('false'),
    RESEND_API_KEY: z.string().default(''),
    EMAIL_FROM: z.string().default(''),
    TWILIO_ACCOUNT_SID: z.string().default(''),
    TWILIO_AUTH_TOKEN: z.string().default(''),
    TWILIO_FROM: z.string().default(''),
    DELIVERY_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).max(60000).default(5000),
    DELIVERY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  }).parse(env);
  if (values.EMAIL_ENABLED === 'true' && (!values.RESEND_API_KEY.trim() || !z.email().safeParse(values.EMAIL_FROM).success)) {
    throw new Error('Enabled email requires RESEND_API_KEY and a valid EMAIL_FROM.');
  }
  if (values.SMS_ENABLED === 'true' && (!/^AC[0-9a-f]{32}$/i.test(values.TWILIO_ACCOUNT_SID) ||
    !values.TWILIO_AUTH_TOKEN.trim() || !/^\+[1-9]\d{7,14}$/.test(values.TWILIO_FROM))) {
    throw new Error('Enabled SMS requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and an E.164 TWILIO_FROM.');
  }
  const origins = values.CORS_ORIGINS.split(',').map(x => x.trim()).filter(Boolean);
  for (const origin of origins) {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || !['http:', 'https:'].includes(parsed.protocol)) throw new Error('CORS_ORIGINS must contain exact HTTP(S) origins');
    if (values.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw new Error('Production CORS origins must use HTTPS');
  }
  return { nodeEnv: values.NODE_ENV, host: values.HOST, port: values.PORT, databasePath: values.DATABASE_PATH,
    jwtSecret: values.JWT_SECRET, jwtTtlSeconds: values.JWT_TTL_SECONDS, corsOrigins: origins,
    delivery: { emailEnabled: values.EMAIL_ENABLED === 'true', smsEnabled: values.SMS_ENABLED === 'true',
      resendApiKey: values.RESEND_API_KEY, emailFrom: values.EMAIL_FROM,
      twilioAccountSid: values.TWILIO_ACCOUNT_SID, twilioAuthToken: values.TWILIO_AUTH_TOKEN, twilioFrom: values.TWILIO_FROM,
      pollIntervalMs: values.DELIVERY_POLL_INTERVAL_MS, maxAttempts: values.DELIVERY_MAX_ATTEMPTS } };
}
