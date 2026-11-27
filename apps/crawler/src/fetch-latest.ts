function headers(): HeadersInit {
  const h: HeadersInit = { 'Content-Type': 'application/json' }
  const key = process.env.ADMIN_KEY ?? process.env.API_KEY
  if (key) h['x-api-key'] = key
  return h
}

export async function fetchLatestItemValues(targetId: string): Promise<Map<string, string>> {
  const apiUrl = process.env.API_URL ?? 'http://localhost:4000'
  const res = await fetch(`${apiUrl}/api/worker/latest-items?targetId=${encodeURIComponent(targetId)}`, {
    headers: headers(),
  })
  if (!res.ok) throw new Error(`Falha ao buscar latest-items: ${res.status}`)
  const data = (await res.json()) as { values: Record<string, string> }
  return new Map(Object.entries(data.values ?? {}))
}
