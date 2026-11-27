# Telegram + Autocorreção via N8N

Tudo roda no **N8N**: credenciais do Telegram, OpenAI (opcional) e token da API ficam nos nodes.

A API só expõe `POST /api/agent/autocorrect/:id` com **rate limit** — o N8N orquestra o resto.

## Arquivo

Importe: **`crawler-telegram-n8n-workflow.json`**

## Setup (5 passos)

### 1. Bot Telegram
- [@BotFather](https://t.me/BotFather) → `/newbot` → copie o token
- N8N → **Credentials** → **Telegram API** → cole o token

### 2. Chat ID
- [@userinfobot](https://t.me/userinfobot) → copie seu `Id`
- Cole nos nodes **Config** e **Config Telegram** → `telegramChatId`
- (Opcional) mesmo valor no dashboard → Settings → Telegram Chat ID

### 3. Token API
- Dashboard → **Settings → SDK / Tokens** → gerar `cst_...` com scopes **read** + **write**
- Cole em **Config** e **Config Telegram** → `agentToken`

### 4. Webhook do crawler
- Ative o workflow
- Copie **Production URL** do node **Webhook Falha**
- Dashboard → **Settings → Integração N8N** → cole a URL

### 5. Limites
- Dashboard → **Settings → Limites de autocorreção** (padrão: 3/target/h, 10 global/h)

## Fluxo no N8N

```
Webhook Falha
  → Extrair Falha
  → Telegram Enviar Falha (botões ✅ / ❌)

Telegram Trigger (usuário responde)
  → Interpretar Resposta
  → Rate Limit Status (API)
  → POST Autocorrect (API + IA)
  → Telegram Responder
```

**Aprovação:** botão **✅ Pode corrigir** ou mensagem `SIM` / `pode corrigir` / `corrige`.

## Credenciais no N8N (resumo)

| Credencial | Onde |
|------------|------|
| Telegram API | Nodes **Telegram Enviar Falha**, **Telegram Trigger**, **Telegram Responder** |
| `agentToken` (cst_) | Nodes **Config** e **Config Telegram** |
| `apiUrl` | Idem (já preenchido com produção) |
| `telegramChatId` | Idem |

**Não precisa** `TELEGRAM_BOT_TOKEN` no Cloudflare Worker se usar só N8N.

## Testar

1. Force um erro no crawler (ou peça no chat)
2. N8N → **Executions** → ramo **Webhook Falha** deve enviar Telegram
3. Clique **✅ Pode corrigir**
4. N8N → execução do **Telegram Trigger** → **POST Autocorrect** → resposta no Telegram
5. Dashboard → **Targets** → seletores atualizados

## Troubleshooting

| Problema | Solução |
|----------|---------|
| Telegram não envia | Credencial Telegram nos 3 nodes; `telegramChatId` preenchido |
| 401 na API | `agentToken` com scope `write` |
| ⏳ Limite atingido | Ajuste limites no dashboard ou aguarde 1h |
| Trigger não dispara | Workflow ativo; só um workflow pode usar o mesmo bot (desative outros) |

## Workflow antigo

`crawler-autocorrect-workflow.json` — autocorreção imediata sem Telegram (sem aprovação).
