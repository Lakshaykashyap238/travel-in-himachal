
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';

interface HistoryMessage {
  role: 'user' | 'model';
  content: string;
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
  destinationImagePath: string | null;
  reason: string;
  externalPhoto: {
    url: string;
    sourceUrl: string | null;
    title: string | null;
    license: string | null;
    artist: string | null;
    attribution: string | null;
  } | null;
}

interface SearchResponse {
  intro: string;
  recommendations: SearchRecommendation[];
  followUpSuggestions: string[];
}

interface Props {
  initialQuery: string;
  supabaseUrl: string;
  anonKey: string;
}

interface TurnstileOptions {
  sitekey: string;
  size: 'invisible';
  action: string;
  callback: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: () => void;
}

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: TurnstileOptions,
  ) => string;
  execute: (widgetId: string) => void;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

const categoryLabels: Record<string, string> = {
  viewpoint: 'Viewpoint',
  temple: 'Temple',
  waterfall: 'Waterfall',
  lake: 'Lake',
  trek: 'Trekking',
  monastery: 'Monastery',
  heritage: 'Heritage',
  adventure: 'Adventure',
  wildlife: 'Wildlife',
  town: 'Town',
  other: 'Attraction',
};

const categoryIcons: Record<string, string> = {
  viewpoint: '🏔️',
  temple: '🛕',
  waterfall: '💧',
  lake: '🏞️',
  trek: '🥾',
  monastery: '🏯',
  heritage: '🏛️',
  adventure: '🪂',
  wildlife: '🦌',
  town: '🏘️',
  other: '📍',
};

function getTurnstile(): TurnstileApi | undefined {
  return (
    window as unknown as {
      turnstile?: TurnstileApi;
    }
  ).turnstile;
}

