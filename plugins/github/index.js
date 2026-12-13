/**
 * GitHub plugin.
 *
 * Reads issues and releases from a public repository, and opens an issue when
 * GITHUB_TOKEN is set in the server environment. Talks to the GitHub REST API
 * with the built-in fetch: no dependencies, no SDK.
 *
 * The token, when present, is only ever sent in the Authorization header. It is
 * never returned, logged, or included in an error message.
 */
const API = 'https://api.github.com';
const USER_AGENT = 'grokbot-github-plugin';
const TIMEOUT_MS = 20000;

function token() {
  const value = process.env.GITHUB_TOKEN;
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

/** Validate "owner/name" and return it trimmed. */
function repoPath(repo) {
  const value = String(repo ?? '').trim();
  const match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(value);
  if (!match) throw new Error('repo must look like "owner/name", for example "nodejs/node".');
  return `${match[1]}/${match[2]}`;
}

function headers(withAuth, hasBody) {
  const h = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': USER_AGENT,
  };
  if (hasBody) h['Content-Type'] = 'application/json';
  if (withAuth) {
    const t = token();
    if (t) h.Authorization = `Bearer ${t}`;
  }
  return h;
}

async function request(path, { method = 'GET', body, auth = false } = {}) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: headers(auth, body !== undefined),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(`could not reach api.github.com (${e?.message ?? e}).`);
  }
  if (!res.ok) {
    let detail = '';
    try {
      const data = await res.json();
      if (data?.message) detail = ` ${data.message}`;
    } catch {
      // The error body was not JSON; the status code is enough.
    }
    if (res.status === 401) throw new Error('GitHub rejected the token (401). Check GITHUB_TOKEN.');
    if (res.status === 404) throw new Error(`not found (404).${detail} Check that the repository exists and is public.`);
    if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
      throw new Error('GitHub API rate limit reached. Set GITHUB_TOKEN on the server to raise the limit.');
    }
    throw new Error(`GitHub API returned ${res.status}.${detail}`);
  }
  return res;
}

function formError(e) {
  return { output: `GitHub: ${e?.message ?? e}` };
}

function short(text, max) {
  const one = String(text ?? '').replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

export const tools = [
  {
    name: 'list_issues',
    description:
      'List issues (not pull requests) from a public GitHub repository. Returns number, state, title, author, comment count and URL for each issue.',
    label: 'Listing GitHub issues',
    parameters: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Repository as "owner/name", e.g. "nodejs/node".' },
        state: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Which issues to include. Default "open".' },
        limit: { type: 'integer', description: 'Maximum issues to return, 1-30. Default 10.' },
      },
      required: ['repo'],
      additionalProperties: false,
    },
    run: async (args) => {
      try {
        const repo = repoPath(args.repo);
        const state = ['open', 'closed', 'all'].includes(args.state) ? args.state : 'open';
        const limit = Math.min(30, Math.max(1, Number.isInteger(args.limit) ? args.limit : 10));
        // Pull one large page: this endpoint mixes pull requests in with issues,
        // so filtering after a small page could wrongly return nothing.
        const res = await request(`/repos/${repo}/issues?state=${state}&per_page=100&sort=updated`);
        const items = (await res.json()).filter((i) => !i.pull_request).slice(0, limit);
        if (!items.length) return { output: `No ${state === 'all' ? '' : `${state} `}issues in ${repo}.`, summary: repo };
        const lines = items.map(
          (i) => `#${i.number} [${i.state}] ${short(i.title, 120)} — by ${i.user?.login ?? 'unknown'}, ${i.comments} comment(s)\n  ${i.html_url}`,
        );
        return { output: `${items.length} issue(s) from ${repo} (${state}):\n\n${lines.join('\n')}`, summary: repo };
      } catch (e) {
        return formError(e);
      }
    },
  },
  {
    name: 'list_releases',
    description:
      'List recent releases from a public GitHub repository. Returns tag, name, publish date, author and URL for each release.',
    label: 'Listing GitHub releases',
    parameters: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Repository as "owner/name", e.g. "nodejs/node".' },
        limit: { type: 'integer', description: 'Maximum releases to return, 1-10. Default 5.' },
      },
      required: ['repo'],
      additionalProperties: false,
    },
    run: async (args) => {
      try {
        const repo = repoPath(args.repo);
        const limit = Math.min(10, Math.max(1, Number.isInteger(args.limit) ? args.limit : 5));
        const res = await request(`/repos/${repo}/releases?per_page=${limit}`);
        const releases = (await res.json()).slice(0, limit);
        if (!releases.length) return { output: `No releases published in ${repo}.`, summary: repo };
        const lines = releases.map(
          (r) =>
            `${r.tag_name}${r.name && r.name !== r.tag_name ? ` (${short(r.name, 100)})` : ''}${r.prerelease ? ' [pre-release]' : ''}\n` +
            `  published ${r.published_at ?? 'unknown'} by ${r.author?.login ?? 'unknown'}\n  ${r.html_url}`,
        );
        return { output: `${releases.length} release(s) from ${repo}:\n\n${lines.join('\n')}`, summary: repo };
      } catch (e) {
        return formError(e);
      }
    },
  },
  {
    name: 'create_issue',
    description:
      'Open a new issue in a GitHub repository. Requires GITHUB_TOKEN in the server environment. The user approves each call.',
    label: 'Opening a GitHub issue',
    needsApproval: true,
    parameters: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Repository as "owner/name", e.g. "nodejs/node".' },
        title: { type: 'string', description: 'Issue title, 1-256 characters.' },
        body: { type: 'string', description: 'Optional issue body (Markdown).' },
      },
      required: ['repo', 'title'],
      additionalProperties: false,
    },
    run: async (args) => {
      try {
        if (!token()) return { output: 'GitHub: cannot open an issue because GITHUB_TOKEN is not set on the server.' };
        const repo = repoPath(args.repo);
        const title = String(args.title ?? '').trim();
        if (!title) return { output: 'GitHub: title is required.' };
        if (title.length > 256) return { output: 'GitHub: title must be 256 characters or fewer.' };
        const body = args.body === undefined ? undefined : String(args.body);
        if (body !== undefined && body.length > 65536) return { output: 'GitHub: body must be 65536 characters or fewer.' };
        const payload = body ? { title, body } : { title };
        const res = await request(`/repos/${repo}/issues`, { method: 'POST', body: payload, auth: true });
        const issue = await res.json();
        return { output: `Opened issue #${issue.number}: ${issue.title}\n${issue.html_url}`, summary: `#${issue.number}` };
      } catch (e) {
        return formError(e);
      }
    },
  },
];
