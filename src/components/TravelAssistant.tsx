
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';

import './TravelAssistant.css';

type Language = 'auto' | 'en' | 'hi';
type Role = 'user' | 'model';

interface ChatMessage {
  role: Role;
  content: string;
}

interface TravelAssistantProps {
  siteKey: string;
  supabaseUrl: string;
  anonKey: string;
}

interface TurnstileApi {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      appearance: string;
      callback: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove?: (widgetId: string) => void;
}

interface SpeechRecognitionResultEvent extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionLike;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

const QUICK_PROMPTS: Record<Language, string[]> = {
  auto: [
    'Plan a 5-day Himachal trip',
    'Best places to visit in Himachal',
    'Suggest a cab for my trip',
    'Plan a budget-friendly trip',
  ],
  en: [
    'Plan a 5-day Himachal trip',
    'Best places to visit in Himachal',
    'Suggest a cab for my trip',
    'Plan a budget-friendly trip',
  ],
  hi: [
    'हिमाचल की 5 दिन की यात्रा की योजना बनाइए',
    'हिमाचल में घूमने की सबसे अच्छी जगहें बताइए',
    'मेरी यात्रा के लिए टैक्सी सुझाइए',
    'कम बजट में यात्रा की योजना बनाइए',
  ],
};

function getInitialMessage(language: Language): ChatMessage {
  if (language === 'hi') {
    return {
      role: 'model',
      content:
        'नमस्कार! हिमाचल प्रदेश पर्यटन में आपका स्वागत है।\n\nमैं आपकी हिमाचल यात्रा की योजना बनाने, घूमने की जगहें चुनने, यात्रा पैकेज और गाड़ियों की तुलना करने तथा अनुमानित खर्च जानने में सहायता कर सकता हूँ।\n\nआप कहाँ घूमने जाना चाहते हैं?',
    };
  }

  return {
    role: 'model',
    content:
      'Namaste! Welcome to Travel In Himachal.\n\nI can help you plan your Himachal trip, explore destinations, compare tour packages and vehicles, and estimate your travel budget.\n\nWhere would you like to go?',
  };
}

/**
 * Removes emojis, URLs and Markdown decoration before speech playback.
 * The original message displayed in chat remains unchanged.
 */
function cleanTextForSpeech(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[*_~>|]/g, ' ')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function SparkleIcon({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M12 2.5L14.7 9.3L21.5 12L14.7 14.7L12 21.5L9.3 14.7L2.5 12L9.3 9.3L12 2.5Z"
        fill="currentColor"
      />
      <path
        d="M19 2L19.8 4.2L22 5L19.8 5.8L19 8L18.2 5.8L16 5L18.2 4.2L19 2Z"
        fill="currentColor"
      />
    </svg>
  );
}