function getImageUrl(
  path: string | null,
  supabaseUrl: string,
): string | null {
  if (!path) return null;

  if (path.startsWith('/images/')) return path;

  if (/^https?:\/\//i.test(path)) return path;

  if (/^catalogue\/[\w./-]+$/.test(path)) {
    return `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/${path}`;
  }

  return null;
}

function cleanMetadata(value: string | null): string {
  if (!value) return '';

  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export default function SmartSearch({
  initialQuery,
  supabaseUrl,
  anonKey,
}: Props) {
  const [query, setQuery] = useState(initialQuery.trim());
  const [followUp, setFollowUp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [intro, setIntro] = useState('');
  const [recommendations, setRecommendations] = useState<
    SearchRecommendation[]
  >([]);
  const [followUpSuggestions, setFollowUpSuggestions] = useState<string[]>([]);
  const [history, setHistory] = useState<HistoryMessage[]>([]);
  const [turnstileReady, setTurnstileReady] = useState(false);

  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  const turnstileIdRef = useRef<string | null>(null);
  const pendingQueryRef = useRef('');
  const autoStartedRef = useRef('');
  const historyRef = useRef<HistoryMessage[]>([]);
  const loadingRef = useRef(false);
  const performSearchRef = useRef<
    ((message: string, token: string) => Promise<void>) | null
  >(null);
  const requestSearchRef = useRef<((message: string) => void) | null>(null);

  const turnstileSiteKey =
    import.meta.env.PUBLIC_TURNSTILE_SITE_KEY ?? '';

  // Read the query from the homepage search URL.
  useEffect(() => {
    const urlQuery = new URLSearchParams(window.location.search)
      .get('q')
      ?.trim() ?? '';

    setQuery(urlQuery || initialQuery.trim());
  }, [initialQuery]);

  // Hide homepage content while search results are visible.
  useEffect(() => {
    const homeContent = document.getElementById('home-content');

    if (query) {
      homeContent?.classList.add('hidden');
      homeContent?.setAttribute('aria-hidden', 'true');
    } else {
      homeContent?.classList.remove('hidden');
      homeContent?.removeAttribute('aria-hidden');
    }

    return () => {
      homeContent?.classList.remove('hidden');
      homeContent?.removeAttribute('aria-hidden');
    };
  }, [query]);

  // Initialize a separate invisible Turnstile widget.
  useEffect(() => {
    if (!query || !turnstileSiteKey) return;

    let cancelled = false;
    let scriptElement: HTMLScriptElement | null = null;

    const renderWidget = () => {
      const turnstile = getTurnstile();
      const container = turnstileContainerRef.current;

      if (
        cancelled ||
        !turnstile ||
        !container ||
        turnstileIdRef.current
      ) {
        return;
      }

      try {
        const widgetId = turnstile.render(container, {
          sitekey: turnstileSiteKey,
          size: 'invisible',
          action: 'ai_assistant',

          callback: (token: string) => {
            const message = pendingQueryRef.current;
            pendingQueryRef.current = '';

            if (!message) return;

            void performSearchRef.current?.(message, token);
          },

          'expired-callback': () => {
            pendingQueryRef.current = '';
            loadingRef.current = false;
            setLoading(false);
            setError('Security verification expired. Please try again.');
          },

          'error-callback': () => {
            pendingQueryRef.current = '';
            loadingRef.current = false;
            setLoading(false);
            setError('Security verification failed. Please try again.');
          },
        });

        turnstileIdRef.current = widgetId;
        setTurnstileReady(true);
      } catch (err) {
        console.error('Turnstile initialization failed:', err);
        setError('Unable to initialize security verification.');
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src*="challenges.cloudflare.com/turnstile"]',
    );

    if (getTurnstile()) {
      renderWidget();
    } else {
      scriptElement = existingScript;

      if (!scriptElement) {
        scriptElement = document.createElement('script');
        scriptElement.src =
          'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        scriptElement.async = true;
        scriptElement.defer = true;
        document.head.appendChild(scriptElement);
      }

      scriptElement.addEventListener('load', renderWidget);
    }

    return () => {
      cancelled = true;

      scriptElement?.removeEventListener('load', renderWidget);

      const widgetId = turnstileIdRef.current;
      const turnstile = getTurnstile();

      if (widgetId && turnstile) {
        turnstile.remove(widgetId);
      }

      turnstileIdRef.current = null;
      setTurnstileReady(false);
    };
  }, [query, turnstileSiteKey]);

  // Call the AI travel search Edge Function.
  performSearchRef.current = async (
    message: string,
    token: string,
  ) => {
    const previousHistory = historyRef.current;

    try {
      const baseUrl = supabaseUrl.replace(/\/$/, '');

      const response = await fetch(
        `${baseUrl}/functions/v1/ai-travel-search`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: anonKey,
          },
          body: JSON.stringify({
            message,
            history: previousHistory.slice(-8),
            turnstileToken: token,
          }),
        },
      );

      const data: unknown = await response.json();

      if (!response.ok) {
        const errorMessage =
          data &&
          typeof data === 'object' &&
          'error' in data &&
          typeof data.error === 'string'
            ? data.error
            : `Search failed (${response.status}).`;

        throw new Error(errorMessage);
      }

      if (
        !data ||
        typeof data !== 'object' ||
        !('recommendations' in data) ||
        !Array.isArray(data.recommendations)
      ) {
        throw new Error('Invalid recommendation response.');
      }

      const result = data as SearchResponse;

      setIntro(
        typeof result.intro === 'string' ? result.intro : '',
      );

      setRecommendations(result.recommendations);

      setFollowUpSuggestions(
        Array.isArray(result.followUpSuggestions)
          ? result.followUpSuggestions
              .filter((item): item is string => typeof item === 'string')
              .slice(0, 3)
          : [],
      );

      const recommendationSummary = result.recommendations
        .map((place) => `${place.name}: ${place.reason}`)
        .join('\n');

      // Explicitly typed messages prevent TypeScript role inference errors.
      const userMessage: HistoryMessage = {
        role: 'user',
        content: message,
      };

      const modelMessage: HistoryMessage = {
        role: 'model',
        content: [
          result.intro || '',
          recommendationSummary,
        ].filter(Boolean).join('\n'),
      };

      const nextHistory: HistoryMessage[] = [
        ...previousHistory,
        userMessage,
        modelMessage,
      ].slice(-10);

      historyRef.current = nextHistory;
      setHistory(nextHistory);
      setError('');
    } catch (err) {
      console.error('AI travel search error:', err);

      setError(
        err instanceof Error
          ? err.message
          : 'Unable to complete your search. Please try again.',
      );
    } finally {
      loadingRef.current = false;
      setLoading(false);

      const widgetId = turnstileIdRef.current;
      const turnstile = getTurnstile();

      if (widgetId && turnstile) {
        turnstile.reset(widgetId);
      }
    }
  };

  // Verify the visitor before starting every search request.
  requestSearchRef.current = (message: string) => {
    const cleanMessage = message.trim();

    if (!cleanMessage || loadingRef.current) return;

    if (!supabaseUrl || !anonKey) {
      setError('Supabase configuration is missing.');
      return;
    }

    if (!turnstileSiteKey) {
      setError('Turnstile site key is missing.');
      return;
    }

    const widgetId = turnstileIdRef.current;
    const turnstile = getTurnstile();

    if (!widgetId || !turnstile || !turnstileReady) {
      setError('Security verification is still loading. Please try again.');
      return;
    }

    setError('');
    loadingRef.current = true;
    setLoading(true);
    pendingQueryRef.current = cleanMessage;

    try {
      turnstile.execute(widgetId);
    } catch (err) {
      console.error('Turnstile execution failed:', err);

      pendingQueryRef.current = '';
      loadingRef.current = false;
      setLoading(false);
      setError('Security verification could not start. Please try again.');
    }
  };

  // Automatically submit the initial navbar search once.
  useEffect(() => {
    if (!query || !turnstileReady || loading) return;

    if (autoStartedRef.current === query) return;

    autoStartedRef.current = query;
    requestSearchRef.current?.(query);
  }, [query, turnstileReady, loading]);

  function handleFollowUpSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const message = followUp.trim();

    if (!message || loading) return;

    setFollowUp('');
    requestSearchRef.current?.(message);
  }

  function handleSuggestionClick(suggestion: string) {
    if (loading) return;

    requestSearchRef.current?.(suggestion);
  }

  if (!query) return null;

  return (
    <section
      className="mx-auto min-h-[55vh] max-w-7xl px-4 py-10 sm:py-14"
      aria-live="polite"
      aria-labelledby="smart-search-heading"
    >
      <div className="mb-8">
        <p className="mb-2 text-sm font-semibold uppercase tracking-wider text-brand">
          AI travel discovery
        </p>

        <h1
          id="smart-search-heading"
          className="text-2xl font-bold text-ink sm:text-3xl"
        >
          Discover Himachal with AI
        </h1>

        <p className="mt-2 text-sm text-stone sm:text-base">
          Your search:{' '}
          <span className="font-semibold text-ink">
            "{query}"
          </span>
        </p>
      </div>

      <div
        ref={turnstileContainerRef}
        aria-hidden="true"
        className="hidden"
      />

      {loading && (
        <div className="flex min-h-48 items-center justify-center">
          <div className="text-center">
            <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-brand/20 border-t-brand" />

            <p className="font-medium text-ink">
              AI is exploring the best places for you...
            </p>

            <p className="mt-2 text-sm text-stone">
              Finding relevant destinations and photographs
            </p>
          </div>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-5">
          <p className="font-semibold text-red-800">
            Search could not be completed
          </p>

          <p className="mt-2 break-words text-sm text-red-700">
            {error}
          </p>

          <button
            type="button"
            onClick={() => requestSearchRef.current?.(query)}
            className="mt-4 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && intro && (
        <div className="mb-8 rounded-xl border border-black/10 bg-mist/40 p-5 sm:p-6">
          <div className="mb-3 flex items-center gap-2">
            <span className="text-xl">✨</span>

            <h2 className="font-bold text-ink">
              Your AI travel guide
            </h2>
          </div>

          <p className="whitespace-pre-line text-sm leading-7 text-stone sm:text-base">
            {intro}
          </p>
        </div>
      )}

      {!loading && !error && recommendations.length > 0 && (
        <>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-ink">
                Recommended places
              </h2>

              <p className="mt-1 text-sm text-stone">
                {recommendations.length} AI-selected places from our travel catalogue
              </p>
            </div>

            <span className="rounded-full bg-brand/10 px-3 py-1.5 text-xs font-semibold text-brand">
              AI recommendations
            </span>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {recommendations.map((item) => {
              const catalogueImage = getImageUrl(
                item.imagePath,
                supabaseUrl,
              );

              const destinationImage = getImageUrl(
                item.destinationImagePath,
                supabaseUrl,
              );

              const externalImage = item.externalPhoto?.url || null;

              // Prefer the automatically fetched online photo, then fall back
              // to the place and destination images stored in the catalogue.
              const imageCandidates = [
                externalImage,
                catalogueImage,
                destinationImage,
              ].filter((value): value is string => Boolean(value));

              const imageUrl = imageCandidates[0] || null;
              const isExternalImage = imageUrl === externalImage && Boolean(externalImage);

              return (
                <article
                  key={item.id}
                  className="overflow-hidden rounded-xl border border-black/10 bg-white shadow-sm transition-shadow hover:shadow-md"
                >
                  <div className="relative aspect-[16/10] overflow-hidden bg-stone/10">
                    {imageUrl ? (
                      <img
                        src={imageUrl}
                        alt={`${item.name}, ${item.destination}`}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(event) => {
                          const image = event.currentTarget;
                          const currentIndex = Number(image.dataset.fallbackIndex || '0');
                          const nextIndex = currentIndex + 1;

                          if (nextIndex < imageCandidates.length) {
                            image.dataset.fallbackIndex = String(nextIndex);
                            image.src = imageCandidates[nextIndex];
                          } else {
                            image.style.display = 'none';
                          }
                        }}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center bg-gradient-to-br from-brand/10 to-stone/10">
                        <span className="text-5xl">
                          {categoryIcons[item.category] ?? '📍'}
                        </span>
                      </div>
                    )}

                    <span className="absolute bottom-3 left-3 rounded-full bg-white/95 px-3 py-1 text-xs font-semibold text-ink shadow">
                      {categoryLabels[item.category] ?? 'Attraction'}
                    </span>
                  </div>

                  <div className="p-4">
                    <h3 className="text-lg font-bold leading-snug text-ink">
                      {item.name}
                    </h3>

                    {item.destination && (
                      <p className="mt-1 text-sm font-medium text-brand">
                        📍 {item.destination}
                      </p>
                    )}

                    {item.reason && (
                      <div className="mt-3 rounded-lg bg-brand/5 p-3">
                        <p className="text-xs font-semibold text-brand">
                          Why AI recommends it
                        </p>

                        <p className="mt-1 text-sm leading-relaxed text-stone">
                          {item.reason}
                        </p>
                      </div>
                    )}

                    {(item.summary || item.description) && (
                      <p className="mt-3 line-clamp-4 text-sm leading-relaxed text-stone">
                        {item.summary || item.description}
                      </p>
                    )}

                    <div className="mt-4 flex flex-wrap gap-2 text-xs text-stone">
                      {item.bestTime && (
                        <span className="rounded-full bg-mist px-3 py-1.5">
                          🗓️ Best: {item.bestTime}
                        </span>
                      )}

                      {item.visitDuration && (
                        <span className="rounded-full bg-mist px-3 py-1.5">
                          ⏱️ {item.visitDuration}
                        </span>
                      )}
                    </div>

                    {item.destinationSlug && (
                      <a
                        href={`/destinations/${item.destinationSlug}`}
                        className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"
                      >
                        Explore destination →
                      </a>
                    )}

                    {isExternalImage && item.externalPhoto && (
                      <div className="mt-3 border-t border-black/10 pt-2">
                        <p className="text-[11px] leading-relaxed text-stone">
                          Photo:{' '}
                          {cleanMetadata(item.externalPhoto.artist) ||
                            cleanMetadata(item.externalPhoto.attribution) ||
                            'Wikimedia Commons'}
                          {item.externalPhoto.license
                            ? ` · ${item.externalPhoto.license}`
                            : ''}
                        </p>

                        {item.externalPhoto.sourceUrl && (
                          <a
                            href={item.externalPhoto.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-block text-[11px] font-medium text-brand hover:underline"
                          >
                            View original photo and licence
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {!loading && !error && intro && recommendations.length === 0 && (
        <div className="rounded-xl border border-black/10 bg-mist/50 px-5 py-10 text-center">
          <div className="mb-3 text-4xl">🔎</div>

          <h2 className="text-lg font-bold text-ink">
            No matching places found
          </h2>

          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-stone">
            {intro}
          </p>
        </div>
      )}

      {!loading && !error && followUpSuggestions.length > 0 && (
        <div className="mt-8">
          <p className="mb-3 text-sm font-semibold text-ink">
            Continue exploring
          </p>

          <div className="flex flex-wrap gap-2">
            {followUpSuggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                disabled={loading}
                onClick={() => handleSuggestionClick(suggestion)}
                className="rounded-full border border-brand/30 bg-white px-4 py-2 text-sm font-medium text-brand hover:bg-brand hover:text-white disabled:opacity-50"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-10 rounded-xl border border-black/10 bg-white p-4 sm:p-5">
        <h2 className="mb-3 font-bold text-ink">
          Ask a follow-up question
        </h2>

        <form
          onSubmit={handleFollowUpSubmit}
          className="flex flex-col gap-3 sm:flex-row"
        >
          <input
            type="text"
            value={followUp}
            onChange={(event) => setFollowUp(event.target.value)}
            maxLength={1500}
            placeholder="e.g. Which places are best for families?"
            disabled={loading}
            className="min-w-0 flex-1 rounded-lg border border-black/15 px-4 py-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/10 disabled:bg-mist"
          />

          <button
            type="submit"
            disabled={loading || !followUp.trim()}
            className="rounded-lg bg-brand px-6 py-3 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? 'Thinking...' : 'Ask AI →'}
          </button>
        </form>

        <p className="mt-2 text-xs text-stone">
          Ask in English or Hindi. The AI will remember your previous search.
        </p>
      </div>

      <div className="mt-10 text-center">
        <a
          href="/"
          className="inline-flex items-center gap-2 rounded-lg border border-brand px-5 py-3 text-sm font-semibold text-brand hover:bg-brand hover:text-white"
        >
          ← Back to homepage
        </a>
      </div>
    </section>
  );
}
