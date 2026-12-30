# GitHub Pages security-header limitation

GitHub Pages does not process the `_headers` convention. The `_headers` file included at the release root is retained from the static build but is inert on GitHub Pages.

The release `index.html` contains a CSP meta policy using the applicable directives from the production policy: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'`. `frame-ancestors` is intentionally omitted because browsers ignore that directive in a meta policy and may warn about it.

This is not equivalent to the production HTTP-header policy. A meta CSP cannot enforce `frame-ancestors`, cannot send response headers such as `X-Frame-Options: DENY` or `X-Content-Type-Options: nosniff`, and cannot guarantee that the separate Stockfish Worker response has its own CSP. Those protections require a host that can set HTTP response headers. The existing Cloudflare/static-host `_headers` policy and Vite preview response-header configuration are preserved unchanged in the source project.

No Cloudflare or GitHub publication, repository initialization, commit, remote operation, or paid service was performed while preparing this staging directory.
