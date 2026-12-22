<script lang="ts">
  import Seo from "$lib/components/Seo.svelte";
  import { isVisible } from "$lib/utils";
  import AcademicWritingSection from "./AcademicWritingSection.svelte";
  import BlogSection from "./BlogSection.svelte";

  const rawPosts = import.meta.glob("../../writing/*.md", {
    eager: true,
  }) as Record<string, any>;

  function slugOf(id: string): string {
    return id.match(/\.\.\/\.\.\/writing\/(.*)\.md$/)?.[1] as string;
  }

  const postsByDate = Object.entries(rawPosts)
    .filter(([, data]) => isVisible(data))
    .map(([id, data]) => ({ slug: slugOf(id), data }))
    .sort(
      (a, b) => new Date(b.data.date).getTime() - new Date(a.data.date).getTime()
    );

  // Group posts by their frontmatter `topic` into ordered sections. Topics
  // are ordered by when they first appear in date-sorted order, so the
  // busiest/most-recent topic naturally leads. Adding a new topic is just a
  // matter of tagging posts with it — no code change needed here.
  const topicOrder: string[] = [];
  const postsByTopic: Record<string, typeof postsByDate> = {};
  for (const post of postsByDate) {
    const topic = post.data.topic ?? "Technology";
    if (!postsByTopic[topic]) {
      topicOrder.push(topic);
      postsByTopic[topic] = [];
    }
    postsByTopic[topic].push(post);
  }

  let query = "";
  $: q = query.trim().toLowerCase();
  $: visibleByTopic = topicOrder
    .map((topic) => ({
      topic,
      posts: postsByTopic[topic].filter(
        (post) =>
          !q ||
          `${post.data.title} ${post.data.lead} ${topic}`
            .toLowerCase()
            .includes(q)
      ),
    }))
    .filter((group) => group.posts.length > 0);

  const rawAcademicWriting = import.meta.glob("../../academic-writing/*.md", {
    eager: true,
  }) as Record<string, any>;

  function academicSlugOf(id: string): string {
    return id.match(/\.\.\/\.\.\/academic-writing\/(.*)\.md$/)?.[1] as string;
  }

  const academicWriting = Object.entries(rawAcademicWriting)
    .filter(([, data]) => isVisible(data))
    .map(([id, data]) => ({ slug: academicSlugOf(id), data }))
    .sort(
      (a, b) =>
        new Date(b.data.date).getTime() - new Date(a.data.date).getTime()
    );
</script>

<Seo
  title="Sumit Kumar – Writing"
  description="Notes, tutorials, and academic writing on databases, deployment, and everything else I get nerd-sniped by."
/>

<section class="layout-md pt-12">
  <input
    type="search"
    bind:value={query}
    placeholder="Search posts"
    aria-label="Search posts"
    class="search"
  />
</section>

{#each visibleByTopic as group (group.topic)}
  <BlogSection title={group.topic} posts={group.posts} />
{:else}
  <section class="layout-md py-12">
    <p class="text-neutral-500">No posts match "{query}".</p>
  </section>
{/each}

<AcademicWritingSection title="Academic Writing" entries={academicWriting} />

<style lang="postcss">
  @reference "../../app.css";
  .search {
    @apply w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-base;
    @apply placeholder:text-neutral-400 focus:outline-none focus:border-neutral-500;
  }
</style>
