import * as cheerio from 'cheerio'

const PORTALS = [
  ['zap-venda', 'https://www.zapimoveis.com.br/venda/imoveis/sp/'],
  ['zap-aluguel', 'https://www.zapimoveis.com.br/aluguel/imoveis/sp/'],
  ['viva-venda', 'https://www.vivareal.com.br/venda/sp/'],
  ['viva-aluguel', 'https://www.vivareal.com.br/aluguel/sp/'],
  ['imovelweb-venda', 'https://www.imovelweb.com.br/venda/sp/'],
  ['imovelweb-aluguel', 'https://www.imovelweb.com.br/aluguel/sp/'],
  ['olx', 'https://www.olx.com.br/imoveis/estado-sp/sao-paulo-e-regiao'],
  ['kenlo', 'https://portal.kenlo.com.br/imoveis/a-venda/sao-paulo'],
  ['quintoandar', 'https://www.quintoandar.com.br/comprar/imovel/sao-paulo-sp-brasil/casa/apartamento/casacondominio/kitnet'],
]

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

function pickCards($, selectors) {
  for (const sel of selectors) {
    const els = $(sel)
    if (els.length) return { sel, els: els.slice(0, 3) }
  }
  return null
}

async function analyze(name, url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9', Accept: 'text/html' },
    redirect: 'follow',
  })
  const html = await res.text()
  const $ = cheerio.load(html)
  console.log(`\n=== ${name} | HTTP ${res.status} | ${html.length} bytes ===`)

  if (res.status !== 200 || html.includes('Cloudflare') || html.includes('Just a moment')) {
    console.log('BLOCKED or challenge page')
    return { name, blocked: true }
  }

  const card = pickCards($, [
    '[data-testid*="card"]',
    '.simple-card',
    '.card-listing',
    'article',
    '[class*="ListingCard"]',
    '[class*="property-card"]',
    '[class*="imovel"]',
    'li[class*="card"]',
  ])

  if (card) {
    console.log('card selector:', card.sel, 'count:', $(card.sel).length)
    card.els.each((i, el) => {
      const card$ = cheerio.load($.html(el))
      const titleCand = []
      const priceCand = []
      card$('h1,h2,h3,h4,p,span,div').each((_, node) => {
        const t = card$(node).text().replace(/\s+/g, ' ').trim()
        const cls = card$(node).attr('class') || ''
        const dt = card$(node).attr('data-testid') || ''
        if (!t || t.length < 8 || t.length > 150) return
        if (/R\$\s*[\d.]/.test(t) || /\/mês|\/mes/i.test(t)) priceCand.push({ cls: cls.slice(0, 60), dt, t })
        else if (/apart|casa|sobr|kitnet|venda|alug|quarto|m²|m2/i.test(t)) titleCand.push({ cls: cls.slice(0, 60), dt, t })
      })
      console.log(` card#${i + 1} titles:`, titleCand.slice(0, 3))
      console.log(` card#${i + 1} prices:`, priceCand.slice(0, 3))
    })
  }

  // detail page patterns in links
  const detail = []
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || ''
    if (detail.length < 3 && /imovel|property|listing|\/i\//i.test(href)) detail.push(href)
  })
  if (detail.length) console.log('sample detail links:', detail)

  // __NEXT_DATA__ keys
  const next = $('#__NEXT_DATA__').html()
  if (next) {
    try {
      const data = JSON.parse(next)
      const str = JSON.stringify(data).slice(0, 3000)
      const priceMatch = str.match(/"price[^"]*":"?[^,",}]{1,40}/gi)
      const titleMatch = str.match(/"title[^"]*":"[^"]{10,80}/gi)
      console.log('__NEXT_DATA__ price keys:', priceMatch?.slice(0, 5))
      console.log('__NEXT_DATA__ title keys:', titleMatch?.slice(0, 5))
    } catch {
      console.log('__NEXT_DATA__ present, parse failed')
    }
  }

  return { name, blocked: false }
}

for (const [name, url] of PORTALS) {
  try {
    await analyze(name, url)
  } catch (e) {
    console.log(`\n=== ${name} ERROR ===`, e.message)
  }
}
