# GitHub plugin

Reads issues and releases from public GitHub repositories, and opens an issue
when a token is configured. Uses the GitHub REST API through the built-in
`fetch`; there are no dependencies.

## Tools

| Tool | Writes? | What it does |
| --- | --- | --- |
| `list_issues` | no | Lists issues (pull requests are filtered out) for `owner/name`, with state, author, comments and URL. |
| `list_releases` | no | Lists recent releases for `owner/name`, with tag, date and URL. |
| `create_issue` | yes | Opens an issue with a title and optional body. Requires `GITHUB_TOKEN`; asks for approval each call. |

## Environment

- `GITHUB_TOKEN` (optional) - a GitHub token. Without it, read tools still work
  at GitHub's anonymous rate limit, and `create_issue` reports that it cannot
  run. The token is only sent in the `Authorization` header and never appears in
  tool output.

## Example

```
plugin__github__list_issues   { "repo": "nodejs/node", "state": "open", "limit": 5 }
plugin__github__list_releases { "repo": "nodejs/node", "limit": 3 }
plugin__github__create_issue  { "repo": "your-name/your-repo", "title": "Bug: ...", "body": "Steps to reproduce ..." }
```
