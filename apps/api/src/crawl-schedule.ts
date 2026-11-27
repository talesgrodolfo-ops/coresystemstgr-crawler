import type { Store } from './store-interface.js'
import type { CrawlSchedule } from './types.js'

const DEFAULT_INTERVAL_MINUTES = 10

export function shouldRunCrawl(schedule: CrawlSchedule, now = Date.now()): { run: boolean; reason?: string } {
  if (schedule.pausedUntil) {
    const until = Date.parse(schedule.pausedUntil)
    if (!Number.isNaN(until) && now < until) {
      return { run: false, reason: schedule.antibotBlockActive ? 'antibot_pause' : 'paused' }
    }
  }

  if (schedule.lastRunAt) {
    const last = Date.parse(schedule.lastRunAt)
    const gap = schedule.intervalMinutes * 60 * 1000
    if (!Number.isNaN(last) && now - last < gap) {
      return { run: false, reason: 'interval' }
    }
  }

  return { run: true }
}

export async function markCrawlRun(store: Store) {
  const schedule = await store.getCrawlSchedule()
  return store.setCrawlSchedule({
    lastRunAt: new Date().toISOString(),
    antibotBlockActive: false,
    pausedUntil: schedule.antibotBlockActive ? null : schedule.pausedUntil,
  })
}

export async function activateAntibotPause(store: Store) {
  const pausedUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  return store.setCrawlSchedule({
    antibotBlockActive: true,
    pausedUntil,
  })
}

export async function setCrawlIntervalFromTelegram(store: Store, minutes: number) {
  if (minutes < 0) {
    const pausedUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    return store.setCrawlSchedule({
      intervalMinutes: DEFAULT_INTERVAL_MINUTES,
      antibotBlockActive: true,
      pausedUntil,
      lastRunAt: new Date().toISOString(),
    })
  }

  return store.setCrawlSchedule({
    intervalMinutes: minutes,
    antibotBlockActive: false,
    pausedUntil: null,
    lastRunAt: new Date().toISOString(),
  })
}

export function formatIntervalLabel(minutes: number) {
  if (minutes < 60) return `${minutes} min`
  if (minutes % 60 === 0) return `${minutes / 60} h`
  return `${minutes} min`
}

export function defaultCrawlSchedule(): CrawlSchedule {
  return {
    intervalMinutes: DEFAULT_INTERVAL_MINUTES,
    lastRunAt: null,
    pausedUntil: null,
    antibotBlockActive: false,
    lastAntibotAlertAt: null,
  }
}
