# Cadastra targets dos portais imobiliários na API de produção.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$keyFile = Join-Path $root 'ADMIN_KEY.production.txt'
if (-not (Test-Path $keyFile)) { throw 'ADMIN_KEY.production.txt não encontrado na raiz do projeto.' }
$key = (Get-Content $keyFile -Raw).Trim()
$base = if ($env:API_URL) { $env:API_URL } else { 'https://api.coresystemstgr.com' }
$headers = @{
  'x-admin-key' = $key
  'Content-Type' = 'application/json'
}

function Save-Target($body, [string]$Method = 'POST', [string]$Id = '') {
  $uri = if ($Method -eq 'PUT' -and $Id) { "$base/api/admin/targets/$Id" } else { "$base/api/admin/targets" }
  $json = $body | ConvertTo-Json -Depth 10 -Compress
  if ($Method -eq 'PUT') {
    Invoke-RestMethod -Uri $uri -Method Put -Headers $headers -Body $json | Out-Null
  } else {
    Invoke-RestMethod -Uri $uri -Method Post -Headers $headers -Body $json | Out-Null
  }
  Write-Host "OK: $($body.name)"
}

$zapFields = @(
  @{ name = 'titulo'; selector = '[data-cy="rp-property-cd"] h2'; attribute = 'text'; fallbacks = @('[data-cy="rp-cardProperty-title-txt"]', 'h1') },
  @{ name = 'valor'; selector = '[data-cy="rp-cardProperty-price-txt"]'; attribute = 'text'; fallbacks = @('.value-item__value') }
)

$imovelWebFields = @(
  @{ name = 'titulo'; selector = '[data-qa="POSTING_CARD_DESCRIPTION"]'; attribute = 'text'; fallbacks = @('h1', '[data-qa="POSTING_CARD_LOCATION"]') },
  @{ name = 'valor'; selector = '[data-qa="POSTING_CARD_PRICE"]'; attribute = 'text'; fallbacks = @() }
)

$olxFields = @(
  @{ name = 'titulo'; selector = '[data-testid="adcard-link"]'; attribute = 'text'; fallbacks = @('h1') },
  @{ name = 'valor'; selector = 'h3.olx-adcard__price'; attribute = 'text'; fallbacks = @('p.text-primary.font-semibold') }
)

$kenloFields = @(
  @{ name = 'titulo'; selector = '.card-with-buttons__heading'; attribute = 'text'; fallbacks = @('.card-with-buttons__title', 'h1') },
  @{ name = 'valor'; selector = '.card-with-buttons__value'; attribute = 'text'; fallbacks = @('.price-value--full') }
)

$quintoAndarFields = @(
  @{ name = 'titulo'; selector = '[class*="FindHouseCard_descriptionText"]'; attribute = 'text'; fallbacks = @('h2', 'h1') },
  @{ name = 'valor'; selector = '[class*="FindHouseCard-Price"] [class*="CardTitle-Title"]'; attribute = 'text'; fallbacks = @('[class*="FindHouseCard-Price"]') }
)

Save-Target @{
  id = 'edad8a63-624a-451a-9b80-cc97db2dc7c6'
  name = 'ZAP Imóveis - Venda SP'
  url = 'https://www.zapimoveis.com.br/venda/imoveis/sp/'
  enabled = $true
  crawl_mode = 'follow_links'
  allowed_url_patterns = @('zapimoveis\.com\.br/imovel/')
  stop_url_patterns = @()
  max_pages = 10
  max_depth = 2
  fields = $zapFields
} 'PUT' 'edad8a63-624a-451a-9b80-cc97db2dc7c6'

$targets = @(
  @{
    name = 'ZAP Imóveis - Aluguel SP'
    url = 'https://www.zapimoveis.com.br/aluguel/imoveis/sp/'
    allowed_url_patterns = @('zapimoveis\.com\.br/imovel/')
    fields = $zapFields
  },
  @{
    name = 'VivaReal - Venda SP'
    url = 'https://www.vivareal.com.br/venda/sp/'
    allowed_url_patterns = @('vivareal\.com\.br/imovel/')
    fields = $zapFields
  },
  @{
    name = 'VivaReal - Aluguel SP'
    url = 'https://www.vivareal.com.br/aluguel/sp/'
    allowed_url_patterns = @('vivareal\.com\.br/imovel/')
    fields = $zapFields
  },
  @{
    name = 'ImovelWeb - Venda SP'
    url = 'https://www.imovelweb.com.br/imoveis-venda-sao-paulo-sp.html'
    allowed_url_patterns = @('imovelweb\.com\.br/propriedades/')
    fields = $imovelWebFields
  },
  @{
    name = 'ImovelWeb - Aluguel SP'
    url = 'https://www.imovelweb.com.br/imoveis-aluguel-sao-paulo-sp.html'
    allowed_url_patterns = @('imovelweb\.com\.br/propriedades/')
    fields = $imovelWebFields
  },
  @{
    name = 'OLX Imóveis - SP'
    url = 'https://www.olx.com.br/imoveis/estado-sp/sao-paulo-e-regiao'
    allowed_url_patterns = @('olx\.com\.br/.*/imoveis/.*')
    fields = $olxFields
  },
  @{
    name = 'Kenlo - Venda SP'
    url = 'https://portal.kenlo.com.br/imoveis/a-venda/sao-paulo'
    allowed_url_patterns = @('portal\.kenlo\.com\.br/imovel/')
    fields = $kenloFields
  },
  @{
    name = 'QuintoAndar - Comprar SP'
    url = 'https://www.quintoandar.com.br/comprar/imovel/sao-paulo-sp-brasil/casa/apartamento/casacondominio/kitnet'
    allowed_url_patterns = @('quintoandar\.com\.br/imovel/')
    fields = $quintoAndarFields
  }
)

foreach ($t in $targets) {
  Save-Target @{
    name = $t.name
    url = $t.url
    enabled = $true
    crawl_mode = 'follow_links'
    allowed_url_patterns = $t.allowed_url_patterns
    stop_url_patterns = @()
    max_pages = 10
    max_depth = 2
    fields = $t.fields
  }
}

Write-Host ''
Write-Host 'Targets cadastrados:'
$list = Invoke-RestMethod -Uri "$base/api/admin/targets" -Headers @{ 'x-admin-key' = $key }
$list.targets | ForEach-Object {
  $status = if ($_.enabled) { 'ativo' } else { 'inativo' }
  Write-Host " - $($_.name) ($status)"
}
