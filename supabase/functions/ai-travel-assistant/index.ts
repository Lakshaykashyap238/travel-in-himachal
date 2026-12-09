import { createClient } from '@supabase/supabase-js';
import { createHandler } from './handler.ts';

const env = (name: string) => Deno.env.get(name) ?? '';

const SUPABASE_URL = env('SUPABASE_URL');
const legacyAnonKey = env('SUPABASE_ANON_KEY');
const legacyServiceRoleKey = env('SUPABASE_SERVICE_ROLE_KEY');

function readKeyMap(name: string): Record<string, string> {
  try {
    const value = JSON.parse(env(name) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, string>
      : {};
  } catch {
    return {};
  }
}

const publishableKeys = readKeyMap('SUPABASE_PUBLISHABLE_KEYS');
const secretKeys = readKeyMap('SUPABASE_SECRET_KEYS');
const SUPABASE_ANON_KEY =
  publishableKeys.default ||
  Object.values(publishableKeys)[0] ||
  legacyAnonKey;
const SUPABASE_SERVICE_ROLE_KEY =
  secretKeys.default ||
  Object.values(secretKeys)[0] ||
  legacyServiceRoleKey;

const GEMINI_API_KEY = env('GEMINI_API_KEY');
const GEMINI_MODEL = env('GEMINI_MODEL') || 'gemini-3.1-flash-lite';

const TURNSTILE_SECRET = env('TURNSTILE_SECRET_KEY');
const IP_HASH_SALT = env('IP_HASH_SALT');

const allowedOrigins = env('ALLOWED_ORIGINS')
  .split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error('Missing Supabase URL or anon key');
}

if (!SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('Missing Supabase secret key (SUPABASE_SECRET_KEYS)');
}

if (!GEMINI_API_KEY) {
  throw new Error('Missing GEMINI_API_KEY secret');
}

if (!TURNSTILE_SECRET) {
  throw new Error('Missing TURNSTILE_SECRET_KEY secret');
}

if (IP_HASH_SALT.length < 16) {
  throw new Error('IP_HASH_SALT must contain at least 16 characters');
}

if (allowedOrigins.length === 0) {
  throw new Error('Missing ALLOWED_ORIGINS secret');
}

// Only public catalogue reads use the anon client.
const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  },
);

// The service-role client is used ONLY for the rate-limit RPC.
// Never expose this client or its key to the frontend.
const rateLimitClient = createClient(
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  },
);

const allowedHostnames = new Set(
  allowedOrigins.map((origin) => {
    try {
      return new URL(origin).hostname.toLowerCase();
    } catch {
      throw new Error('Invalid origin in ALLOWED_ORIGINS');
    }
  }),
);

// Hash visitor IP using the same salted SHA-256 approach
// already used by the create-booking Edge Function.
async function hashIp(ip: string): Promise<string> {
  const bytes = new TextEncoder().encode(
    `${IP_HASH_SALT}:${ip}`,
  );

  const digest = await crypto.subtle.digest('SHA-256', bytes);

  return Array.from(
    new Uint8Array(digest),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
}

async function consumeRateLimit(ipHash: string): Promise<boolean> {
  const { data, error } = await rateLimitClient.rpc(
    'consume_ai_assistant_rate_limit',
    {
      p_ip_hash: ipHash,
      p_limit: 12,
      p_window_seconds: 60,
    },
  );

  if (error) {
    console.error('AI rate-limit RPC failed:', error.message);
    throw new Error('RATE_LIMIT_UNAVAILABLE');
  }

  if (typeof data !== 'boolean') {
    console.error('AI rate-limit RPC returned an invalid response');
    throw new Error('RATE_LIMIT_UNAVAILABLE');
  }

  return data;
}

async function verifyTurnstile(
  token: unknown,
  ip: string,
): Promise<boolean> {
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    token.length > 2048
  ) {
    return false;
  }

  const form = new FormData();
  form.append('secret', TURNSTILE_SECRET);
  form.append('response', token);
  form.append('remoteip', ip);

  try {
    const response = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(8000),
      },
    );

    if (!response.ok) {
      return false;
    }

    const data = await response.json();

    const hostname =
      typeof data?.hostname === 'string'
        ? data.hostname.toLowerCase()
        : '';

    return (
      data?.success === true &&
      data?.action === 'ai_assistant' &&
      allowedHostnames.has(hostname)
    );
  } catch (error) {
    console.error('AI Turnstile verification error:', error);
    return false;
  }
}

async function getPublicCatalogue() {
  const [
    settingsResult,
    packagesResult,
    vehiclesResult,
    destinationsResult,
  ] = await Promise.all([
    supabase
      .from('site_settings')
      .select(
        'business_name, tagline, phone, whatsapp, email, address, hours, about, cancellation_policy',
      )
      .limit(1)
      .maybeSingle(),

    supabase
      .from('packages')
      .select(
        'slug, name, duration_days, duration_nights, starting_price, best_time, group_size, summary, places, itinerary, inclusions, exclusions',
      )
      .eq('is_active', true)
      .order('sort_order')
      .limit(50),

    supabase
      .from('vehicles')
      .select(
        'slug, name, seats, luggage, price_per_day, features, description',
      )
      .eq('is_active', true)
      .order('sort_order')
      .limit(30),

    supabase
      .from('destinations')
      .select('slug, name, summary, places')
      .eq('is_active', true)
      .order('sort_order')
      .limit(50),
  ]);

  const errors = [
    settingsResult.error,
    packagesResult.error,
    vehiclesResult.error,
    destinationsResult.error,
  ].filter(Boolean);

  if (errors.length > 0) {
    console.error('Public catalogue read failed:', errors);
    throw new Error('CATALOGUE_UNAVAILABLE');
  }

  return {
    business: settingsResult.data ?? null,
    packages: packagesResult.data ?? [],
    vehicles: vehiclesResult.data ?? [],
    destinations: destinationsResult.data ?? [],
  };
}

async function generateReply(
  systemInstruction: string,
  contents: {
    role: 'user' | 'model';
    parts: { text: string }[];
  }[],
): Promise<string> {
  const endpoint =
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': GEMINI_API_KEY,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      contents,
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 1100,
      },
    }),
    signal: AbortSignal.timeout(25_000),
  });

  if (response.status === 429) {
    throw new Error('GEMINI_RATE_LIMIT');
  }

  if (!response.ok) {
    console.error('Gemini API error:', response.status);
    throw new Error('GEMINI_API_ERROR');
  }

  const data = await response.json();

  const answer = data?.candidates?.[0]?.content?.parts
    ?.map((part: { text?: string }) => part.text ?? '')
    .join('')
    .trim();

  if (typeof answer !== 'string' || !answer) {
    throw new Error('EMPTY_GEMINI_RESPONSE');
  }

  return answer;
}

Deno.serve(
  createHandler({
    allowedOrigins,
    hashIp,
    consumeRateLimit,
    verifyBotCheck: verifyTurnstile,
    getCatalogue: getPublicCatalogue,
    generateReply,
  }),
);
