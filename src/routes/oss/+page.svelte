<script lang="ts">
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

  // Orgs with the most pull requests first.
  function byOrg(pulls: PullRequest[]): [string, PullRequest[]][] {
    const groups = new Map<string, PullRequest[]>();
    for (const pull of pulls) {
      groups.set(pull.org, [...(groups.get(pull.org) ?? []), pull]);
    }
    return [...groups].sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
    );
  }

  // Status colours follow GitHub: purple merged, green open, red closed, with
  // yellow for work still in progress.
  const sections = [
    {
      title: "Merged",
      verb: "Merged",
      pulls: oss.merged,
      badge: "bg-purple-100 text-purple-800",
    },
    {
      title: "In review",
      verb: "Opened",
      pulls: oss.open,
      badge: "bg-green-100 text-green-800",
    },
    {
      title: "In progress",
      verb: "Opened",
      pulls: oss.progress,
      badge: "bg-yellow-100 text-yellow-800",
    },
    {
      title: "Closed",
      verb: "Closed",
      pulls: oss.closed,
      badge: "bg-red-100 text-red-800",
    },
  ]
    .filter((section) => section.pulls.length > 0)
    .map((section) => ({ ...section, groups: byOrg(section.pulls) }));
</script>

<Seo
  title="Sumit Kumar – Open Source"
  description="Pull requests by Sumit Kumar to public open-source projects."
/>

<section class="layout-md pt-12">
  <h2 class="heading2">Open Source</h2>
  <p class="text-lg">
    Pull requests to public open-source projects, including the ones that did not
    make it in. A closed pull request usually has a good reason, noted beside it.
  </p>
  <div class="flex flex-wrap gap-2 mt-4">
    {#each sections as section}
      <span class="text-sm font-medium rounded-full px-2.5 py-0.5 {section.badge}"
        >{section.pulls.length} {section.title.toLowerCase()}</span
      >
    {/each}
  </div>
  <p class="mt-2 text-sm text-neutral-500">
    Last updated {formatTime("%B %-d, %Y", oss.updated)}.
    <a
      class="link"
      href="https://github.com/pulls?q=is%3Apr+is%3Apublic+author%3ASumitKumar-17"
      target="_blank"
      rel="noreferrer">See them on GitHub</a
    >.
  </p>
</section>

{#each sections as section}
  <section class="layout-md pt-12">
    <h2 class="heading2">{section.title}</h2>
    {#each section.groups as [org, pulls] (org)}
      <h3 class="text-black text-lg font-medium mt-6 mb-2">{org}</h3>
      <ul class="space-y-3">
        {#each pulls as pull (pull.url)}
          <li>
            <a class="link" href={pull.url} target="_blank" rel="noreferrer"
              >{pull.title}</a
            >
            <div class="text-sm text-neutral-500">
              <span
                class="text-xs font-medium rounded-full px-2 py-0.5 mr-1 {section.badge}"
                >{section.title}</span
              >
              {pull.repo}#{pull.number} · {section.verb}
              {formatTime("%B %-d, %Y", pull.date)}
            </div>
            {#if pull.note}
              <div class="text-sm text-neutral-600">{pull.note}</div>
            {/if}
          </li>
        {/each}
      </ul>
    {/each}
  </section>
{/each}
