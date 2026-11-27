import * as cheerio from 'cheerio'
import { itemKey, type CrawlItemInput } from './dedupe-items.js'
import type { CrawlField, CrawlTarget } from './types.js'

export type ExtractedItem = CrawlItemInput

function extractField($: cheerio.CheerioAPI, field: CrawlField): string {
  for (const selector of [field.selector, ...(field.fallbacks ?? [])]) {
    const el = $(selector).first()
    if (!el.length) continue
    if (!field.attribute || field.attribute === 'text') {
      const value = el.text().trim()
      if (value) return value
    } else if (field.attribute === 'html') {
      const value = el.html()?.trim()
      if (value) return value
    } else {
      const value = el.attr(field.attribute)?.trim()
      if (value) return value
    }
  }
  throw new Error(`Nenhum seletor encontrou valor para "${field.name}"`)
}

function extractAllSafe($: cheerio.CheerioAPI, fields: CrawlField[]) {
  const rows: { name: string; value: string }[] = []
  for (const field of fields) {
    try {
      rows.push({ name: field.name, value: extractField($, field) })
    } catch {
      /* campo ausente */
    }
  }
  return rows
}

function normalizeUrl(href: string, base: string): string | null {
  try {
    const url = new URL(href, base)
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

function matchesPatterns(url: string, patterns: string[]): boolean {
  if (!patterns.length) return true
  return patterns.some((p) => {
    try {
      return new RegExp(p, 'i').test(url)
    } catch {
      return url.includes(p)
    }
  })
}

function shouldStop(url: string, target: CrawlTarget): boolean {
  return target.stop_url_patterns.length > 0 && matchesPatterns(url, target.stop_url_patterns)
}

function isAllowed(url: string, target: CrawlTarget, origin: string): boolean {
  if (shouldStop(url, target)) return false
  if (target.allowed_url_patterns.length) return matchesPatterns(url, target.allowed_url_patterns)
  try {
    return new URL(url).origin === origin
  } catch {
    return false
  }
}

function extractLinks(html: string, pageUrl: string, target: CrawlTarget): string[] {
  const origin = new URL(pageUrl).origin
  const hrefRegex = /href=["']([^"'#]+)["']/gi
  const found = new Set<string>()
  let match: RegExpExecArray | null
  while ((match = hrefRegex.exec(html)) !== null) {
    const normalized = normalizeUrl(match[1], pageUrl)
    if (normalized && isAllowed(normalized, target, origin)) found.add(normalized)
  }
  return [...found]
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class AntibotBlockError extends Error {
  readonly status: number
  readonly url: string

  constructor(status: number, url: string) {
    super(`Bloqueio anti-bot (HTTP ${status}) em ${url}`)
    this.name = 'AntibotBlockError'
    this.status = status
    this.url = url
  }
}

function isAntibotStatus(status: number) {
  return status === 403 || status === 429
}

export async function fetchHtml(url: string): Promise<string | null> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; CoreSystemsTGR-Crawler/1.0)',
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    },
  })
  if (isAntibotStatus(res.status)) {
    throw new AntibotBlockError(res.status, url)
  }
  if (!res.ok) {
    if (res.status === 404 || res.status >= 500) return null
    throw new Error(`HTTP ${res.status} em ${url}`)
  }
  return res.text()
}

/** Limite de páginas visitadas ao buscar N itens novos (evita loop infinito / timeout). */
export function visitCapForGoal(goalNewItems: number) {
  return Math.min(Math.max(goalNewItems * 10, 30), 50)
}

export function isNewItem(
  item: CrawlItemInput,
  latestValues: Map<string, string>,
  seenThisRun: Set<string>
): boolean {
  const key = itemKey(item.pageUrl, item.name)
  if (seenThisRun.has(key)) return false
  const previous = latestValues.get(key)
  return previous === undefined || previous !== item.value
}

export async function collectNewItems(
  target: CrawlTarget,
  latestValues: Map<string, string>,
  goalNewItems = target.max_pages
): Promise<{ pages: string[]; items: ExtractedItem[]; goal: number }> {
  if (target.crawl_mode === 'follow_links') {
    return collectFollowLinksNewItems(target, latestValues, goalNewItems)
  }
  return collectSingleNewItems(target, latestValues, goalNewItems)
}

async function collectSingleNewItems(
  target: CrawlTarget,
  latestValues: Map<string, string>,
  goalNewItems: number
) {
  const html = await fetchHtml(target.url)
  if (!html) throw new Error(`Não foi possível acessar ${target.url} (sem conteúdo)`)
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

  return { pages: [target.url], items, goal: goalNewItems }
}

async function collectFollowLinksNewItems(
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
    await sleep(350)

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

  return { pages, items, goal: goalNewItems }
}
