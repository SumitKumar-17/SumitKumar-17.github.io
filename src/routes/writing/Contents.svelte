<script lang="ts">
  import { slugify } from "$lib/slug";

  export let source: string;

  // Section headings (##) outside code blocks.
  $: headings = [
    ...source.replace(/^```[\s\S]*?^```/gm, "").matchAll(/^## (.+)$/gm),
  ].map((match) => ({
    id: slugify(match[1]),
    text: match[1].replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, ""),
  }));
</script>

{#if headings.length >= 3}
  <nav class="toc" aria-label="Table of contents">
    <p class="text-black font-semibold mb-2">On this page</p>
    <ul>
      {#each headings as heading}
        <li><a href="#{heading.id}">{heading.text}</a></li>
      {/each}
    </ul>
  </nav>
{/if}

<style lang="postcss">
  @reference "../../app.css";

  /* A box above the post, or a side column when the window is wide enough. */
  .toc {
    @apply mb-8 rounded-lg border border-neutral-200 p-4 text-sm;
  }

  .toc a {
    @apply block py-1 text-neutral-500 hover:text-black;
  }

  @media (min-width: 1280px) {
    .toc {
      @apply fixed top-32 w-56 m-0 border-0 border-l rounded-none py-0 overflow-y-auto;
      left: calc(50% + 24rem + 1rem);
      max-height: calc(100vh - 12rem);
    }
  }
</style>