function MicrophoneIcon() {
  return (
    <svg
      width="23"
      height="23"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="9"
        y="2.5"
        width="6"
        height="12"
        rx="3"
        fill="currentColor"
      />
      <path
        d="M5.5 11.5C5.5 15.09 8.41 18 12 18C15.59 18 18.5 15.09 18.5 11.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M12 18V21.5M9 21.5H15"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SpeakerIcon({ muted = false }: { muted?: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M4 10V14H7L12 18V6L7 10H4Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {muted ? (
        <path
          d="M16 9L21 15M21 9L16 15"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      ) : (
        <>
          <path
            d="M15 9C16.7 10.7 16.7 13.3 15 15"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            d="M17.5 6.5C20.5 9.5 20.5 14.5 17.5 17.5"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

function SendIcon() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M5 12L19 5L14 19L11.5 12.5L5 12Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M11.5 12.5L19 5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existingScript =
      document.querySelector<HTMLScriptElement>(
        'script[data-travel-turnstile]',
      );

    if (existingScript) {
      const handleLoad = () => {
        if (window.turnstile) resolve();
        else reject(new Error('Turnstile could not initialize.'));
      };

      const handleError = () => reject(new Error('Turnstile could not load.'));

      existingScript.addEventListener('load', handleLoad, { once: true });
      existingScript.addEventListener('error', handleError, { once: true });

      if (window.turnstile) resolve();
      return;
    }

    const script = document.createElement('script');
    script.src =
      'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.dataset.travelTurnstile = 'true';

    script.onload = () => {
      if (window.turnstile) resolve();
      else reject(new Error('Turnstile could not initialize.'));
    };

    script.onerror = () => reject(new Error('Turnstile could not load.'));

    document.head.appendChild(script);
  });
}

export default function TravelAssistant({
  siteKey,
  supabaseUrl,
  anonKey,
}: TravelAssistantProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [language, setLanguage] = useState<Language>('auto');
  const [messages, setMessages] = useState<ChatMessage[]>([
    getInitialMessage('auto'),
  ]);

  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [securityError, setSecurityError] = useState('');
  const [assistantError, setAssistantError] = useState('');

  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [voiceError, setVoiceError] = useState('');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const turnstileContainerRef = useRef<HTMLDivElement>(null);

  const turnstileIdRef = useRef<string | undefined>(undefined);
  const turnstileTokenRef = useRef<string | null>(null);
  const loadingRef = useRef(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const speechRequestRef = useRef(0);
  const configured = Boolean(siteKey && supabaseUrl && anonKey);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'end',
    });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, isLoading, scrollToBottom]);

  useEffect(() => {
    if (!isOpen) return;

    const timer = window.setTimeout(() => inputRef.current?.focus(), 150);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) return;

    recognitionRef.current?.abort();
    recognitionRef.current = null;
    setIsListening(false);

    speechRequestRef.current += 1;
    audioRef.current?.pause();
    audioRef.current = null;

    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }

    setIsSpeaking(false);
    setIsPaused(false);
  }, [isOpen]);

  useEffect(() => {
    return () => {
      speechRequestRef.current += 1;
      audioRef.current?.pause();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (!configured || !isOpen || !turnstileContainerRef.current) {
      return;
    }

    let cancelled = false;

    const initialize = async () => {
      try {
        await loadTurnstile();

        if (
          cancelled ||
          !turnstileContainerRef.current ||
          !window.turnstile ||
          turnstileIdRef.current
        ) {
          return;
        }

        const widgetId = window.turnstile.render(
          turnstileContainerRef.current,
          {
            sitekey: siteKey,
            action: 'ai_assistant',
            appearance: 'interaction-only',

            callback: (token) => {
              turnstileTokenRef.current = token;
              setSecurityError('');
            },

            'expired-callback': () => {
              turnstileTokenRef.current = null;
            },

            'error-callback': () => {
              turnstileTokenRef.current = null;
              setSecurityError(
                'Security verification could not load. Please refresh and try again.',
              );
            },
          },
        );

        turnstileIdRef.current = widgetId;
      } catch {
        if (!cancelled) {
          setSecurityError(
            'Security verification is unavailable. Please try again later.',
          );
        }
      }
    };

    void initialize();

    return () => {
      cancelled = true;

      const widgetId = turnstileIdRef.current;

      if (widgetId && window.turnstile?.remove) {
        window.turnstile.remove(widgetId);
      }

      turnstileIdRef.current = undefined;
      turnstileTokenRef.current = null;
    };
  }, [configured, isOpen, siteKey]);

  const stopSpeaking = useCallback(() => {
    speechRequestRef.current += 1;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
      audioRef.current = null;
    }

    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }

    setIsSpeaking(false);
    setIsPaused(false);
  }, []);

  const speakText = useCallback(
    async (text: string) => {
      const speechText = cleanTextForSpeech(text);

      if (!speechText) {
        setVoiceError('There is no readable text in this response.');
        return;
      }

      stopSpeaking();
      const requestId = speechRequestRef.current;
      setVoiceError('');

      try {
        const response = await fetch(
          `${supabaseUrl.replace(/\/$/, '')}/functions/v1/generate-speech`,
          {
            method: 'POST',
            headers: {
              apikey: anonKey,
              Authorization: `Bearer ${anonKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              text: speechText,
              language,
            }),
            signal: AbortSignal.timeout(45_000),
          },
        );

        const data: {
          audioBase64?: string;
          mimeType?: string;
          error?: string;
        } = await response.json().catch(() => ({}));

        if (!response.ok) {
          const errors: Record<string, string> = {
            origin_not_allowed: 'This website domain is not authorised to use voice generation.',
            rate_limited: 'Voice requests are arriving too quickly. Please wait a moment.',
            speech_unavailable: 'Natural voice generation is temporarily unavailable. Please try again.',
            invalid_request: 'This response is too long to read aloud.',
          };

          throw new Error(
            errors[data.error ?? ''] ||
              'Could not generate the voice. Please try again.',
          );
        }

        if (requestId !== speechRequestRef.current) return;

        if (
          typeof data.audioBase64 !== 'string' ||
          !data.audioBase64 ||
          data.audioBase64.length > 12_000_000
        ) {
          throw new Error('The voice service returned invalid audio.');
        }

        const binary = window.atob(data.audioBase64);
        const bytes = new Uint8Array(binary.length);

        for (let index = 0; index < binary.length; index += 1) {
          bytes[index] = binary.charCodeAt(index);
        }

        const audioBlob = new Blob(
          [bytes],
          { type: data.mimeType || 'audio/wav' },
        );

        const audioUrl = URL.createObjectURL(audioBlob);
        audioUrlRef.current = audioUrl;

        const audio = new Audio(audioUrl);
        audioRef.current = audio;
        audio.preload = 'auto';

        audio.onplay = () => {
          if (requestId === speechRequestRef.current) {
            setIsSpeaking(true);
            setIsPaused(false);
            setVoiceError('');
          }
        };

        audio.onpause = () => {
          if (requestId === speechRequestRef.current && !audio.ended) {
            setIsPaused(true);
          }
        };

        audio.onended = () => {
          if (requestId === speechRequestRef.current) {
            setIsSpeaking(false);
            setIsPaused(false);
            audioRef.current = null;

            if (audioUrlRef.current) {
              URL.revokeObjectURL(audioUrlRef.current);
              audioUrlRef.current = null;
            }
          }
        };

        audio.onerror = () => {
          if (requestId === speechRequestRef.current) {
            setIsSpeaking(false);
            setIsPaused(false);
            setVoiceError('Audio playback failed. Please try again.');
          }
        };

        await audio.play();
      } catch (error) {
        if (requestId !== speechRequestRef.current) return;

        setIsSpeaking(false);
        setIsPaused(false);
        setVoiceError(
          error instanceof Error
            ? error.name === 'TimeoutError'
              ? 'Voice generation took too long. Please try again.'
              : error.message
            : 'Voice playback could not start. Please try again.',
        );
      }
    },
    [anonKey, language, stopSpeaking, supabaseUrl],
  );

  const toggleSpeechPause = () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (audio.paused) {
      void audio.play().catch(() => {
        setVoiceError('Could not resume audio playback.');
      });
    } else {
      audio.pause();
    }
  };

  const startListening = () => {
    setVoiceError('');

    if (isLoading) return;

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setVoiceError(
        'Voice input is not supported in this browser. Please use Chrome or Edge, or type your message.',
      );
      return;
    }

    if (isListening) {
      recognitionRef.current?.stop();
      return;
    }

    stopSpeaking();

    try {
      const recognition = new SpeechRecognition();

      recognition.lang =
        language === 'hi'
          ? 'hi-IN'
          : language === 'en'
            ? 'en-IN'
            : navigator.language || 'en-IN';

      recognition.continuous = false;
      recognition.interimResults = true;

      recognition.onresult = (event) => {
        let transcript = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }

        setInput(transcript.trim());
      };

      recognition.onerror = (event) => {
        const errors: Record<string, string> = {
          'not-allowed':
            'Microphone permission was denied. Please allow microphone access in your browser.',
          'no-speech':
            'No speech was detected. Please try speaking again.',
          'audio-capture':
            'No microphone was found. Please check your microphone.',
          network:
            'Voice recognition network error. Please try again or type your message.',
        };

        setVoiceError(
          errors[event.error] ||
            'Voice recognition stopped. Please try again.',
        );

        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      setIsListening(false);
      setVoiceError('Could not start the microphone. Please try again.');
    }
  };

  const waitForTurnstileToken = async (): Promise<string | null> => {
    if (turnstileTokenRef.current) {
      return turnstileTokenRef.current;
    }

    if (!window.turnstile || !turnstileIdRef.current) {
      return null;
    }

    try {
      window.turnstile.reset(turnstileIdRef.current);
    } catch {
      return null;
    }

    const endTime = Date.now() + 15_000;

    while (Date.now() < endTime) {
      if (turnstileTokenRef.current) {
        return turnstileTokenRef.current;
      }

      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 250);
      });
    }

    return null;
  };

  const sendMessage = async (messageText?: string) => {
    const text = (messageText ?? input).trim();

    if (!text || loadingRef.current) return;

    if (!configured) {
      setAssistantError(
        'The travel assistant is not configured yet. Please contact the website team.',
      );
      return;
    }

    recognitionRef.current?.stop();
    setIsListening(false);
    setVoiceError('');
    stopSpeaking();

    loadingRef.current = true;
    setIsLoading(true);
    setAssistantError('');
    setSecurityError('');
    setInput('');

    const updatedMessages: ChatMessage[] = [
      ...messages,
      { role: 'user', content: text },
    ];

    setMessages(updatedMessages);

    try {
      const token = await waitForTurnstileToken();

      if (!token) {
        setSecurityError(
          'Security verification is taking too long. Please try sending your message again.',
        );
        return;
      }

      const history = updatedMessages
        .slice(0, -1)
        .slice(-10)
        .map((item) => ({
          role: item.role,
          content: item.content,
        }));

      const response = await fetch(
        `${supabaseUrl.replace(/\/$/, '')}/functions/v1/ai-travel-assistant`,
        {
          method: 'POST',
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${anonKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: text,
            language,
            history,
            turnstileToken: token,
          }),
          signal: AbortSignal.timeout(35_000),
        },
      );

      const data: { reply?: string; error?: string } =
        await response.json().catch(() => ({}));

      if (!response.ok) {
        const errors: Record<string, string> = {
          bot_check_failed:
            'Security verification failed. Please try sending your message again.',
          ai_rate_limited:
            'The AI is receiving too many requests right now. Please try again shortly.',
          rate_limited:
            'You have sent several messages quickly. Please wait a moment.',
          assistant_unavailable:
            'The assistant is temporarily unavailable. Please try again later.',
          origin_not_allowed:
            'This website domain is not authorised to use the assistant.',
        };

        throw new Error(
          errors[data.error ?? ''] ||
            'Sorry, I could not process your request. Please try again.',
        );
      }

      if (typeof data.reply !== 'string' || !data.reply.trim()) {
        throw new Error('The assistant returned an empty response.');
      }

      const reply = data.reply.trim();

      setMessages((current) => [
        ...current,
        { role: 'model', content: reply },
      ]);

      if (autoSpeak) {
        void speakText(reply);
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.name === 'TimeoutError'
            ? 'The response took too long. Please try again.'
            : error.message
          : 'Something went wrong. Please try again.';

      setAssistantError(errorMessage);
    } finally {
      turnstileTokenRef.current = null;

      if (turnstileIdRef.current && window.turnstile) {
        try {
          window.turnstile.reset(turnstileIdRef.current);
        } catch {
          // The widget can be initialized again if necessary.
        }
      }

      loadingRef.current = false;
      setIsLoading(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage();
  };

  return (
    <div className="tia-root">
      <button
        type="button"
        className={`tia-launcher ${isOpen ? 'tia-launcher-open' : ''}`}
        onClick={() => setIsOpen((value) => !value)}
        aria-label={isOpen ? 'Close travel assistant' : 'Open travel assistant'}
        aria-expanded={isOpen}
        aria-controls="travel-assistant-panel"
      >
        {isOpen ? (
          <span className="tia-close-icon">×</span>
        ) : (
          <>
            <span className="tia-launcher-icon">
              <SparkleIcon size={20} />
            </span>
            <span className="tia-launcher-text">Plan your trip</span>
          </>
        )}
      </button>

      {isOpen && (
        <section
          className="tia-panel"
          id="travel-assistant-panel"
          aria-label="Travel In Himachal AI assistant"
        >
          <header className="tia-header">
            <div className="tia-brand">
              <div className="tia-avatar" aria-hidden="true">
                <SparkleIcon size={21} />
              </div>

              <div className="tia-brand-info">
                <strong>Travel Assistant</strong>
                <span>
                  <span className="tia-online-dot" />
                  AI travel guide
                </span>
              </div>
            </div>

            <div className="tia-header-actions">
              <label className="tia-language-label">
                <span className="tia-sr-only">Response language</span>
                <select
                  value={language}
                  onChange={(event) => {
                    const nextLanguage = event.target.value as Language;

                    setLanguage(nextLanguage);
                    setVoiceError('');

                    setMessages((current) => {
                      if (
                        current.length === 1 &&
                        current[0].role === 'model'
                      ) {
                        return [getInitialMessage(nextLanguage)];
                      }

                      return current;
                    });
                  }}
                  aria-label="Response language"
                >
                  <option value="auto">Auto</option>
                  <option value="en">English</option>
                  <option value="hi">हिन्दी</option>
                </select>
              </label>

              <button
                type="button"
                className={`tia-voice-toggle ${autoSpeak ? 'tia-voice-enabled' : ''}`}
                onClick={() => {
                  setAutoSpeak((value) => {
                    if (value) stopSpeaking();
                    return !value;
                  });
                }}
                aria-label={
                  autoSpeak
                    ? 'Turn off automatic voice replies'
                    : 'Turn on automatic voice replies'
                }
                title={autoSpeak ? 'Voice replies on' : 'Voice replies off'}
              >
                <SpeakerIcon muted={!autoSpeak} />
              </button>

              <button
                type="button"
                className="tia-minimise"
                onClick={() => setIsOpen(false)}
                aria-label="Minimise assistant"
              >
                −
              </button>
            </div>
          </header>

          <div className="tia-welcome-strip">
            Your personal Himachal travel planner
          </div>

          <div className="tia-messages" aria-live="polite">
            {messages.map((message, index) => (
              <div
                className={`tia-message-row ${
                  message.role === 'user' ? 'tia-user-row' : 'tia-model-row'
                }`}
                key={`${index}-${message.role}`}
              >
                {message.role === 'model' && (
                  <div className="tia-small-avatar" aria-hidden="true">
                    <SparkleIcon size={13} />
                  </div>
                )}

                <div
                  className={`tia-message ${
                    message.role === 'user'
                      ? 'tia-user-message'
                      : 'tia-model-message'
                  }`}
                >
                  {message.content}

                  {message.role === 'model' && (
                    <div className="tia-message-audio">
                      <button
                        type="button"
                        onClick={() => void speakText(message.content)}
                        aria-label="Read this response aloud"
                        title="Listen to response"
                      >
                        <SpeakerIcon />
                        <span>Listen</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}

            {messages.length === 1 && (
              <div className="tia-quick-prompts">
                <span className="tia-prompts-heading">Try asking</span>

                {QUICK_PROMPTS[language].map((prompt) => (
                  <button
                    type="button"
                    key={prompt}
                    onClick={() => void sendMessage(prompt)}
                    disabled={isLoading}
                  >
                    {prompt}
                    <span aria-hidden="true">↗</span>
                  </button>
                ))}
              </div>
            )}

            {isLoading && (
              <div className="tia-message-row tia-model-row">
                <div className="tia-small-avatar" aria-hidden="true">
                  <SparkleIcon size={13} />
                </div>
                <div className="tia-typing" aria-label="Assistant is typing">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {(assistantError || securityError || voiceError) && (
            <div className="tia-error" role="alert">
              {assistantError || securityError || voiceError}
            </div>
          )}

          <div className="tia-security">
            <div ref={turnstileContainerRef} className="tia-turnstile" />
          </div>

          <form className="tia-input-area" onSubmit={handleSubmit}>
            <textarea
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={
                isListening
                  ? 'Listening... Speak now'
                  : 'Ask anything about Himachal...'
              }
              rows={1}
              maxLength={1500}
              disabled={isLoading || !configured}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  void sendMessage();
                }
              }}
              aria-label="Your travel question"
            />

            <button
              type="button"
              className={`tia-mic ${isListening ? 'tia-mic-active' : ''}`}
              onClick={startListening}
              disabled={isLoading || !configured}
              aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
              title={isListening ? 'Stop listening' : 'Speak your question'}
            >
              {isListening ? (
                <span className="tia-recording-stop" aria-hidden="true" />
              ) : (
                <MicrophoneIcon />
              )}
            </button>

            <button
              type="submit"
              className="tia-send"
              disabled={!input.trim() || isLoading || !configured}
              aria-label="Send message"
            >
              <SendIcon />
            </button>
          </form>

          {isSpeaking && (
            <div className="tia-speaking-status">
              <span>{isPaused ? 'Voice paused' : 'Speaking response...'}</span>
              <button type="button" onClick={toggleSpeechPause}>
                {isPaused ? 'Resume' : 'Pause'}
              </button>
              <button type="button" onClick={stopSpeaking}>
                Stop
              </button>
            </div>
          )}

          <footer className="tia-footer">
            AI-generated suggestions. Please confirm final prices and travel
            conditions with the team.
          </footer>
        </section>
      )}
    </div>
  );
}
