# N8N — Crawler Hub

## Qual workflow usar?

| Arquivo | Quando usar |
|---------|-------------|
| **`crawler-schedule-10min-workflow.json`** | **Agendamento** — roda `pnpm crawl` a cada 10 min (N8N self-hosted) |
| **`crawler-telegram-n8n-workflow.json`** | **Recomendado** — Telegram, aprovação do usuário, autocorreção + rate limit |
| `crawler-autocorrect-workflow.json` | Corrige na hora (sem Telegram / sem aprovação) |
| `crawler-failure-workflow.json` | Esqueleto mínimo |

### Windows (sem N8N)

```powershell
powershell -ExecutionPolicy Bypass -File scripts/register-schedule-10min.ps1
```

Cria a tarefa **CoreSystemsTGR-Crawler-10min** no Agendador de Tarefas.

## Guia Telegram (N8N)

👉 **[TELEGRAM.md](./TELEGRAM.md)** — passo a passo com credenciais no N8N

## Resumo rápido

1. Importe `crawler-telegram-n8n-workflow.json`
2. Credencial **Telegram API** (@BotFather)
3. Nodes **Config** + **Config Telegram**: `agentToken` (cst_...), `telegramChatId`
4. Ative → copie URL do **Webhook Falha** → dashboard **Settings → Integração N8N**

## API usada pelo N8N

```http
GET  /api/agent/autocorrect/:targetId/status   # rate limit
POST /api/agent/autocorrect/:targetId          # IA corrige seletores
Authorization: Bearer cst_...
```

Limites configuráveis no dashboard (**Settings → Limites de autocorreção**).

## Payload do webhook (falha)

```json
{
  "event": "crawler.failure",
  "failureId": "...",
  "targetId": "example-httpbin",
  "targetName": "HTTPBin",
  "errorMessage": "...",
  "url": "https://...",
  "conversationContactId": "123456789",
  "htmlPreview": "<html>..."
}
```
