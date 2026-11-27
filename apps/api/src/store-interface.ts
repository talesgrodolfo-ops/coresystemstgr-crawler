import type {
  ApiToken,
  CrawlFailure,
  CrawlItem,
  CrawlRun,
  CrawlSchedule,
  CrawlTarget,
  N8nIntegrationConfig,
  RateLimitConfig,
  TelegramPending,
} from './types.js'

export interface Store {
  getTargets(enabledOnly?: boolean): Promise<CrawlTarget[]>
  getTarget(id: string): Promise<CrawlTarget | null>
  upsertTarget(target: Omit<CrawlTarget, 'created_at' | 'updated_at'> & { created_at?: string }): Promise<CrawlTarget>
  deleteTarget(id: string): Promise<void>
  getLatestItemValues(targetId: string): Promise<Map<string, string>>
  addSuccess(
    run: CrawlRun,
    items: { pageUrl: string; name: string; value: string }[]
  ): Promise<{ saved: boolean; itemsSaved: number; itemsSkipped: number }>
  addFailure(failure: CrawlFailure): Promise<void>
  getStats(): Promise<{
    totals: Record<string, number>
    last7Days: { day: string; runs: number; successes: number }[]
  }>
  getRuns(limit: number, targetId?: string): Promise<CrawlRun[]>
  getFailures(limit: number): Promise<CrawlFailure[]>
  getItems(runId: string): Promise<CrawlItem[]>
  listTokens(): Promise<Array<Pick<ApiToken, 'id' | 'name' | 'token_prefix' | 'scopes' | 'created_at' | 'last_used_at'>>>
  createToken(name: string, scopes: ApiToken['scopes']): Promise<{ token: string; meta: ApiToken }>
  revokeToken(id: string): Promise<void>
  validateToken(raw: string, requiredScope?: ApiToken['scopes'][number]): Promise<ApiToken | null>
  getN8nIntegration(): Promise<N8nIntegrationConfig>
  setN8nIntegration(config: N8nIntegrationConfig): Promise<N8nIntegrationConfig>
  getRateLimitConfig(): Promise<RateLimitConfig>
  setRateLimitConfig(config: RateLimitConfig): Promise<RateLimitConfig>
  getCrawlSchedule(): Promise<CrawlSchedule>
  setCrawlSchedule(schedule: Partial<CrawlSchedule>): Promise<CrawlSchedule>
  countRateLimitEvents(bucket: string, windowMs: number): Promise<number>
  addRateLimitEvent(bucket: string): Promise<void>
  createTelegramPending(pending: TelegramPending): Promise<void>
  getLatestTelegramPending(chatId: string): Promise<TelegramPending | null>
  resolveTelegramPending(chatId: string, targetId: string, failureId: string): Promise<void>
}
