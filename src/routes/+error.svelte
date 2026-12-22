<script lang="ts">
  import { page } from "$app/stores";

  import { Bug } from "lucide-svelte";

  import { formatTime } from "$lib/utils";

  const rawPosts = import.meta.glob("../writing/*.md", {
    eager: true,
  }) as Record<string, any>;
  const rawProjects = import.meta.glob("../projects/*/index.md", {
    eager: true,
  }) as Record<string, any>;

  const latest = (entries: Record<string, any>, pattern: RegExp) =>
    Object.entries(entries)
      .filter(([, data]) => data.visible !== false)
      .map(([id, data]) => ({ slug: id.match(pattern)?.[1] as string, data }))
      .sort(
        (a, b) =>
          new Date(b.data.date).getTime() - new Date(a.data.date).getTime()
      )
      .slice(0, 4);

  const posts = latest(rawPosts, /writing\/(.*)\.md$/);
  const projects = latest(rawProjects, /projects\/(.*)\/index\.md$/);
</script>

<div class="layout-md">
  <div
    class="pt-14 pb-10 sm:pt-20 sm:pb-16 text-xl flex justify-center items-center"
  >
    <Bug class="mr-2" />
    <span class="font-medium">{$page.status}</span>
    <div class="mx-4 h-8 border-l border-black"></div>
    {$page.error?.message}
  </div>

  {#if $page.status === 404}
    <div class="grid gap-10 sm:grid-cols-2 pb-40">
      <div>
        <h2 class="heading2">Latest writing</h2>
        <ul class="space-y-2">
          {#each posts as post (post.slug)}
            <li>
              <a class="link" href="/writing/{post.slug}">{post.data.title}</a>
              <div class="text-sm text-neutral-500">
                {formatTime("%B %-d, %Y", post.data.date)}
              </div>
            </li>
          {/each}
        </ul>
      </div>
      <div>
        <h2 class="heading2">Latest projects</h2>
        <ul class="space-y-2">
          {#each projects as project (project.slug)}
            <li>
              <a class="link" href="/projects/{project.slug}"
                >{project.data.title}</a
              >
              <div class="text-sm text-neutral-500">
                {formatTime("%B %Y", project.data.date)}
              </div>
            </li>
          {/each}
        </ul>
      </div>
    </div>
  {:else}
    <div class="pb-40"></div>
  {/if}
</div>
