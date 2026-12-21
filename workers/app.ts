// Copyright (c) 2026 Cloudflare, Inc.
// SPDX-License-Identifier: Apache-2.0
// Modified by Aaron Ruan.

import { exports } from "cloudflare:workers";
import { setCookie } from "hono/cookie";
import { cookieName, cookieMaxAge } from "../shared/paraglide/runtime.js";
import { paraglideMiddleware } from "../shared/paraglide/server.js";
import { routeAgentRequest } from "agents";
import { Hono } from "hono";
import { jwtVerify, createRemoteJWKSet } from "jose";
import { createRequestHandler, RouterContextProvider } from "react-router";
import { app as apiApp, receiveEmail } from "./index";
import { EmailMCP } from "./mcp";
import type { Env } from "./types";
import { cleanupMailboxes } from "./lib/retention";
import { isMailboxAIFeatureEnabled } from "./lib/ai-settings";
import { consumeDeliveryEvents } from "./delivery-events";

export { MailboxDO } from "./durableObject";
export { EmailAgent } from "./agent";
export { EmailMCP } from "./mcp";

const requestHandler = createRequestHandler(() => import("virtual:react-router/server-build"), import.meta.env.MODE);

function getAccessUrls(teamDomain: string) {
  const certsPath = "/cdn-cgi/access/certs";
  const teamUrl = new URL(teamDomain);
  const issuer = teamUrl.origin;
  const certsUrl = teamUrl.pathname.endsWith(certsPath) ? teamUrl : new URL(certsPath, issuer);

  return { issuer, certsUrl };
}

// Main app that wraps the API and adds React Router fallback
const app = new Hono<{ Bindings: Env }>();

// Cloudflare Access JWT validation middleware (production only)
app.use("*", async (c, next) => {
  // Skip validation in development
  if (import.meta.env.DEV) {
    return next();
  }

  const { POLICY_AUD, TEAM_DOMAIN } = c.env;

  // Fail closed in production if Access is not configured.
  if (!POLICY_AUD || !TEAM_DOMAIN) {
    return c.text("Cloudflare Access must be configured in production. Set POLICY_AUD and TEAM_DOMAIN.", 500);
  }

  const token = c.req.header("cf-access-jwt-assertion");
  if (!token) {
    return c.text("Missing required CF Access JWT", 403);
  }

  try {
    const { issuer, certsUrl } = getAccessUrls(TEAM_DOMAIN);
    const JWKS = createRemoteJWKSet(certsUrl);
    await jwtVerify(token, JWKS, {
      issuer,
      audience: POLICY_AUD,
    });
  } catch {
    return c.text("Invalid or expired Access token", 403);
  }

  // Authorization model note: once a teammate passes the shared Cloudflare
  // Access policy, they can access all mailboxes in this app by design.
  return next();
});

// MCP server endpoint — used by AI coding tools (ProtoAgent, Claude Code, Cursor, etc.)
// Must be before API routes and React Router catch-all
const mcpHandler = EmailMCP.serve("/mcp", { binding: "EMAIL_MCP" });
app.all("/mcp", async (c) => {
  return mcpHandler.fetch(c.req.raw, { ...c.env, EMAIL_MCP: exports.EmailMCP }, c.executionCtx as ExecutionContext);
});
app.all("/mcp/*", async (c) => {
  return mcpHandler.fetch(c.req.raw, { ...c.env, EMAIL_MCP: exports.EmailMCP }, c.executionCtx as ExecutionContext);
});

// Mount the API routes
app.route("/", apiApp);

// Agent WebSocket routing - must be before React Router catch-all
app.all("/agents/*", async (c) => {
  const checkAIEnabled = async (_request: Request, { name }: { name: string }) => {
    if (!(await isMailboxAIFeatureEnabled(c.env, name, "assistant"))) {
      return c.json({ error: "AI assistant is disabled for this mailbox" }, 403);
    }
  };
  const response = await routeAgentRequest(
    c.req.raw,
    { ...c.env, EMAIL_AGENT: exports.EmailAgent },
    {
      onBeforeConnect: checkAIEnabled,
      onBeforeRequest: checkAIEnabled,
    },
  );
  if (response) return response;
  return c.text("Agent not found", 404);
});

// React Router catch-all: serves the SPA for all non-API routes
app.all("*", (c) => {
  return paraglideMiddleware(c.req.raw, ({ request, locale }) => {
    // Persist the server's resolved locale before hydration reads the cookie.
    setCookie(c, cookieName, locale, {
      path: "/",
      maxAge: cookieMaxAge,
      sameSite: "Lax",
      secure: new URL(request.url).protocol === "https:",
    });
    return requestHandler(request, new RouterContextProvider());
  });
});

// Export the Hono app as the default export with an email handler
export default {
  fetch: app.fetch,
  queue: consumeDeliveryEvents,
  async scheduled(controller: ScheduledController, env: Env) {
    await cleanupMailboxes(env, controller.scheduledTime);
  },
  async email(event: ForwardableEmailMessage, env: Env, ctx: ExecutionContext) {
    try {
      await receiveEmail(event, env, ctx);
    } catch (e) {
      console.error("Failed to process incoming email:", (e as Error).message, (e as Error).stack);
      // Re-throw so Cloudflare's email routing can retry delivery or bounce the message.
      // Swallowing the error would silently drop the email.
      throw e;
    }
  },
};
