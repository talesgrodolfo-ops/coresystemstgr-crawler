import * as cheerio from 'cheerio'
import { extractAll, extractAllSafe } from './extract.js'
import type { CrawlTarget, ExtractedItem } from './types.js'
import { extractLinks, shouldStop } from './urls.js'

function itemKey(pageUrl: string, fieldName: string) {
  return `${pageUrl}\0${fieldName}`
}

export function visitCapForGoal(goalNewItems: number) {
  return Math.min(Math.max(goalNewItems * 10, 30), 50)
}

export function isNewItem(
  item: ExtractedItem,
  latestValues: Map<string, string>,
  seenThisRun: Set<string>
): boolean {
  const key = itemKey(item.pageUrl, item.name)
  if (seenThisRun.has(key)) return false
  const previous = latestValues.get(key)
  return previous === undefined || previous !== item.value
}

export class AntibotBlockError extends Error {
  constructor(
    public status: number,
    public url: string
  ) {
    super(`Bloqueio anti-bot (HTTP ${status}) em ${url}`)
    this.name = 'AntibotBlockError'
  }
}

async function fetchHtml(url: string): Promise<string | null> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'CoreSystemsTGR-Crawler/1.0', Accept: 'text/html' },
  })
  if (res.status === 403 || res.status === 429) {
    throw new AntibotBlockError(res.status, url)
  }
  if (!res.ok) {
    if (res.status === 404 || res.status >= 500) return null
    throw new Error(`HTTP ${res.status} em ${url}`)
  }
  return res.text()
}

export async function collectNewItems(
  target: CrawlTarget,
  latestValues: Map<string, string>,
  goalNewItems = target.max_pages
): Promise<{ pages: string[]; items: ExtractedItem[] }> {
  if (target.crawl_mode === 'follow_links') {
    return collectFollowLinks(target, latestValues, goalNewItems)
  }

  const html = await fetchHtml(target.url)
  if (!html) throw new Error(`Não foi possível acessar ${target.url}`)
  const $ = cheerio.load(html)
  const seen = new Set<string>()
  const items: ExtractedItem[] = []

  for (const row of extractAllSafe($, target.fields)) {
    const item = { pageUrl: target.url, name: row.name, value: row.value }
    if (isNewItem(item, latestValues, seen)) {
      items.push(item)
      seen.add(itemKey(item.pageUrl, item.name))
      if (items.length >= goalNewItems) break
    }
  }

  return { pages: [target.url], items }
}

async function collectFollowLinks(
  target: CrawlTarget,
  latestValues: Map<string, string>,
  goalNewItems: number
) {
  const visitCap = visitCapForGoal(goalNewItems)
  const queue: { url: string; depth: number }[] = [{ url: target.url, depth: 0 }]
  const visited = new Set<string>()
  const pages: string[] = []
  const items: ExtractedItem[] = []
  const seen = new Set<string>()

  while (queue.length && items.length < goalNewItems && pages.length < visitCap) {
    const current = queue.shift()!
    if (visited.has(current.url) || shouldStop(current.url, target)) continue
    visited.add(current.url)

    const html = await fetchHtml(current.url)
    if (!html) continue
    pages.push(current.url)

    const $ = cheerio.load(html)
    for (const row of extractAllSafe($, target.fields)) {
      const item = { pageUrl: current.url, name: row.name, value: row.value }
      if (isNewItem(item, latestValues, seen)) {
        items.push(item)
        seen.add(itemKey(item.pageUrl, item.name))
        if (items.length >= goalNewItems) break
      }
    }

    if (items.length >= goalNewItems) break

    if (current.depth < target.max_depth) {
      for (const link of extractLinks(html, current.url, target)) {
        if (!visited.has(link)) queue.push({ url: link, depth: current.depth + 1 })
      }
    }
  }

  return { pages, items }
}
