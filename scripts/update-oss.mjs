// Regenerates src/lib/oss.json from GitHub: `npm run oss:update`.
// Set GITHUB_TOKEN to avoid the low anonymous rate limit.
import { writeFileSync } from "node:fs";

const AUTHOR = "SumitKumar-17";

// Only these owners are listed, so course, team and friends' repos stay out.
const ORGS = {
  apache: "Apache",
  ClickHouse: "ClickHouse",
  gitgitgadget: "Git",
  "json-schema-org": "JSON Schema",
  livekit: "LiveKit",
  NixOS: "NixOS",
  "PeerDB-io": "PeerDB",
  "pipecat-ai": "Pipecat",
  stripe: "Stripe",
  supabase: "Supabase",
  tailcallhq: "Forge",
  ubicloud: "Ubicloud",
};

// Merged PRs opened by someone else that carry my work and credit me.
const CO_AUTHORED = [
  {
    repo: "supabase/supabase-js",
    number: 1838,
    note: "co-author, carries over storage-js#256",
  },
];

// Why a PR was closed, taken from its discussion. New closed PRs show no
// reason until one is added here.
const CLOSED_REASONS = {
  "FFmpeg/FFmpeg#27317":
    "A maintainer raised a pull request for this, so I closed mine.",
  "FFmpeg/FFmpeg#27316":
    "Duplicate of #27301 for the same overflow, so I closed mine.",
  "FFmpeg/FFmpeg#27338":
    "A maintainer already had a pull request for this, so I closed mine to avoid a duplicate.",
  "livekit/livekit#5153": "Already fixed on master by #5335, so I withdrew it.",
  "NixOS/nixpkgs#405516": "Addressed by #414030.",
  "NixOS/nixpkgs#405546": "Duplicate of #405549, so I closed it.",
  "NixOS/nixpkgs#405549":
    "The new version needed Rust and did not build yet; updated in #408534.",
  "NixOS/nixpkgs#405608":
    "Patches stopped applying; the update landed in #452792.",
  "NixOS/nixpkgs#405773": "Superseded by #474063.",
  "NixOS/nixpkgs#405782": "Superseded by #516705, a newer version update.",
  "NixOS/nixpkgs#446660": "Duplicate of #446441, which merged.",
  "NixOS/nixpkgs#446670":
    "A reviewer could not download the new source archive.",
  "NixOS/nixpkgs#446682": "Obsolete: the update landed in #444934.",
  "stripe/stripe-cli#1582": "I closed it after it went unreviewed.",
  "stripe/stripe-cli#1583":
    "The maintainer held back: it could be a breaking change for users.",
  "supabase/storage-js#256":
    "Moved to supabase-js and merged in #1838, with co-author credit.",
  "tailcallhq/forgecode#716": "Closed by a maintainer without comment.",
  "ubicloud/ubicloud#6189": "Maintainers solved it differently in #6866.",
  "ubicloud/ubicloud#6476":
    "The maintainer judged an ID cursor not worth it over timestamps.",
};

async function api(path) {
  const token = process.env.GITHUB_TOKEN;
  const resp = await fetch(`https://api.github.com/${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}: ${path}`);
  return resp.json();
}

// `is:public` keeps private repositories out even with an authenticated token.
async function search(qualifiers) {
  const q = encodeURIComponent(
    `author:${AUTHOR} type:pr is:public ${qualifiers}`,
  );
  const items = [];
  for (let page = 1; ; page++) {
    const data = await api(`search/issues?q=${q}&per_page=100&page=${page}`);
    items.push(...data.items);
    if (data.items.length < 100) return items;
  }
}

const toEntry = (repo, pr, date, note) => ({
  org: ORGS[repo.split("/")[0]],
  repo,
  number: pr.number,
  title: pr.title,
  url: pr.html_url,
  date: date.slice(0, 10),
  ...(note ? { note } : {}),
});

const listed = (items, dateOf, noteOf = () => undefined) =>
  items
    .map((pr) => ({ pr, repo: pr.repository_url.split("/repos/")[1] }))
    .filter(({ repo }) => ORGS[repo.split("/")[0]])
    .map(({ pr, repo }) =>
      toEntry(repo, pr, dateOf(pr), noteOf(`${repo}#${pr.number}`)),
    );

const merged = listed(
  await search("is:merged"),
  (pr) => pr.pull_request.merged_at,
);
for (const { repo, number, note } of CO_AUTHORED) {
  const pr = await api(`repos/${repo}/pulls/${number}`);
  merged.push(toEntry(repo, pr, pr.merged_at, note));
}
// Drafts and "WIP" titles are work in progress; the rest are awaiting review.
const unfinished = (pr) => pr.draft || /^\[?wip\b/i.test(pr.title);
const stillOpen = await search("is:open");
const open = listed(
  stillOpen.filter((pr) => !unfinished(pr)),
  (pr) => pr.created_at,
);
const progress = listed(stillOpen.filter(unfinished), (pr) => pr.created_at);
const closed = listed(
  await search("is:closed is:unmerged"),
  (pr) => pr.closed_at,
  (id) => CLOSED_REASONS[id],
);

// FFmpeg takes pull requests on its own Forgejo server, not on GitHub.
async function addFFmpeg() {
  const resp = await fetch(
    `https://code.ffmpeg.org/api/v1/repos/FFmpeg/FFmpeg/issues?type=pulls&state=all&created_by=${AUTHOR}&limit=50`,
  );
  if (!resp.ok) throw new Error(`code.ffmpeg.org: ${resp.status}`);

  for (const pr of await resp.json()) {
    const [list, date] = pr.pull_request.merged
      ? [merged, pr.pull_request.merged_at]
      : pr.state === "closed"
        ? [closed, pr.closed_at]
        : [unfinished(pr) ? progress : open, pr.created_at];
    const note =
      list === closed
        ? CLOSED_REASONS[`FFmpeg/FFmpeg#${pr.number}`]
        : undefined;
    list.push({
      org: "FFmpeg",
      repo: "FFmpeg/FFmpeg",
      number: pr.number,
      title: pr.title,
      url: pr.html_url,
      date: date.slice(0, 10),
      ...(note ? { note } : {}),
    });
  }
}
await addFFmpeg();

const newestFirst = (a, b) =>
  b.date.localeCompare(a.date) || b.number - a.number;

writeFileSync(
  new URL("../src/lib/oss.json", import.meta.url),
  JSON.stringify(
    {
      updated: new Date().toISOString().slice(0, 10),
      merged: merged.sort(newestFirst),
      open: open.sort(newestFirst),
      progress: progress.sort(newestFirst),
      closed: closed.sort(newestFirst),
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `${merged.length} merged, ${open.length} open, ${progress.length} in progress, ${closed.length} closed`,
);
