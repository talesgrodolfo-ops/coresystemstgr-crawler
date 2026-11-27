import { createApp, type WorkerBindings } from './app.js'
import { runScheduledCrawls } from './crawler-run.js'
import { createD1Store } from './store-d1.js'

const app = createApp((c) => createD1Store(c!.env!.DB))

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: WorkerBindings, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduledCrawls(env))
  },
}
