import {
  GenerateContentParameters,
  GenerateContentResponse,
  GoogleGenAI,
  ThinkingLevel,
} from '@google/genai';
import { GroundingCitation } from '../src/engine/types';
import {
  GeminiModelRegistrySnapshot,
  getSharedGeminiRegistrySnapshot,
  recordSharedGeminiModelOutcome,
  updateSharedGeminiRegistryConfig,
} from '../src/engine/geminiRegistry';

export const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const GEMINI_CIRCUIT_FAILURE_THRESHOLD = 4;
const GEMINI_CIRCUIT_COOLDOWN_MS = 60_000;
const DEFAULT_GEMINI_TIMEOUT_MS = Number(process.env.GEMINI_REQUEST_TIMEOUT_MS) || 28_000;

let geminiConsecutiveFailures = 0;
let geminiCircuitOpenUntil = 0;
let geminiTotalCalls = 0;
let geminiTotalSuccesses = 0;
let geminiTotalFailures = 0;
let geminiLastErrorAt: number | null = null;

export function getGeminiCircuitStatus() {
  const now = Date.now();
  const circuitOpen = geminiCircuitOpenUntil > now;
  return {
    circuitOpen,
    cooldownRemainingSec: circuitOpen ? Math.ceil((geminiCircuitOpenUntil - now) / 1000) : 0,
    consecutiveFailures: geminiConsecutiveFailures,
    totalCalls: geminiTotalCalls,
    totalSuccesses: geminiTotalSuccesses,
    totalFailures: geminiTotalFailures,
    lastErrorAt: geminiLastErrorAt,
  };
}

export function getServerGeminiRegistrySnapshot(): GeminiModelRegistrySnapshot {
  const apiKey = process.env.GEMINI_API_KEY;
  const configured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.trim().length >= 10);
  return updateSharedGeminiRegistryConfig(configured);
}

function recordGeminiSuccess() {
  geminiConsecutiveFailures = 0;
  geminiCircuitOpenUntil = 0;
  geminiTotalCalls += 1;
  geminiTotalSuccesses += 1;
}

function recordGeminiFailure() {
  geminiTotalCalls += 1;
  geminiTotalFailures += 1;
  geminiConsecutiveFailures += 1;
  geminiLastErrorAt = Date.now();
  if (geminiConsecutiveFailures >= GEMINI_CIRCUIT_FAILURE_THRESHOLD) {
    geminiCircuitOpenUntil = Date.now() + GEMINI_CIRCUIT_COOLDOWN_MS;
  }
}

export async function withPromiseTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timeout after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.trim().length < 10) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function getDecisionsGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.trim().length < 10) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractRawErrorMessage(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message || '';
  if (typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

export function isTransientGeminiError(err: unknown): boolean {
  const raw = extractRawErrorMessage(err).toLowerCase();
  return (
    raw.includes('503') ||
    raw.includes('unavailable') ||
    raw.includes('high demand') ||
    raw.includes('overloaded') ||
    raw.includes('429') ||
    raw.includes('resource_exhausted') ||
    raw.includes('rate limit') ||
    raw.includes('quota') ||
    raw.includes('502') ||
    raw.includes('504') ||
    raw.includes('deadline_exceeded') ||
    raw.includes('etimedout') ||
    raw.includes('econnreset') ||
    raw.includes('fetch failed')
  );
}

export function formatGeminiErrorVi(err: unknown): string {
  const raw = extractRawErrorMessage(err).trim();
  const lower = raw.toLowerCase();

  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return 'Mô hình AI đang quá tải tạm thời (503)';
  }
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('rate limit') || lower.includes('quota')) {
    return 'Hệ thống AI chạm giới hạn tần suất tạm thời (429)';
  }
  if (lower.includes('deadline_exceeded') || lower.includes('timeout') || lower.includes('etimedout')) {
    return 'Phản hồi AI quá thời gian chờ (Timeout)';
  }
  if (lower.includes('api_key') || lower.includes('unauthenticated') || lower.includes('permission_denied') || lower.includes('401') || lower.includes('403')) {
    return 'Khóa truy cập dịch vụ AI chưa hợp lệ hoặc thiếu quyền';
  }

  // Try to unwrap JSON error payload cleanly so raw JSON never leaks
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: { code?: number; message?: string; status?: string } | string; message?: string };
      if (parsed.error && typeof parsed.error === 'object') {
        const code = parsed.error.code;
        if (code === 503 || parsed.error.status === 'UNAVAILABLE') {
          return 'Mô hình AI đang quá tải tạm thời (503)';
        }
        if (code === 429 || parsed.error.status === 'RESOURCE_EXHAUSTED') {
          return 'Hệ thống AI chạm giới hạn tần suất tạm thời (429)';
        }
        if (typeof parsed.error.message === 'string' && parsed.error.message.trim()) {
          return `Dịch vụ AI gián đoạn${code ? ` (${code})` : ''}`;
        }
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return parsed.message.slice(0, 120);
      }
    } catch {
      // fall through
    }
    return 'Dịch vụ AI tạm thời gián đoạn';
  }

  return raw.length > 140 ? `${raw.slice(0, 137)}...` : raw || 'Dịch vụ AI tạm thời gián đoạn';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GeminiRetryOptions {
  contents: GenerateContentParameters['contents'];
  config?: GenerateContentParameters['config'];
  primaryModel?: string;
  fallbackModel?: string;
  thinkingLevel?: ThinkingLevel;
  timeoutMs?: number;
}

