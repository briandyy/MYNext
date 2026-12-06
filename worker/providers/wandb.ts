import { fail } from '../lib/errors';
import { upstream } from '../lib/http';

/**
 * W&B Inference (OpenAI-compatible chat completions). Fixed model and base URL from server config; the client
 * can never pick a model, URL or raw prompt (PRD §12: no generic LLM proxy). JSON mode is required and the
 * reply is parsed + schema-validated by the caller.
 */
export type ChatContent = string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[];

export async function chatJson(
  opts: { base: string; model: string; apiKey: string; project?: string; timeoutMs: number; unavailable: 'AI_UNAVAILABLE' | 'VISION_UNAVAILABLE' },
  system: string,
  user: ChatContent,
  maxTokens: number,
): Promise<unknown> {
  const res = await upstream(
    'wandb',
    `${opts.base}/chat/completions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
        ...(opts.project ? { 'OpenAI-Project': opts.project } : {}),
      },
      body: JSON.stringify({
        model: opts.model,
        temperature: 0,
        max_tokens: maxTokens,
        reasoning_effort: 'low',
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    },
    opts.timeoutMs,
  ).catch((e) => {
    // connection failure → capability-specific code; RATE_LIMITED/PROVIDER_TIMEOUT pass through
    if (e && typeof e === 'object' && 'code' in e && (e.code === 'RATE_LIMITED' || e.code === 'PROVIDER_TIMEOUT')) throw e;
    throw fail(opts.unavailable, true, 502);
  });
  if (res.status === 401 || res.status === 403) throw fail(opts.unavailable, false, 502);
  if (res.status === 402) throw fail('BUDGET_EXHAUSTED', false, 429);
  if (!res.ok) throw fail(opts.unavailable, res.status >= 500, 502);
  let body: { choices?: { message?: { content?: string | null }; finish_reason?: string }[] };
  try {
    body = await res.json();
  } catch {
    throw fail(opts.unavailable, true, 502);
  }
  const choice = body.choices?.[0];
  // truncated JSON is never "repaired" into a partial answer
  if (!choice || choice.finish_reason === 'length') throw fail('SCHEMA_INVALID', true, 502);
  const text = (choice.message?.content ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('SCHEMA_INVALID', true, 502);
  }
}
