const OWNER = "SumitKumar-17";
const CACHE_KEY = "gh-repo-info-v1";
const CACHE_TTL_MS = 15 * 60 * 1000;

// Star count when the repo is public, null when it is not publicly reachable
// (private or deleted), undefined when it could not be determined.
export type RepoInfo = Record<string, number | null | undefined>;

function readCache(): RepoInfo | null {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    if (raw && Date.now() - raw.at < CACHE_TTL_MS) return raw.info;
  } catch {
    // Storage unavailable: just fetch.
  }
  return null;
}

function writeCache(info: RepoInfo) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), info }));
  } catch {
    // Storage unavailable: skip caching.
  }
}

// Looks up whether each "owner/name" repo is public right now. The owner's
// public repo list answers for their own repos in one request; repos under
// other accounts are checked individually. Network or rate-limit failures
// leave a repo as `undefined`, so callers can keep showing its links.
export async function loadRepoInfo(repos: string[]): Promise<RepoInfo> {
  const wanted = [...new Set(repos.filter(Boolean))];
  const cached = readCache();
  if (cached && wanted.every((repo) => repo in cached)) return cached;

  const info: RepoInfo = {};
  const isOwn = (repo: string) =>
    repo.toLowerCase().startsWith(`${OWNER.toLowerCase()}/`);

  try {
    const resp = await fetch(
      `https://api.github.com/users/${OWNER}/repos?per_page=100`,
    );
    if (resp.ok) {
      const list: { full_name: string; stargazers_count: number }[] =
        await resp.json();
      const stars = new Map(
        list.map((r) => [r.full_name.toLowerCase(), r.stargazers_count]),
      );
      // A full page means the list may be truncated, so absence proves nothing.
      const complete = list.length < 100;
      for (const repo of wanted.filter(isOwn)) {
        const count = stars.get(repo.toLowerCase());
        info[repo] = count ?? (complete ? null : undefined);
      }
    }
  } catch {
    // Leave own repos undetermined.
  }

  await Promise.all(
    wanted
      .filter((repo) => !isOwn(repo))
      .map(async (repo) => {
        try {
          const resp = await fetch(`https://api.github.com/repos/${repo}`);
          if (resp.ok) info[repo] = (await resp.json()).stargazers_count;
          else if (resp.status === 404) info[repo] = null;
        } catch {
          // Leave undetermined.
        }
      }),
  );

  if (Object.values(info).some((value) => value !== undefined)) {
    writeCache(info);
  }
  return info;
}
