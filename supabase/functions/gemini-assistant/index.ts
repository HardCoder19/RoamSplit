// Supabase Edge Function: gemini-assistant
// Uses fast low-latency thinking config and automatic failover across Flash models.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { GoogleGenAI, ThinkingLevel } from 'npm:@google/genai@1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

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
      model = 'gemini-3.5-flash-lite',
      systemInstruction,
      parts,
      responseMimeType = 'application/json',
    } = body;

    if (!Array.isArray(parts) || parts.length === 0) {
      return new Response(
        JSON.stringify({ error: 'Request parts are required.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const ai = new GoogleGenAI({ apiKey });
    const candidateModels = Array.from(new Set([model, ...FALLBACK_MODELS]));
    let lastError: unknown = null;

    for (const candidate of candidateModels) {
      try {
        const response = await ai.models.generateContent({
          model: candidate,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction,
            responseMimeType,
            temperature: 0.35,
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
          },
        });

        return new Response(
          JSON.stringify({ text: response.text ?? '', modelUsed: candidate }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient = /503|429|UNAVAILABLE|OVERLOADED|RESOURCE_EXHAUSTED|high demand|not found|404/i.test(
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
