# Self-hosted SearXNG

In Settings → Internet Search, grant network consent and select SearXNG.
Enter your instance root, including scheme, port and optional proxy prefix
(e.g. http://voyager.local:8080 or https://search.example.org/meta).
Do not append /search. Save settings and use Test connection.
The instance's settings.yml must include json under search.formats:

    search:
      formats:
        - html
        - json

Restart SearXNG after changing its configuration. A 403 can indicate disabled
JSON output or a reverse-proxy authentication/limiter rule. Test uses the draft
server and credentials, and an empty results array counts as success.

No API key is required. For a reverse proxy, optionally enter a complete
Authorization header value (Bearer TOKEN or Basic BASE64_USERNAME_COLON_PASSWORD).
The header is stored in Keychain, bound to the configured server root, and is
never sent with page-reading requests. Use a trusted HTTPS certificate for
authenticated connections. HTTP is plaintext. Do not use an untrusted proxy.
React Native's native networking may follow redirects despite the JS redirect
option; configure search and reader endpoints to respond without redirects.

By default read_url fetches the original page directly from your phone, without
executing scripts or loading embedded resources. Extraction is basic, so
JavaScript-only sites and some documents will not work. For richer extraction,
set a self-hosted reader endpoint that accepts GET /read?url=<encoded URL> and
returns plain text or HTML. Reader errors are surfaced; no Jina or other fallback.
The reader must implement its own outbound URL/SSRF controls. No credentials
are sent to the reader. Search traffic reaches the selected SearXNG instance;
its configured upstream engines may receive queries. Direct reading exposes
the phone's IP to destination websites.

iOS: allow Local Network permission. The fork enables arbitrary HTTP loads to
support runtime-configurable hostnames that cannot be statically listed in ATS.
This is an app-wide transport policy relaxation, not a TLS certificate bypass.

Tests: yarn test --runInBand --coverage=false src/services/search src/store/__tests__/SearchProviderStore.test.ts src/store/__tests__/SearxngConfiguration.test.ts
