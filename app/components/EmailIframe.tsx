// Copyright (c) 2026 Cloudflare, Inc.
// SPDX-License-Identifier: Apache-2.0
// Modified by Aaron Ruan.

import { m } from "shared/paraglide/messages.js";

import DOMPurify from "dompurify";
import { useCallback, useEffect, useRef, useState } from "react";

interface EmailIframeProps {
  body: string;
  /** When true, iframe auto-sizes to content height instead of filling parent */
  autoSize?: boolean;
}

/**
 * Renders email HTML inside a sandboxed iframe.
 *
 * Security model:
 * - DOMPurify sanitises the HTML before injection.
 * - The iframe sandbox does NOT include `allow-same-origin`, so even if
 *   DOMPurify has a bypass the attacker's code runs in an opaque origin
 *   with no access to the parent page's cookies, DOM, or API.
 * - Because the iframe is cross-origin we cannot read `contentDocument`
 *   for auto-sizing. Instead, the injected HTML includes a tiny inline
 *   script that posts its body height to the parent via `postMessage`.
 *   The `allow-scripts` flag is required for this, but scripts inside
 *   the opaque-origin sandbox cannot access anything useful.
 * - A strict CSP meta tag blocks external resource loads inside the
 *   iframe as a defense-in-depth layer.
 */
export default function EmailIframe({ body, autoSize }: EmailIframeProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(autoSize ? 100 : 0);

  // Listen for height reports from the sandboxed iframe
  const handleMessage = useCallback(
    (event: MessageEvent) => {
      if (!autoSize) return;
      // Only accept messages from our own iframe
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (
        event.data &&
        typeof event.data === "object" &&
        event.data.__emailIframeHeight &&
        typeof event.data.height === "number" &&
        event.data.height > 0
      ) {
        setHeight(event.data.height);
      }
    },
    [autoSize],
  );

  useEffect(() => {
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [handleMessage]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !body) return;

    const cleanBody = DOMPurify.sanitize(body, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ["style"],
      ADD_ATTR: ["target"],
      FORCE_BODY: true,
    });

    const padding = autoSize ? "0" : "24px";

    // Height-reporting script: sends body.scrollHeight to the parent.
    // Runs inside the opaque-origin sandbox so it has zero access to
    // the parent page — it can only postMessage.
    const heightScript = autoSize
      ? `<script>
				function reportHeight() {
					var h = document.body.scrollHeight;
					if (h > 0) parent.postMessage({ __emailIframeHeight: true, height: h }, "*");
				}
				reportHeight();
				setTimeout(reportHeight, 50);
				setTimeout(reportHeight, 150);
				setTimeout(reportHeight, 400);
			</script>`
      : "";

    // Use srcdoc so the iframe is truly sandboxed (no same-origin access).
    // We can't use doc.write() because that requires allow-same-origin.
    iframe.srcdoc = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: cid: https:; script-src 'unsafe-inline';">
<style>
* { box-sizing: border-box; }
:root {
	color-scheme: light dark;
	--email-text: #1a1a1a;
	--email-link: #2563eb;
	--email-quote-border: #d1d5db;
	--email-quote-text: #6b7280;
	--email-code-bg: #f3f4f6;
}
@media (prefers-color-scheme: dark) {
	:root {
		--email-text: #f5f5f5;
		--email-link: #60a5fa;
		--email-quote-border: #404040;
		--email-quote-text: #a3a3a3;
		--email-code-bg: #262626;
	}
}
@supports (color: light-dark(white, black)) {
	:root {
		--email-text: light-dark(#1a1a1a, #f5f5f5);
		--email-link: light-dark(#2563eb, #60a5fa);
		--email-quote-border: light-dark(#d1d5db, #404040);
		--email-quote-text: light-dark(#6b7280, #a3a3a3);
		--email-code-bg: light-dark(#f3f4f6, #262626);
	}
}
html {
	background: transparent;
}
body {
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
	font-size: 14px;
	line-height: 1.6;
	color: var(--email-text);
	background: transparent;
	padding: ${padding};
	margin: 0;
	word-wrap: break-word;
	overflow-wrap: break-word;
	${autoSize ? "overflow: hidden;" : ""}
}
[style*="position: fixed"], [style*="position:fixed"], [style*="position: absolute"], [style*="position:absolute"] {
	position: relative !important;
}
a { color: var(--email-link); }
img { max-width: 100%; height: auto; }
blockquote {
	border-left: 3px solid var(--email-quote-border);
	padding-left: 1em;
	margin-left: 0;
	color: var(--email-quote-text);
}
pre {
	background: var(--email-code-bg);
	padding: 12px;
	border-radius: 6px;
	overflow-x: auto;
	font-size: 13px;
}
table { border-collapse: collapse; max-width: 100%; }
td, th { padding: 4px 8px; }
p { margin: 4px 0; }
h1, h2, h3 { margin: 8px 0 4px; }
ul, ol { padding-left: 20px; margin: 4px 0; }
</style>
</head>
<body>${cleanBody}${heightScript}</body>
</html>`;
  }, [body, autoSize]);

  return (
    <iframe
      ref={iframeRef}
      className="block w-full border-0"
      style={autoSize ? { height: `${height}px` } : { height: "100%" }}
      sandbox="allow-scripts allow-popups allow-top-navigation-by-user-activation"
      title={m.email_content()}
    />
  );
}