export async function generateContentWithRetryFallback(
  ai: GoogleGenAI,
  options: GeminiRetryOptions
): Promise<{ response: GenerateContentResponse; modelUsed: string; thinkingLevelUsed?: string }> {
  const status = getGeminiCircuitStatus();
  if (status.circuitOpen) {
    throw new Error(`Gemini circuit breaker OPEN (cooldown ${status.cooldownRemainingSec}s)`);
  }

  const primary = options.primaryModel || PRIMARY_GEMINI_MODEL;
  const fallback = options.fallbackModel || FALLBACK_GEMINI_MODEL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;

  const attempts: Array<{ model: string; delayBeforeMs: number }> = [
    { model: primary, delayBeforeMs: 0 },
    { model: fallback, delayBeforeMs: 450 },
    { model: fallback, delayBeforeMs: 850 },
  ];

  let lastError: unknown;

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (attempt.delayBeforeMs > 0) {
      await sleep(attempt.delayBeforeMs);
    }

    const supportsThinking = attempt.model === 'gemini-4-hydrogen' || attempt.model === 'gemini-4-neon';
    const effectiveConfig: GenerateContentParameters['config'] | undefined =
      options.config || (supportsThinking && options.thinkingLevel)
        ? {
            ...(options.config ?? {}),
            ...(supportsThinking && options.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: options.thinkingLevel } }
              : {}),
          }
        : undefined;

    const attemptStarted = Date.now();
    try {
      const response = await withPromiseTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: options.contents,
          config: effectiveConfig,
        }),
        timeoutMs,
        `Gemini(${attempt.model})`
      );
      recordSharedGeminiModelOutcome({
        model: attempt.model,
        ok: true,
        latencyMs: Date.now() - attemptStarted,
      });
      recordGeminiSuccess();
      return {
        response,
        modelUsed: attempt.model,
        thinkingLevelUsed: supportsThinking && options.thinkingLevel ? String(options.thinkingLevel) : undefined,
      };
    } catch (err) {
      lastError = err;
      recordSharedGeminiModelOutcome({
        model: attempt.model,
        ok: false,
        latencyMs: Date.now() - attemptStarted,
        error: err,
      });
      if (!isTransientGeminiError(err) || i === attempts.length - 1) {
        recordGeminiFailure();
        throw err;
      }
      console.warn(
        `[GeminiHelper] Model ${attempt.model} gặp lỗi tạm thời (${formatGeminiErrorVi(err)}), chuyển thử bước tiếp theo...`
      );
    }
  }

  recordGeminiFailure();
  throw lastError instanceof Error ? lastError : new Error('Gemini API unavailable');
}

