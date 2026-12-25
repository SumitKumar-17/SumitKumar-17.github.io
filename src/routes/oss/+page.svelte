<script lang="ts">
  import {
    ChevronDown,
    GitMerge,
    GitPullRequest,
    GitPullRequestClosed,
    GitPullRequestDraft,
  } from "lucide-svelte";

  import Seo from "$lib/components/Seo.svelte";
  import oss from "$lib/oss.json";
  import { formatTime } from "$lib/utils";

  type PullRequest = {
    org: string;
    repo: string;
    number: number;
    title: string;
    url: string;
    date: string;
    note?: string;
  };

  // GitHub's own state colours and icons, with yellow for work in progress.
  const statuses = [
    {
      key: "merged",
      label: "Merged",
      pulls: oss.merged,
      icon: GitMerge,
      solid: "bg-[#8250df]",
      text: "text-[#8250df]",
    },
    {
      key: "open",
      label: "In review",
      pulls: oss.open,
      icon: GitPullRequest,
      solid: "bg-[#1f883d]",
      text: "text-[#1f883d]",
    },
    {
      key: "progress",
      label: "In progress",
      pulls: oss.progress,
      icon: GitPullRequestDraft,
      solid: "bg-[#9a6700]",
      text: "text-[#9a6700]",
    },
    {
      key: "closed",
      label: "Closed",
      pulls: oss.closed,
      icon: GitPullRequestClosed,
      solid: "bg-[#cf222e]",
      text: "text-[#cf222e]",
    },
  ].filter((status) => status.pulls.length > 0);

  const pulls = statuses
    .flatMap((status) =>
      (status.pulls as PullRequest[]).map((pull) => ({ ...pull, status }))
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.number - a.number);
  type Row = (typeof pulls)[number];

  // One card per org, the most recently active first.
  function cardsFor(filter: string) {
    const orgs = new Map<string, Row[]>();
    for (const pull of pulls) {
      orgs.set(pull.org, [...(orgs.get(pull.org) ?? []), pull]);
    }
    const count = (rows: Row[], key: string) =>
      rows.filter((row) => row.status.key === key).length;

    return [...orgs]
      .map(([org, rows]) => ({
        org,
        avatar: `https://github.com/${rows[0].repo.split("/")[0]}.png?size=64`,
        counts: statuses
          .map((status) => ({ status, n: count(rows, status.key) }))
          .filter(({ n }) => n > 0),
        rows: rows.filter(
          (row) => filter === "all" || row.status.key === filter
        ),
      }))
      .filter((card) => card.rows.length > 0)
      .sort((a, b) => b.rows[0].date.localeCompare(a.rows[0].date));
  }

  let filter = "all";
  $: cards = cardsFor(filter);
</script>

<Seo
  title="Sumit Kumar – Open Source"
  description="Pull requests by Sumit Kumar to public open-source projects."
/>

<section class="layout-md py-12">
  <h2 class="heading2">Open Source</h2>
  <p class="text-lg">
    My pull requests to public projects, including the ones that did not make it
    in. A closed one usually has a good reason, noted under it.
  </p>

  <div class="flex flex-wrap gap-2 mt-6" role="group" aria-label="Filter">
    <button
      type="button"
      class="tab bg-[#1f2328]"
      class:selected={filter === "all"}
      aria-pressed={filter === "all"}
      on:click={() => (filter = "all")}
    >
      All <span class="num">{pulls.length}</span>
    </button>
    {#each statuses as status}
      <button
        type="button"
        class="tab {status.solid}"
        class:selected={filter === status.key}
        aria-pressed={filter === status.key}
        on:click={() => (filter = status.key)}
      >
        <svelte:component this={status.icon} size={15} />
        {status.label}
        <span class="num">{status.pulls.length}</span>
      </button>
    {/each}
  </div>

  <div class="mt-6 space-y-3">
    {#key filter}
      {#each cards as card, i (card.org)}
        <details
          class="rounded-lg border border-neutral-200"
          open={filter !== "all" || i === 0}
        >
          <summary class="flex items-center gap-3 px-3 py-3 cursor-pointer">
            <img
              src={card.avatar}
              alt=""
              width="28"
              height="28"
              class="rounded-md"
            />
            <span class="text-black font-medium">{card.org}</span>
            <span class="ml-auto flex flex-wrap justify-end gap-x-3 gap-y-1">
              {#each card.counts as { status, n }}
                <span
                  class="inline-flex items-center gap-1 text-sm font-medium {status.text}"
                  title="{n} {status.label}"
                >
                  <svelte:component this={status.icon} size={15} />
                  {n}
                </span>
              {/each}
            </span>
            <span class="chevron text-neutral-400">
              <ChevronDown size={18} />
            </span>
          </summary>

          <ul class="border-t border-neutral-200 divide-y divide-neutral-100">
            {#each card.rows as pull (pull.url)}
              <li>
                <a
                  class="flex items-start gap-3 px-3 py-2.5 hover:bg-neutral-50"
                  href={pull.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <span
                    class="shrink-0 mt-0.5 {pull.status.text}"
                    title={pull.status.label}
                  >
                    <svelte:component this={pull.status.icon} size={18} />
                  </span>
                  <span class="min-w-0">
                    <span class="block text-black leading-snug break-words"
                      >{pull.title}</span
                    >
                    <span class="block text-xs text-neutral-500 mt-0.5">
                      {pull.repo}#{pull.number} ·
                      <span class="font-medium {pull.status.text}"
                        >{pull.status.label}</span
                      >
                      · {formatTime(
                        "%b %-d, %Y",
                        pull.date
                      )}
                    </span>
                    {#if pull.note}
                      <span class="block text-sm text-neutral-600 mt-0.5"
                        >{pull.note}</span
                      >
                    {/if}
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        </details>
      {/each}
    {/key}
  </div>

  <p class="mt-6 text-sm text-neutral-500">
    Last updated {formatTime("%B %-d, %Y", oss.updated)}.
    <a
      class="link"
      href="https://github.com/pulls?q=is%3Apr+is%3Apublic+author%3ASumitKumar-17"
      target="_blank"
      rel="noreferrer">See them on GitHub</a
    >.
  </p>
</section>

<style lang="postcss">
  @reference "../../app.css";

  .tab {
    @apply inline-flex items-center gap-1.5 text-sm font-medium text-white;
    @apply rounded-full px-3 py-1.5 cursor-pointer hover:brightness-110;
  }

  .tab.selected {
    @apply ring-2 ring-offset-2 ring-neutral-800;
  }

  .num {
    @apply rounded-full bg-white/25 px-1.5 text-xs leading-5;
  }

  summary {
    list-style: none;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  .chevron {
    transition: transform 150ms;
  }

  details[open] .chevron {
    transform: rotate(180deg);
  }
</style>
