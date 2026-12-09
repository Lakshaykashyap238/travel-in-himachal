
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const legacyAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const legacyServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

function readKeyMap(name: string): Record<string, string> {
  try {
    const value = JSON.parse(Deno.env.get(name) || "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, string>
      : {};
  } catch {
    return {};
  }
}

const publishableKeys = readKeyMap("SUPABASE_PUBLISHABLE_KEYS");
const secretKeys = readKeyMap("SUPABASE_SECRET_KEYS");
const acceptedPublishableKeys = new Set([
  ...Object.values(publishableKeys),
  legacyAnonKey,
].filter((key): key is string => typeof key === "string" && key.length > 0));

const SUPABASE_ANON_KEY =
  publishableKeys.default ||
  Object.values(publishableKeys)[0] ||
  legacyAnonKey;
const SUPABASE_SERVICE_ROLE_KEY =
  secretKeys.default ||
  Object.values(secretKeys)[0] ||
  legacyServiceRoleKey;
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")!;
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-3.1-flash-lite";
const TURNSTILE_SECRET_KEY = Deno.env.get("TURNSTILE_SECRET_KEY")!;
const IP_HASH_SALT = Deno.env.get("IP_HASH_SALT")!;
const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") || "")
  .split(",")
  .map((value) => value.trim().replace(/\/$/, ""))
  .filter(Boolean);

const publicDb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const adminDb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function json(data: unknown, status = 200, origin = "") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function verifyTurnstile(token: string, ip: string, allowedHosts: string[]) {
  const form = new FormData();
  form.append("secret", TURNSTILE_SECRET_KEY);
  form.append("response", token);

  if (ip) form.append("remoteip", ip);

  const response = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    { method: "POST", body: form },
  );

  if (!response.ok) return false;

  const result = await response.json();

  return result.success === true &&
    result.action === "ai_assistant" &&
    allowedHosts.includes(result.hostname);
}

const UNSPLASH_ACCESS_KEY = Deno.env.get("UNSPLASH_ACCESS_KEY") || "";

interface UnsplashPhoto {
  alt_description?: string | null;
  description?: string | null;
  tags?: Array<{ title?: string }>;
  location?: {
    name?: string | null;
    city?: string | null;
    country?: string | null;
  };
  urls?: { regular?: string };
  user?: {
    name?: string;
    links?: { html?: string };
  };
}

async function getPhoto(placeName: string, destinationName: string, category: string) {
  if (!UNSPLASH_ACCESS_KEY) {
    console.error("UNSPLASH_ACCESS_KEY is not configured.");
    return null;
  }

  try {
    const searchTerms = [
      placeName,
      destinationName,
      category,
      "Himachal Pradesh",
    ].filter((value, index, values) =>
      Boolean(value) && values.findIndex((item) =>
        item.toLowerCase() === value.toLowerCase()
      ) === index
    );

    const params = new URLSearchParams({
      query: searchTerms.join(" "),
      page: "1",
      per_page: "10",
      order_by: "relevant",
      orientation: "landscape",
    });

    const response = await fetch(
      `https://api.unsplash.com/search/photos?${params.toString()}`,
      {
        headers: {
          Authorization: `Client-ID ${UNSPLASH_ACCESS_KEY}`,
          "Accept-Version": "v1",
        },
        signal: AbortSignal.timeout(10000),
      },
    );

    if (!response.ok) {
      console.error("Unsplash photo search failed:", response.status);
      return null;
    }

    const result = await response.json();
    const photos: UnsplashPhoto[] = Array.isArray(result.results)
      ? result.results
      : [];

    if (!photos.length) return null;

    // Keep Unsplash's relevance order, but promote results whose searchable
    // metadata explicitly names the attraction or its destination.
    const placeWords = placeName.toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2);
    const destinationWords = destinationName.toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2);

    const scorePhoto = (photo: UnsplashPhoto) => {
      const metadata = [
        photo.alt_description,
        photo.description,
        ...(photo.tags || []).map((tag) => tag.title || ""),
        photo.location?.name,
        photo.location?.city,
        photo.location?.country,
      ].filter(Boolean).join(" ").toLowerCase();

      const placeScore = placeWords.filter((word) => metadata.includes(word)).length * 5;
      const destinationScore = destinationWords.filter((word) => metadata.includes(word)).length * 2;
      return placeScore + destinationScore;
    };

    const photo = [...photos].sort((a, b) => scorePhoto(b) - scorePhoto(a))[0];

    if (!photo?.urls?.regular || !photo.user?.name) return null;

    const withReferral = (value: string) => {
      try {
        const url = new URL(value);
        url.searchParams.set("utm_source", "travel_in_himachal");
        url.searchParams.set("utm_medium", "referral");
        return url.toString();
      } catch {
        return value;
      }
    };

    return {
      url: photo.urls.regular,
      photographer: photo.user.name,
      photographerUrl: photo.user.links?.html
        ? withReferral(photo.user.links.html)
        : "https://unsplash.com/?utm_source=travel_in_himachal&utm_medium=referral",
      unsplashUrl: "https://unsplash.com/?utm_source=travel_in_himachal&utm_medium=referral",
      photoDescription: photo.alt_description || photo.description || null,
    };
  } catch (error) {
    console.error("Unsplash photo lookup error:", error);
    return null;
  }
}

