import { bindings, defineConfig, exports, triggers } from "cf/config";

import * as entrypoint from "./workers/app.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "agentic-inbox",
    compatibilityDate: "2025-11-28",
    compatibilityFlags: ["nodejs_compat", "enable_ctx_exports"],
    entrypoint,
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
      logs: {
        invocationLogs: false,
      },
    },
    triggers: [
      // Daily at 03:00 China time (UTC+8).
      triggers.scheduled({
        schedule: "0 19 * * *",
      }),
      triggers.queue({
        deadLetterQueue: "agentic-inbox-delivery-dlq",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 10,
        name: "agentic-inbox-delivery",
      }),
    ],
    env: {
      DOMAINS: bindings.text("aaron212.com"),
      EMAIL_ADDRESSES: bindings.json([]),
      BUCKET: bindings.r2({
        name: "agentic-inbox",
      }),
      EMAIL: bindings.sendEmail({
        dev: {
          remote: true,
        },
      }),
      AI: bindings.ai({}),
    },
    exports: {
      MailboxDO: exports.durableObject({
        storage: "sqlite",
      }),
      EmailAgent: exports.durableObject({
        storage: "sqlite",
      }),
      EmailMCP: exports.durableObject({
        storage: "sqlite",
      }),
    },
  },
});
