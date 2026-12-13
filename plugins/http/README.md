# HTTP plugin

Fetches a public HTTPS URL and returns its content as readable text or JSON.
GET only; no dependencies.

## Tools

| Tool | Writes? | What it does |
| --- | --- | --- |
| `fetch_url` | no | GETs a URL and returns the body: pretty JSON for JSON responses, readable text for HTML, raw text otherwise. |

## Limits

- HTTPS only; URLs with embedded credentials are rejected.
- Private, loopback and link-local hosts are rejected.
- Redirects are followed, up to 5 hops, and each hop is re-checked.
- Responses are capped at 2 MB; the returned text is capped by `maxChars`
  (default 8000, maximum 50000).
- Requests time out after 20 seconds.

## Example

```
plugin__http__fetch_url { "url": "https://example.com" }
plugin__http__fetch_url { "url": "https://api.github.com/repos/nodejs/node", "format": "json", "maxChars": 4000 }
```
