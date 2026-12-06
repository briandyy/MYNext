/**
 * Worker bindings. Secrets come from `wrangler secret put` in production and from the git-ignored `.env`
 * during `wrangler dev`; non-secret config lives in `wrangler.jsonc` "vars".
 */
export interface Env {
  // secrets
  WANDB_API_KEY?: string;
  WANDB_PROJECT?: string;
  MAPBOX_SERVER_TOKEN?: string;
  OTP_AUTH_TOKEN?: string;
  OPEN_METEO_API_KEY?: string;
  // config
  WANDB_BASE_URL?: string;
  WANDB_MODEL?: string;
  OTP_GRAPHQL_URL?: string;
  GTFS_API_BASE?: string;
  OPEN_METEO_BASE_URL?: string;
  APP_TIMEZONE?: string;
  /** comma-separated list of allowed browser origins (exact match) */
  ALLOWED_ORIGIN?: string;
  AI_MAX_REQUESTS_PER_DAY?: string;
  AI_MAX_VISION_PAGES_PER_DAY?: string;
  PROVIDER_TIMEOUT_MS?: string;
}

/** Fixed upstream hosts (no URL ever comes from the client — PRD §12, SSRF). */
export const cfg = (env: Env) => ({
  wandbBase: (env.WANDB_BASE_URL || 'https://api.inference.wandb.ai/v1').replace(/\/+$/, ''),
  wandbModel: env.WANDB_MODEL || 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
  otpUrl: env.OTP_GRAPHQL_URL || '',
  meteoBase: (env.OPEN_METEO_BASE_URL || 'https://api.open-meteo.com/v1').replace(/\/+$/, ''),
  timezone: env.APP_TIMEZONE || 'Asia/Kuala_Lumpur',
  timeoutMs: clampInt(env.PROVIDER_TIMEOUT_MS, 20000, 2000, 28000),
  aiPerDay: clampInt(env.AI_MAX_REQUESTS_PER_DAY, 300, 0, 100000),
  visionPerDay: clampInt(env.AI_MAX_VISION_PAGES_PER_DAY, 100, 0, 100000),
});

function clampInt(v: string | undefined, dflt: number, min: number, max: number) {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}
