export interface WorkerEnv {
  /** SQLite-backed Durable Object binding (supported on Cloudflare Workers Free plan) */
  GAME_ROOMS: DurableObjectNamespace;
  /**
   * Comma-separated list of allowed frontend origins (Cloudflare Pages URL, custom domain).
   * Example: "https://would-you-rather.pages.dev,https://wyr.example.com"
   */
  ALLOWED_ORIGINS?: string;
}

export const SESSION_COOKIE_NAME = 'wyr_session';
export const SESSION_COOKIE_MAX_AGE = 60 * 60 * 3; // 3 hours (matches 2h idle TTL + buffer)