export async function generateContentStreamWithRetryFallback(
  ai: GoogleGenAI,
  options: GeminiRetryOptions & { onTextChunk?: (chunkText: string, accumulatedChars: number) => void }
): Promise<{ fullText: string; modelUsed: string; thinkingLevelUsed?: string }> {
  const status = getGeminiCircuitStatus();
  if (status.circuitOpen) {
    throw new Error(`Gemini circuit breaker OPEN (cooldown ${status.cooldownRemainingSec}s)`);
  }

  const primary = options.primaryModel || PRIMARY_GEMINI_MODEL;
  const fallback = options.fallbackModel || FALLBACK_GEMINI_MODEL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS + 10_000;
  const attempts: Array<{ model: string; delayBeforeMs: number }> = [
    { model: primary, delayBeforeMs: 0 },
    { model: fallback, delayBeforeMs: 450 },
  ];

  let lastError: unknown;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (attempt.delayBeforeMs > 0) {
      await sleep(attempt.delayBeforeMs);
    }

    const supportsThinking = attempt.model === 'gemini-4-hydrogen' || attempt.model === 'gemini-4-neon';
    const effectiveConfig: GenerateContentParameters['config'] | undefined =
      options.config || (supportsThinking && options.thinkingLevel)
        ? {
            ...(options.config ?? {}),
            ...(supportsThinking && options.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: options.thinkingLevel } }
              : {}),
          }
        : undefined;

    let fullText = '';
    const streamStarted = Date.now();
    try {
      const consumeStream = async () => {
        const stream = await ai.models.generateContentStream({
          model: attempt.model,
          contents: options.contents,
          config: effectiveConfig,
        });
        for await (const chunk of stream) {
          const piece = chunk.text ?? '';
          if (piece) {
            fullText += piece;
            options.onTextChunk?.(piece, fullText.length);
          }
        }
      };

      await withPromiseTimeout(consumeStream(), timeoutMs, `GeminiStream(${attempt.model})`);
      if (!fullText.trim()) {
        throw new Error('Empty stream payload returned from Gemini');
      }
      recordSharedGeminiModelOutcome({
        model: attempt.model,
        ok: true,
        latencyMs: Date.now() - streamStarted,
      });
      recordGeminiSuccess();
      return {
        fullText,
        modelUsed: attempt.model,
        thinkingLevelUsed: supportsThinking && options.thinkingLevel ? String(options.thinkingLevel) : undefined,
      };
    } catch (err) {
      lastError = err;
      recordSharedGeminiModelOutcome({
        model: attempt.model,
        ok: false,
        latencyMs: Date.now() - streamStarted,
        error: err,
      });
      if (fullText.length > 0 || !isTransientGeminiError(err) || i === attempts.length - 1) {
        recordGeminiFailure();
        throw err;
      }
    }
  }

  recordGeminiFailure();
  throw lastError instanceof Error ? lastError : new Error('Gemini stream unavailable');
}

interface MacroGroundingCacheEntry {
  summary: string | null;
  sources: GroundingCitation[];
  expiresAt: number;
}

const macroGroundingCache = new Map<string, MacroGroundingCacheEntry>();

export async function fetchGroundedMacroContext(
  ai: GoogleGenAI | null,
  baseAsset: string
): Promise<{ summary: string | null; sources: GroundingCitation[] }> {
  if (!ai) return { summary: null, sources: [] };
  if (getGeminiCircuitStatus().circuitOpen) return { summary: null, sources: [] };
  const key = baseAsset.toUpperCase().trim() || 'BTC';
  const now = Date.now();
  const cached = macroGroundingCache.get(key);
  if (cached && cached.expiresAt > now) {
    return { summary: cached.summary, sources: cached.sources };
  }

  const started = Date.now();
  try {
    const response = await withPromiseTimeout(
      ai.models.generateContent({
        model: PRIMARY_GEMINI_MODEL,
        contents: `Tóm tắt ngắn gọn bằng tiếng Việt (tối đa 3 câu) các yếu tố vĩ mô, dòng vốn ETF, thanh khoản hoặc tin tức quan trọng nhất ảnh hưởng đến ${key} và thị trường crypto trong 24-48 giờ gần đây.`,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      12_000,
      `GoogleSearchGrounding(${key})`
    );
    recordSharedGeminiModelOutcome({
      model: PRIMARY_GEMINI_MODEL,
      ok: true,
      latencyMs: Date.now() - started,
    });

    const summary = (response.text ?? '').trim() || null;
    const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const seen = new Set<string>();
    const sources: GroundingCitation[] = [];
    for (const chunk of rawChunks) {
      const uri = chunk?.web?.uri;
      const title = chunk?.web?.title;
      if (uri && title && !seen.has(uri)) {
        seen.add(uri);
        sources.push({ title, uri });
      }
      if (sources.length >= 5) break;
    }

    macroGroundingCache.set(key, { summary, sources, expiresAt: now + 300_000 });
    return { summary, sources };
  } catch (err) {
    recordSharedGeminiModelOutcome({
      model: PRIMARY_GEMINI_MODEL,
      ok: false,
      latencyMs: Date.now() - started,
      error: err,
    });
    console.warn(`[GeminiHelper] Google Search grounding skipped for ${key}: ${formatGeminiErrorVi(err)}`);
    return { summary: null, sources: [] };
  }
}

export function safeParseAiJson(rawText: string): Record<string, unknown> | null {
  if (typeof rawText !== 'string') return null;
  let trimmed = rawText.trim();
  if (!trimmed) return null;
  // Strip optional markdown code fences if a fallback model emits them
  if (trimmed.startsWith('```')) {
    trimmed = trimmed.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function sanitizeAiString(val: unknown, maxLen = 400): string | undefined {
  if (typeof val !== 'string') return undefined;
  const cleaned = val.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  return cleaned ? cleaned.slice(0, maxLen) : undefined;
}

export function sanitizeAiStringArray(val: unknown, maxItems = 8, maxLen = 220): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  const out = val
    .map((item) => sanitizeAiString(item, maxLen))
    .filter((s): s is string => Boolean(s))
    .slice(0, maxItems);
  return out.length > 0 ? out : undefined;
}

