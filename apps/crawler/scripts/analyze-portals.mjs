import * as cheerio from 'cheerio'

const PORTALS = [
  ['zap-venda', 'https://www.zapimoveis.com.br/venda/imoveis/sp/'],
  ['viva-venda', 'https://www.vivareal.com.br/venda/sp/'],
  ['imovelweb-venda', 'https://www.imovelweb.com.br/venda/sp/'],
  ['olx', 'https://www.olx.com.br/imoveis/estado-sp/sao-paulo-e-regiao'],
  ['kenlo', 'https://portal.kenlo.com.br/imoveis/a-venda/sao-paulo'],
  ['quintoandar', 'https://www.quintoandar.com.br/comprar/imovel/sao-paulo-sp-brasil/casa/apartamento/casacondominio/kitnet'],
]

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

function analyzeCard($, el) {
  const card$ = cheerio.load($.html(el))
  const titleCand = []
  const priceCand = []
  card$('h1,h2,h3,h4,p,span,div').each((_, node) => {
    const t = card$(node).text().replace(/\s+/g, ' ').trim()
    const cls = card$(node).attr('class') || ''
    const dt = card$(node).attr('data-testid') || ''
    if (!t || t.length < 8 || t.length > 150) return
    if (/R\$\s*[\d.]/.test(t) || /\/mês|\/mes/i.test(t)) priceCand.push({ cls: cls.slice(0, 80), dt, t })
    else if (/apart|casa|sobr|kitnet|venda|alug|quarto|m²|m2|imóvel/i.test(t)) titleCand.push({ cls: cls.slice(0, 80), dt, t })
  })
  return { titleCand: titleCand.slice(0, 4), priceCand: priceCand.slice(0, 4) }
}

async function analyze(name, url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' },
  })
  const html = await res.text()
  const $ = cheerio.load(html)
  console.log(`\n=== ${name} | HTTP ${res.status} | ${html.length} bytes ===`)

  if (res.status !== 200 || /Cloudflare|Just a moment/i.test(html)) {
    console.log('BLOCKED')
    return
  }

  for (const sel of [
    '[data-testid*="card"]',
    '.simple-card',
    '.card-listing',
    'article',
    '[class*="Card"]',
    '[class*="card"]',
    '[class*="listing"]',
    '[class*="property"]',
  ]) {
    const els = $(sel)
    if (els.length >= 3) {
      console.log('cards:', sel, els.length)
      els.slice(0, 2).each((i, el) => {
        const r = analyzeCard($, el)
        console.log(' sample', i + 1, JSON.stringify(r, null, 0))
      })
      break
    }
  }

  const next = $('#__NEXT_DATA__').html()
  if (next) {
    const data = JSON.parse(next)
    const flat = JSON.stringify(data)
    const prices = [...flat.matchAll(/"(?:price|rent|salePrice|totalPrice)"\s*:\s*("[^"]+"|\d+)/g)].slice(0, 5)
    const titles = [...flat.matchAll(/"(?:title|headline|name)"\s*:\s*"([^"]{10,100})"/g)].slice(0, 5)
    console.log('next prices:', prices.map((m) => m[0]))
    console.log('next titles:', titles.map((m) => m[1]))
  }
}

for (const [name, url] of PORTALS) {
  try {
    await analyze(name, url)
  } catch (e) {
    console.log(name, 'ERR', e.message)
  }
}
