/** Default configuration for dsh-shopping-search. */
export const DEFAULTS = {
  opencliBin: '/root/.local/share/dsh-shopping/opencli/node_modules/.bin/opencli',
  cdpEndpoint: 'http://127.0.0.1:9222',
  platforms: ['taobao', 'xianyu', 'pinduoduo', 'smzdm', 'zhuanzhuan'],
  researchPlatforms: ['bilibili', 'xiaohongshu', 'zhihu'],
  zhuanzhuanToken: '',
  requestTimeoutMs: 60000,
  minIntervalMs: 1500,
  cacheTtlMs: 600000,
  loginWaitMs: 7000,
  loginHoldMs: 900000,
  videoTranscribeScript: '/data/ida/tools/asr/transcribe.mjs',
  videoAsrThreads: 16,
  cuaEndpoint: 'http://127.0.0.1:18080/mcp',
}

/** Merge caller configuration over defaults and reject non-positive limits. */
export function normalizeConfig(raw = {}) {
  const merged = { ...DEFAULTS, ...raw }
  if (!Array.isArray(merged.platforms) || merged.platforms.length === 0) merged.platforms = [...DEFAULTS.platforms]
  for (const key of ['requestTimeoutMs', 'minIntervalMs', 'cacheTtlMs', 'loginWaitMs', 'loginHoldMs']) {
    if (typeof merged[key] !== 'number' || !Number.isFinite(merged[key]) || merged[key] < 0) merged[key] = DEFAULTS[key]
  }
  return merged
}