interface SearchRecommendation {
  id: string;
  name: string;
  slug: string;
  category: string;
  destination: string;
  destinationSlug: string;
  summary: string | null;
  description: string | null;
  bestTime: string | null;
  visitDuration: string | null;
  imagePath: string | null;
  externalPhoto: {
    url: string;
    photographer: string;
    photographerUrl: string;
    unsplashUrl: string;
    photoDescription: string | null;
  } | null;
  reason: string;
}

async function generateRecommendations(
  message: string,
  history: Array<{ role: string; content: string }>,
  places: Array<Record<string, unknown>>,
) {
  const catalogue = places.map((place) => ({
    id: place.id,
    name: place.name,
    destination: place.destination_name,
    category: place.category,
    summary: place.summary,
    description: place.description,
    tags: place.tags,
    best_time: place.best_time,
    visit_duration: place.visit_duration,
  }));

  const systemInstruction = `
You are the AI travel discovery assistant for Travel In Himachal.

Understand the user's query and recommend the most relevant places from the supplied catalogue.

Rules:
1. Recommend ONLY places whose IDs exist in the supplied catalogue.
2. Never invent places, opening hours, ticket prices, distances, travel times, facilities or facts.
3. Use catalogue information to explain why each place matches the user's query.
4. Respect follow-up questions and conversation history.
5. Understand English, Hindi and Hinglish. Reply in the language used by the user.
6. If the catalogue does not contain suitable matches, return an empty recommendations array and politely ask for clarification.
7. Do not invent best_time or visit_duration. These are supplied separately from the database.
8. Return valid JSON only. Do not use Markdown fences.

Required JSON format:
{
  "intro": "A natural, helpful introduction",
  "recommendations": [
    {
      "id": "EXACT_CATALOGUE_ID",
      "reason": "Why this place is relevant to the user's query"
    }
  ],
  "followUpSuggestions": [
    "A useful follow-up question"
  ]
}

Return at most 8 recommendations.
Available places catalogue (JSON):
${JSON.stringify(catalogue)}
`;

  const contents = [
    ...history.slice(-8).map((item) => ({
      role: item.role === "model" ? "model" : "user",
      parts: [{ text: item.content }],
    })),
    { role: "user", parts: [{ text: message }] },
  ];

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": GEMINI_API_KEY,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemInstruction }],
        },
        contents,
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: 1800,
          responseMimeType: "application/json",
        },
      }),
    },
  );

  if (!response.ok) {
    throw new Error("AI provider request failed");
  }

  const result = await response.json();
  const output = result.candidates?.[0]?.content?.parts
    ?.map((part: { text?: string }) => part.text || "")
    .join("");

  if (!output) throw new Error("AI returned an empty response");

  return JSON.parse(output);
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") || "";

  if (request.method === "OPTIONS") {
    if (!ALLOWED_ORIGINS.includes(origin)) {
      return new Response(null, { status: 403 });
    }

    return new Response(null, {
      status: 204,
      headers: {
        ...corsHeaders,
        "Access-Control-Allow-Origin": origin,
      },
    });
  }

  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405, origin);
  }

  if (!ALLOWED_ORIGINS.includes(origin)) {
    return json({ error: "Origin not allowed" }, 403);
  }

  if (!acceptedPublishableKeys.has(request.headers.get("apikey") || "")) {
    return json({ error: "Invalid API key" }, 401, origin);
  }

  try {
    const body = await request.json();

    const message = typeof body.message === "string"
      ? body.message.trim()
      : "";

    const history = Array.isArray(body.history)
      ? body.history.slice(-8)
      : [];

    const turnstileToken = typeof body.turnstileToken === "string"
      ? body.turnstileToken
      : "";

    if (!message || message.length > 1500 || !turnstileToken) {
      return json({ error: "Invalid request" }, 400, origin);
    }

    const validHistory = history.every((item: unknown) => {
      if (!item || typeof item !== "object") return false;

      const entry = item as Record<string, unknown>;

      return ["user", "model"].includes(String(entry.role)) &&
        typeof entry.content === "string" &&
        entry.content.length <= 1500;
    });

    if (!validHistory) {
      return json({ error: "Invalid conversation history" }, 400, origin);
    }

    const ip = request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      "";

    const allowedHosts = ALLOWED_ORIGINS.map((value) => {
      try {
        return new URL(value).hostname;
      } catch {
        return "";
      }
    }).filter(Boolean);

    const turnstileValid = await verifyTurnstile(
      turnstileToken,
      ip,
      allowedHosts,
    );

    if (!turnstileValid) {
      return json({ error: "Security verification failed. Please try again." }, 403, origin);
    }

    const ipHash = await sha256(`${IP_HASH_SALT}:${ip || "unknown"}`);

    const { data: allowed, error: rateError } = await adminDb.rpc(
      "consume_ai_assistant_rate_limit",
      {
        p_ip_hash: ipHash,
        p_limit: 12,
        p_window_seconds: 60,
      },
    );

    if (rateError) {
      console.error("Rate limit check failed:", rateError.message);
      return json({ error: "Search is temporarily unavailable." }, 503, origin);
    }

    if (allowed !== true) {
      return json({ error: "Too many requests. Please wait a minute." }, 429, origin);
    }

    const { data: places, error: placesError } = await publicDb
      .from("destination_places")
      .select(`
        id,
        destination_id,
        name,
        slug,
        category,
        summary,
        description,
        image_path,
        best_time,
        visit_duration,
        tags,
        sort_order
      `)
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .limit(100);

    if (placesError || !places) {
      console.error("Place catalogue error:", placesError?.message);
      return json({ error: "Could not load travel catalogue." }, 503, origin);
    }

    const { data: destinations, error: destinationsError } = await publicDb
      .from("destinations")
      .select("id, name, slug, image_path");

    if (destinationsError || !destinations) {
      console.error("Destination catalogue error:", destinationsError?.message);
      return json({ error: "Could not load destinations." }, 503, origin);
    }

    const destinationMap = new Map(
      destinations.map((destination) => [
        destination.id,
        destination,
      ]),
    );

    const catalogue = places.map((place) => ({
      ...place,
      destination_name: destinationMap.get(place.destination_id)?.name || "",
      destination_slug: destinationMap.get(place.destination_id)?.slug || "",
    }));

    const aiResult = await generateRecommendations(
      message,
      history,
      catalogue,
    );

    const validIds = new Set(catalogue.map((place) => place.id));
    const seen = new Set<string>();

    const recommendations: SearchRecommendation[] = Array.isArray(aiResult.recommendations)
      ? aiResult.recommendations
          .filter((item: { id?: string }) => {
            if (
              typeof item?.id !== "string" ||
              !validIds.has(item.id) ||
              seen.has(item.id)
            ) return false;

            seen.add(item.id);
            return true;
          })
          .slice(0, 8)
          .map((item: { id: string; reason?: string }) => {
            const place = catalogue.find((entry) => entry.id === item.id)!;

            return {
              id: place.id,
              name: place.name,
              slug: place.slug,
              category: place.category,
              destination: place.destination_name,
              destinationSlug: place.destination_slug,
              summary: place.summary,
              description: place.description,
              bestTime: place.best_time,
              visitDuration: place.visit_duration,
              imagePath: place.image_path,
              reason: typeof item.reason === "string"
                ? item.reason.slice(0, 500)
                : "",
            };
          })
      : [];

    // Search Unsplash separately for each AI-selected attraction.
    // Use relevance ranking, not upload date, to avoid unrelated recent photos.
    const photos = await Promise.all(
      recommendations.map(async (place) => ({
        id: place.id,
        photo: await getPhoto(place.name, place.destination, place.category),
      })),
    );
    const photoMap = new Map(photos.map((item) => [item.id, item.photo]));
    const results = recommendations.map((place) => ({
      ...place,
      externalPhoto: photoMap.get(place.id) || null,
    }));

    return json({
      intro: typeof aiResult.intro === "string"
        ? aiResult.intro.slice(0, 1200)
        : "Here are some places to explore in Himachal Pradesh.",
      recommendations: results,
      followUpSuggestions: Array.isArray(aiResult.followUpSuggestions)
        ? aiResult.followUpSuggestions
            .filter((item: unknown) => typeof item === "string")
            .slice(0, 3)
        : [],
    }, 200, origin);
  } catch (error) {
    console.error("AI travel search error:", error);
    return json({ error: "Something went wrong. Please try again." }, 500, origin);
  }
});
