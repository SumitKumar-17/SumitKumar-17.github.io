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

  const sections = [
    { title: "Merged", verb: "Merged", groups: byOrg(oss.merged) },
    { title: "In review", verb: "Opened", groups: byOrg(oss.open) },
  ];
</script>

<Seo
  title="Sumit Kumar – Open Source"
  description="Pull requests by Sumit Kumar to public open-source projects."
/>

<section class="layout-md pt-12">
  <h2 class="heading2">Open Source</h2>
  <p class="text-lg">
    Pull requests to public open-source projects: {oss.merged.length} merged and
    {oss.open.length} still in review.
  </p>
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
              {pull.repo}#{pull.number} · {section.verb}
              {formatTime("%B %-d, %Y", pull.date)}
              {#if pull.note}· {pull.note}{/if}
            </div>
          </li>
        {/each}
      </ul>
    {/each}
  </section>
{/each}
