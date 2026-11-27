import * as cheerio from 'cheerio'
import { writeFileSync } from 'fs'

const urls = {
  kenlo: 'https://portal.kenlo.com.br/imoveis/a-venda/sao-paulo',
  quintoandar:
    'https://www.quintoandar.com.br/comprar/imovel/sao-paulo-sp-brasil/casa/apartamento/casacondominio/kitnet',
}

for (const [name, url] of Object.entries(urls)) {
  const html = await (await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })).text()
  writeFileSync(`../../data/tmp-${name}.html`, html.slice(0, 500000))
  const $ = cheerio.load(html)
  console.log('\n#', name)
  if (name === 'kenlo') {
    const card = $('.card-with-buttons').first()
    console.log('title .card-with-buttons__title =>', card.find('.card-with-buttons__title').text().trim())
    console.log('price .card-with-buttons__value =>', card.find('.card-with-buttons__value').text().trim())
    console.log(
      'price alt .card-with-buttons__baseboard =>',
      card.find('.card-with-buttons__baseboard').text().trim()
    )
  }
  if (name === 'quintoandar') {
    const title = $('[class*="FindHouseCard_descriptionText"]').first()
    const price = $('[class*="FindHouseCard-Price"]').first()
    console.log('title class =>', title.attr('class'))
    console.log('title text =>', title.text().trim().slice(0, 120))
    console.log('price class =>', price.attr('class'))
    console.log('price text =>', price.text().trim().slice(0, 80))
    const next = JSON.parse($('#__NEXT_DATA__').html() || '{}')
    const houses = next?.props?.pageProps?.searchResults?.houses?.slice?.(0, 2)
    if (houses) console.log('next house sample =>', JSON.stringify(houses, null, 2).slice(0, 800))
  }
}
