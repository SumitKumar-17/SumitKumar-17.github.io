<script lang="ts">
  import { ChevronDown } from "lucide-svelte";

  import Seo from "$lib/components/Seo.svelte";
  import oss from "$lib/oss.json";
  import { formatTime } from "$lib/utils";
  import PrIcon from "./PrIcon.svelte";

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
      key: "merged" as const,
      verb: "Merged",
      label: "Merged",
      pulls: oss.merged,
      text: "text-[#8250df]",
    },
    {
      key: "open" as const,
      verb: "Opened",
      label: "In review",
      pulls: oss.open,
      text: "text-[#1f883d]",
    },
    {
      key: "progress" as const,
      verb: "Opened",
      label: "In progress",
      pulls: oss.progress,
      text: "text-[#9a6700]",
    },
    {
      key: "closed" as const,
      verb: "Closed",
      label: "Closed",
      pulls: oss.closed,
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
          .filter(
            ({ status, n }) =>
              n > 0 && (filter === "all" || status.key === filter)
          ),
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

  <div
    class="flex gap-x-6 mt-8 border-b border-neutral-200 overflow-x-auto"
    role="group"
    aria-label="Filter"
  >
    <button
      type="button"
      class="tab"
      class:selected={filter === "all"}
      aria-pressed={filter === "all"}
      on:click={() => (filter = "all")}
    >
      All <span class="num">{pulls.length}</span>
    </button>
    {#each statuses as status}
      <button
        type="button"
        class="tab"
        class:selected={filter === status.key}
        aria-pressed={filter === status.key}
        on:click={() => (filter = status.key)}
      >
        <span class={status.text}><PrIcon status={status.key} /></span>
        {status.label}
        <span class="num">{status.pulls.length}</span>
      </button>
    {/each}
  </div>

  <div class="mt-6 space-y-3">
    {#key filter}
      {#each cards as card (card.org)}
        <details
          class="rounded-lg border border-neutral-200 overflow-hidden"
        >
          <summary
            class="flex items-center gap-3 px-4 py-3 cursor-pointer bg-neutral-50"
          >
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
                  class="inline-flex items-center gap-1 text-sm text-neutral-600"
                  title="{n} {status.label}"
                >
                  <span class={status.text}
                    ><PrIcon status={status.key} size={14} /></span
                  >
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
                  class="flex items-start gap-3 px-4 py-3 hover:bg-neutral-50"
                  href={pull.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <span
                    class="mt-0.5 {pull.status.text}"
                    title={pull.status.label}
                  >
                    <PrIcon status={pull.status.key} />
                  </span>
                  <span class="min-w-0">
                    <span
                      class="block text-black font-medium leading-snug break-words"
                      >{pull.title}</span
                    >
                    <span class="block text-xs text-neutral-500 mt-1">
                      {pull.repo.split("/")[1]} #{pull.number} · {pull.status
                        .verb}
                      {formatTime("%b %-d, %Y", pull.date)}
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
    @apply inline-flex shrink-0 items-center gap-1.5 pb-2.5 text-sm cursor-pointer;
    @apply whitespace-nowrap;
    @apply text-neutral-500 border-b-2 border-transparent hover:text-black;
  }

  .tab.selected {
    @apply text-black font-semibold border-neutral-900;
  }

  .num {
    @apply rounded-full bg-neutral-100 px-1.5 text-xs font-normal leading-5 text-neutral-600;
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
