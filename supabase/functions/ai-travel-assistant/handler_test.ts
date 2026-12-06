
import { createHandler, type HandlerDependencies } from './handler.ts';

const ALLOWED_ORIGIN = 'https://travelinhimachal.in';

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function getJson(response: Response): Promise<Record<string, unknown>> {
  return await response.json() as Record<string, unknown>;
}

function createDependencies(
  overrides: Partial<HandlerDependencies> = {},
): HandlerDependencies {
  return {
    allowedOrigins: [ALLOWED_ORIGIN],
    hashIp: () => Promise.resolve('a'.repeat(64)),
    consumeRateLimit: () => Promise.resolve(true),
    verifyBotCheck: () => Promise.resolve(true),
    getCatalogue: () =>
      Promise.resolve({
        business_name: 'Travel In Himachal',
      }),
    generateReply: () =>
      Promise.resolve('Hello! How can I help you plan your trip?'),
    log: () => {},
    ...overrides,
  };
}

function createRequest(
  body: unknown,
  options: {
    method?: string;
    origin?: string;
    contentType?: string;
    ip?: string;
  } = {},
): Request {
  const method = options.method ?? 'POST';
  const headers = new Headers();

  if (options.origin !== '') {
    headers.set('origin', options.origin ?? ALLOWED_ORIGIN);
  }

  headers.set(
    'content-type',
    options.contentType ?? 'application/json',
  );

  if (options.ip !== '') {
    headers.set('cf-connecting-ip', options.ip ?? '203.0.113.10');
  }

  const requestOptions: RequestInit = {
    method,
    headers,
  };

  if (method !== 'GET' && method !== 'HEAD') {
    requestOptions.body =
      typeof body === 'string' ? body : JSON.stringify(body);
  }

  return new Request('https://example.com', requestOptions);
}

function validPayload() {
  return {
    message: 'Plan a 3-day trip to Manali',
    language: 'en',
    history: [],
    turnstileToken: 'test-turnstile-token',
  };
}

Deno.test('Blocks requests from unapproved origins', async () => {
  const handler = createHandler(createDependencies());

  const response = await handler(
    createRequest(validPayload(), {
      origin: 'https://malicious.example',
    }),
  );

  assert(response.status === 403, 'Expected status 403');

  const data = await getJson(response);
  assert(data.error === 'origin_not_allowed', 'Expected origin error');
});

Deno.test('Allows valid CORS preflight requests', async () => {
  const handler = createHandler(createDependencies());

  const response = await handler(
    new Request('https://example.com', {
      method: 'OPTIONS',
      headers: { origin: ALLOWED_ORIGIN },
    }),
  );

  assert(response.status === 204, 'Expected status 204');
  assert(
    response.headers.get('Access-Control-Allow-Origin') === ALLOWED_ORIGIN,
    'Expected allowed origin header',
  );
});

Deno.test('Rejects unsupported HTTP methods', async () => {
  const handler = createHandler(createDependencies());

  const response = await handler(
    createRequest(validPayload(), { method: 'GET' }),
  );

  assert(response.status === 405, 'Expected status 405');
});

Deno.test('Rejects unsupported content types', async () => {
  const handler = createHandler(createDependencies());

  const response = await handler(
    createRequest(validPayload(), {
      contentType: 'text/plain',
    }),
  );

  assert(response.status === 415, 'Expected status 415');
});

Deno.test('Rejects invalid JSON', async () => {
  const handler = createHandler(createDependencies());

  const response = await handler(
    createRequest('{invalid-json'),
  );

  assert(response.status === 400, 'Expected status 400');

  const data = await getJson(response);
  assert(data.error === 'invalid_json', 'Expected invalid JSON error');
});

Deno.test('Rejects invalid request data', async () => {
  const handler = createHandler(createDependencies());

  const response = await handler(
    createRequest({
      ...validPayload(),
      message: '',
    }),
  );

  assert(response.status === 400, 'Expected status 400');

  const data = await getJson(response);
  assert(data.error === 'invalid_request', 'Expected validation error');
});

Deno.test('Rejects requests without a client IP', async () => {
  const handler = createHandler(createDependencies());

  const response = await handler(
    createRequest(validPayload(), { ip: '' }),
  );

  assert(response.status === 503, 'Expected status 503');

  const data = await getJson(response);
  assert(data.error === 'assistant_unavailable', 'Expected unavailable error');
});

Deno.test('Rejects requests exceeding the rate limit', async () => {
  const handler = createHandler(
    createDependencies({
      consumeRateLimit: () => Promise.resolve(false),
    }),
  );

  const response = await handler(
    createRequest(validPayload()),
  );

  assert(response.status === 429, 'Expected status 429');

  const data = await getJson(response);
  assert(data.error === 'rate_limited', 'Expected rate limit error');
});

Deno.test('Rejects requests when Turnstile verification fails', async () => {
  const handler = createHandler(
    createDependencies({
      verifyBotCheck: () => Promise.resolve(false),
    }),
  );

  const response = await handler(
    createRequest(validPayload()),
  );

  assert(response.status === 403, 'Expected status 403');

  const data = await getJson(response);
  assert(data.error === 'bot_check_failed', 'Expected bot check error');
});

Deno.test('Returns a successful reply and sends conversation history correctly', async () => {
  let receivedContents: {
    role: 'user' | 'model';
    parts: { text: string }[];
  }[] = [];

  let catalogueLoaded = false;

  const handler = createHandler(
    createDependencies({
      getCatalogue: () => {
        catalogueLoaded = true;
        return Promise.resolve({
          business_name: 'Travel In Himachal',
        });
      },

      generateReply: (_systemInstruction, contents) => {
        receivedContents = contents;
        return Promise.resolve('Manali is a great destination!');
      },
    }),
  );

  const payload = {
    ...validPayload(),
    history: [
      { role: 'user' as const, content: 'I want to visit Himachal.' },
      { role: 'model' as const, content: 'Sure! What is your budget?' },
    ],
    message: 'Plan a 3-day Manali trip.',
  };

  const response = await handler(createRequest(payload));

  assert(response.status === 200, 'Expected status 200');
  assert(catalogueLoaded, 'Expected catalogue to load');

  const data = await getJson(response);
  assert(
    data.reply === 'Manali is a great destination!',
    'Expected generated reply',
  );

  assert(receivedContents.length === 3, 'Expected 3 conversation messages');

  assert(
    receivedContents[0].role === 'user' &&
      receivedContents[0].parts[0].text === 'I want to visit Himachal.',
    'Expected first history message',
  );

  assert(
    receivedContents[1].role === 'model' &&
      receivedContents[1].parts[0].text === 'Sure! What is your budget?',
    'Expected second history message',
  );

  assert(
    receivedContents[2].role === 'user' &&
      receivedContents[2].parts[0].text === 'Plan a 3-day Manali trip.',
    'Expected latest user message',
  );
});

Deno.test('Returns unavailable when the rate limiter fails', async () => {
  const handler = createHandler(
    createDependencies({
      consumeRateLimit: () =>
        Promise.reject(new Error('Database unavailable')),
    }),
  );

  const response = await handler(
    createRequest(validPayload()),
  );

  assert(response.status === 503, 'Expected status 503');

  const data = await getJson(response);
  assert(data.error === 'assistant_unavailable', 'Expected unavailable error');
});
