export type CrawlItemInput = { pageUrl: string; name: string; value: string }

export type DedupeResult = {
  items: CrawlItemInput[]
  skipped: number
}

/** Mantém só itens cujo valor mudou em relação ao último salvo (mesmo target + página + campo). */
export function filterChangedItems(
  items: CrawlItemInput[],
  latestValues: Map<string, string>
): DedupeResult {
  const changed: CrawlItemInput[] = []
  let skipped = 0

  for (const item of items) {
    const key = `${item.pageUrl}\0${item.name}`
    const previous = latestValues.get(key)
    if (previous !== undefined && previous === item.value) {
      skipped++
      continue
    }
    changed.push(item)
  }

  return { items: changed, skipped }
}

export function itemKey(pageUrl: string, fieldName: string) {
  return `${pageUrl}\0${fieldName}`
}
