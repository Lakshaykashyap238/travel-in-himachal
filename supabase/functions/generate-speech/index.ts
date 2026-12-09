
const env = (name: string) => Deno.env.get(name) ?? '';

const SUPABASE_URL = env('SUPABASE_URL');
const legacyServiceRoleKey = env('SUPABASE_SERVICE_ROLE_KEY');
let secretKeys: Record<string, string> = {};

try {
  const value = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}');
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    secretKeys = value as Record<string, string>;
  }
} catch {
  // Fall back to the legacy service-role key when available.
}

const SUPABASE_SERVICE_ROLE_KEY =
  secretKeys.default ||
  Object.values(secretKeys)[0] ||
  legacyServiceRoleKey;

const GEMINI_API_KEY = env('GEMINI_API_KEY');

const GEMINI_TTS_MODEL =
  env('GEMINI_TTS_MODEL') || 'gemini-3.8-flash-lite-tts';

const IP_HASH_SALT = env('IP_HASH_SALT');

const allowedOrigins = env('ALLOWED_ORIGINS')
  .split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('Missing Supabase URL or secret key (SUPABASE_SECRET_KEYS)');
}

if (!GEMINI_API_KEY) {
  throw new Error('Missing GEMINI_API_KEY secret');
}

if (IP_HASH_SALT.length < 16) {
  throw new Error('IP_HASH_SALT must contain at least 16 characters');
}

if (allowedOrigins.length === 0) {
  throw new Error('Missing ALLOWED_ORIGINS secret');
}

// CORS headers
function corsHeaders(origin: string): Headers {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Origin',
  });

  if (allowedOrigins.includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    headers.set(
      'Access-Control-Allow-Headers',
      'authorization, apikey, content-type, x-client-info',
    );
    headers.set('Access-Control-Max-Age', '86400');
  }

  return headers;
}

// JSON response
function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  origin: string,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders(origin),
  });
}

// Get visitor IP
function getClientIp(request: Request): string | null {
  const cfIp = request.headers
    .get('cf-connecting-ip')
    ?.trim();

  if (
    cfIp &&
    cfIp !== 'unknown' &&
    !/[\r\n,]/.test(cfIp)
  ) {
    return cfIp;
  }

  const forwardedFor = request.headers.get('x-forwarded-for');

  if (forwardedFor) {
    const firstIp = forwardedFor.split(',')[0]?.trim();

    if (
      firstIp &&
      firstIp !== 'unknown' &&
      !/[\r\n,]/.test(firstIp)
    ) {
      return firstIp;
    }
  }

  return null;
}

// SHA-256 IP hashing
async function hashIp(ip: string): Promise<string> {
  const bytes = new TextEncoder().encode(
    `${IP_HASH_SALT}:${ip}`,
  );

  const digest = await crypto.subtle.digest(
    'SHA-256',
    bytes,
  );

  return Array.from(
    new Uint8Array(digest),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
}

// Independent speech rate limit
async function consumeRateLimit(
  ipHash: string,
): Promise<boolean> {
  const response = await fetch(
    `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/consume_ai_assistant_rate_limit`,
    {
      method: 'POST',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_ip_hash: ipHash,
        p_limit: 12,
        p_window_seconds: 60,
      }),
      signal: AbortSignal.timeout(8000),
    },
  );

  if (!response.ok) {
    console.error(
      'Speech rate-limit RPC failed:',
      response.status,
    );

    throw new Error('RATE_LIMIT_UNAVAILABLE');
  }

  const allowed: unknown = await response.json();

  if (typeof allowed !== 'boolean') {
    throw new Error('RATE_LIMIT_UNAVAILABLE');
  }

  return allowed;
}

