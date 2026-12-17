// Supabase Edge Function: gemini-assistant
// Adaptive thinking: uses `minimal` thinking for fast chat & restaurant/spot recommendations,
// and `low` thinking for receipt/screenshot OCR and multi-day itinerary parsing.
// Includes per-model timeouts and automatic failover across current Gemini models.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { GoogleGenAI, ThinkingLevel } from 'npm:@google/genai@3';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const FAST_DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const CHAT_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
];
const COMPLEX_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
];

const MODELS_SUPPORTING_MINIMAL = new Set([
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.6-flash',
]);

type TaskType = 'receipt' | 'itinerary' | 'chat';

interface InputPart {
  text?: string;
  inlineData?: {
    mimeType?: string;
    data?: string;
  };
}

interface ContentTurn {
  role: 'user' | 'model';
  parts: InputPart[];
}

function normalizeModel(rawModel: unknown): string {
  if (typeof rawModel !== 'string' || !rawModel.trim()) {
    return FAST_DEFAULT_MODEL;
  }
  const trimmed = rawModel.trim();
  // Redirect legacy or deprecated models to supported current models
  if (/^gemini-(1\.|2\.|4-argon)/i.test(trimmed)) {
    return 'gemini-4-hydrogen';
  }
  // Map older client preset defaults to our current fast/balanced lineup
  if (trimmed === 'gemini-3.6-flash') {
    return FAST_DEFAULT_MODEL;
  }
  if (trimmed === 'gemini-3.8-flash') {
    return 'gemini-4-hydrogen';
  }
  return trimmed;
}

function classifyTask(parts: InputPart[]): TaskType {
  const hasInlineMedia = parts.some(
    (p) => Boolean(p && typeof p === 'object' && p.inlineData && p.inlineData.data)
  );
  if (hasInlineMedia) {
    return 'receipt';
  }

  const combinedText = parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('\n');

  if (
    combinedText.includes('ATTACHED TRIP DOCUMENT') ||
    combinedText.length > 1800 ||
    /\b(full itinerary|multi[- ]?day|\d+\s*[- ]?day\s+(trip|itinerary|plan)|plan\s+(a|an|our|my)\s+.*(trip|vacation|itinerary))\b/i.test(
      combinedText
    )
  ) {
    return 'itinerary';
  }

  return 'chat';
}

function resolveThinkingLevel(model: string, taskType: TaskType): ThinkingLevel {
  const desired = taskType === 'chat' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
  if (desired === ThinkingLevel.MINIMAL && !MODELS_SUPPORTING_MINIMAL.has(model)) {
    return ThinkingLevel.LOW;
  }
  return desired;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const requestStart = Date.now();

  try {
    const apiKey = Deno.env.get('GEMINI_API_KEY');
    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: 'GEMINI_API_KEY secret is not configured in Supabase yet.',
        }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const body = await req.json();
    const {
      model = FAST_DEFAULT_MODEL,
      systemInstruction,
      parts,
      contents: rawContents,
      responseMimeType = 'application/json',
    } = body;

    let contents: ContentTurn[] = [];
    if (Array.isArray(rawContents) && rawContents.length > 0) {
      contents = rawContents.filter(
        (t: unknown): t is ContentTurn =>
          Boolean(
            t &&
              typeof t === 'object' &&
              ((t as ContentTurn).role === 'user' || (t as ContentTurn).role === 'model') &&
              Array.isArray((t as ContentTurn).parts) &&
              (t as ContentTurn).parts.length > 0
          )
      );
    }

    if (contents.length === 0) {
      if (!Array.isArray(parts) || parts.length === 0) {
        return new Response(
          JSON.stringify({ error: 'Request parts or contents are required.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      contents = [{ role: 'user', parts }];
    }

    // Classify task complexity based on the latest user turn so earlier receipt photos
    // in conversation history never slow down quick follow-up text questions.
    const latestUserTurn =
      [...contents].reverse().find((t) => t.role === 'user') ?? contents[contents.length - 1];
    const taskType = classifyTask(latestUserTurn.parts);
    const primaryModel = normalizeModel(model);
    const fallbacks = taskType === 'chat' ? CHAT_FALLBACK_MODELS : COMPLEX_FALLBACK_MODELS;
    const candidateModels = Array.from(new Set([primaryModel, ...fallbacks]));
    const timeoutMs = taskType === 'chat' ? 14_000 : 24_000;

    const ai = new GoogleGenAI({ apiKey });
    let lastError: unknown = null;

    for (const candidate of candidateModels) {
      const thinkingLevel = resolveThinkingLevel(candidate, taskType);
      const attemptStart = Date.now();

      try {
        const response = await ai.models.generateContent({
          model: candidate,
          contents,
          config: {
            systemInstruction,
            responseMimeType,
            temperature: taskType === 'receipt' ? 0.15 : 0.35,
            abortSignal: AbortSignal.timeout(timeoutMs),
            thinkingConfig: {
              thinkingLevel,
            },
          },
        });

        const text = response.text?.trim() ?? '';
        if (!text) {
          throw new Error(`Empty response from ${candidate}`);
        }

        const elapsedMs = Date.now() - requestStart;
        const attemptMs = Date.now() - attemptStart;
        console.log(
          JSON.stringify({
            event: 'gemini_assistant_ok',
            taskType,
            modelUsed: candidate,
            thinkingLevel,
            attemptMs,
            elapsedMs,
          })
        );

        return new Response(
          JSON.stringify({
            text,
            modelUsed: candidate,
            taskType,
            thinkingLevel,
            elapsedMs,
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      } catch (err) {
        lastError = err;
        const attemptMs = Date.now() - attemptStart;
        const errName = err instanceof Error ? err.name : '';
        const msg = err instanceof Error ? err.message : String(err);

        console.warn(
          JSON.stringify({
            event: 'gemini_assistant_attempt_failed',
            taskType,
            candidate,
            thinkingLevel,
            attemptMs,
            error: msg.slice(0, 240),
          })
        );

        const isTransient =
          errName === 'TimeoutError' ||
          errName === 'AbortError' ||
          /500|502|503|504|429|404|UNAVAILABLE|OVERLOADED|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|high demand|not found|timeout|aborted|Empty response/i.test(
            msg
          );

        if (!isTransient) {
          throw err;
        }
      }
    }

    throw lastError ?? new Error('All Gemini models are currently unavailable.');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    const isRateLimited = /429|RESOURCE_EXHAUSTED|quota/i.test(message);
    return new Response(
      JSON.stringify({
        error: isRateLimited
          ? 'Gemini free-tier rate limit reached. Wait a few seconds and try again.'
          : message,
      }),
      {
        status: isRateLimited ? 429 : 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});