// Main Edge Function
Deno.serve(async (request: Request) => {
  const origin = request.headers.get('origin') ?? '';

  // Origin validation
  if (!allowedOrigins.includes(origin)) {
    return jsonResponse(
      { error: 'origin_not_allowed' },
      403,
      origin,
    );
  }

  // CORS preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(origin),
    });
  }

  if (request.method !== 'POST') {
    return jsonResponse(
      { error: 'method_not_allowed' },
      405,
      origin,
    );
  }

  // Content type validation
  const contentType =
    request.headers.get('content-type') ?? '';

  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    return jsonResponse(
      { error: 'invalid_content_type' },
      415,
      origin,
    );
  }

  const contentLength = Number(
    request.headers.get('content-length') ?? '0',
  );

  if (
    Number.isFinite(contentLength) &&
    contentLength > 24 * 1024
  ) {
    return jsonResponse(
      { error: 'request_too_large' },
      413,
      origin,
    );
  }

  // Read request
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { error: 'invalid_request' },
      400,
      origin,
    );
  }

  if (!body || typeof body !== 'object') {
    return jsonResponse(
      { error: 'invalid_request' },
      400,
      origin,
    );
  }

  const input = body as Record<string, unknown>;

  if (
    typeof input.text !== 'string' ||
    !input.text.trim() ||
    input.text.length > 5000 ||
    !['auto', 'en', 'hi'].includes(
      String(input.language),
    )
  ) {
    return jsonResponse(
      { error: 'invalid_request' },
      400,
      origin,
    );
  }

  const text = input.text.trim();
  const language = String(input.language);

  // Visitor IP
  const ip = getClientIp(request);

  if (!ip) {
    return jsonResponse(
      { error: 'speech_unavailable' },
      503,
      origin,
    );
  }

  // Rate limiting
  try {
    // Separate hash prevents speech requests from consuming
    // the chatbot's existing IP rate-limit bucket.
    const ipHash = await hashIp(`speech:${ip}`);

    const allowed = await consumeRateLimit(ipHash);

    if (!allowed) {
      return jsonResponse(
        { error: 'rate_limited' },
        429,
        origin,
      );
    }
  } catch (error) {
    console.error(
      'Speech rate limiter unavailable:',
      error,
    );

    return jsonResponse(
      { error: 'speech_unavailable' },
      503,
      origin,
    );
  }

  // Natural female-presenting assistant voice
  const voiceStyle =
    language === 'hi'
      ? 'Speak in natural conversational Hindi using clear Devanagari Hindi pronunciation. Warm, friendly, calm female-presenting Indian assistant voice. Use natural pauses and gentle emphasis. Sound like a helpful personal travel assistant, not a robotic narrator.'
      : language === 'en'
        ? 'Speak in natural Indian English with clear pronunciation. Warm, friendly, calm female-presenting assistant voice. Use natural pauses and gentle emphasis. Sound like a helpful personal travel assistant, not a robotic narrator.'
        : 'Speak naturally in the same language and language mix as the supplied transcript, including Hindi, English and Hinglish. Use a warm, friendly, calm female-presenting Indian assistant voice. Use natural pauses, smooth language transitions and gentle emphasis. Sound like a helpful personal travel assistant, not a robotic narrator.';

  try {
    const endpoint =
      'https://generativelanguage.googleapis.com/v1beta/interactions';

    const response = await fetch(endpoint, {
      method: 'POST',

      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': GEMINI_API_KEY,
      },

      body: JSON.stringify({
        model: GEMINI_TTS_MODEL,

        input: [
          {
            type: 'user_input',

            content: [
              {
                type: 'text',

                // The model reads this text verbatim.
                text,

                annotations: [
                  {
                    type: 'speech_metadata',
                    style: voiceStyle,
                  },
                ],
              },
            ],
          },
        ],

        response_format: {
          type: 'audio',
        },

        generation_config: {
          speech_config: [
            {
              voice: 'Aoede',
            },
          ],
        },
      }),

      signal: AbortSignal.timeout(35000),
    });

    if (!response.ok) {
      const detail = await response
        .text()
        .catch(() => '');

      console.error(
        'Gemini TTS API error:',
        response.status,
        detail.slice(0, 500),
      );

      if (response.status === 429) {
        return jsonResponse(
          { error: 'rate_limited' },
          429,
          origin,
        );
      }

      return jsonResponse(
        { error: 'speech_unavailable' },
        503,
        origin,
      );
    }

    const result = await response.json();

    // Extract audio from raw Interactions API response.
    const steps = Array.isArray(result?.steps)
      ? result.steps
      : [];

    const audioPart = steps
      .filter(
        (step: { type?: string }) =>
          step.type === 'model_output',
      )
      .flatMap(
        (step: { content?: unknown[] }) =>
          Array.isArray(step.content)
            ? step.content
            : [],
      )
      .find(
        (part: {
          type?: string;
          data?: string;
        }) =>
          part.type === 'audio' &&
          typeof part.data === 'string' &&
          part.data.length > 0,
      );

    if (!audioPart?.data) {
      console.error(
        'Gemini TTS returned no audio data',
      );

      return jsonResponse(
        { error: 'speech_unavailable' },
        503,
        origin,
      );
    }

    // Unary TTS response is WAV with RIFF header.
    return jsonResponse(
      {
        audioBase64: audioPart.data,
        mimeType: 'audio/wav',
      },
      200,
      origin,
    );

  } catch (error) {
    console.error(
      'Speech generation failed:',
      error,
    );

    return jsonResponse(
      { error: 'speech_unavailable' },
      503,
      origin,
    );
  }
});
