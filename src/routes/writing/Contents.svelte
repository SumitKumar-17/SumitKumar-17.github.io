<script lang="ts">
  import { slugify } from "$lib/slug";

  export let source: string;

  // Section headings (##) outside code blocks.
  $: headings = [
    ...source.replace(/^```[\s\S]*?^```/gm, "").matchAll(/^## (.+)$/gm),
  ].map((match) => ({
    id: slugify(match[1]),
    text: match[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[`*_]/g, ""),
  }));

  let scrollY = 0;
  let active = "";
  // The last heading that has passed the top part of the window.
  $: if (scrollY >= 0 && typeof document !== "undefined") {
    active =
      headings.findLast(
        ({ id }) =>
          (document.getElementById(id)?.getBoundingClientRect().top ??
            Infinity) < 160,
      )?.id ?? "";
  }
</script>

<svelte:window bind:scrollY />

{#if headings.length >= 3}
  <!-- Narrow windows: one collapsed line, so the post starts straight away. -->
  <details class="toc-inline">
    <summary>On this page</summary>
    <ul>
      {#each headings as heading}
        <li><a href="#{heading.id}">{heading.text}</a></li>
      {/each}
    </ul>
  </details>

  <!-- Wide windows: a side column that follows the reading position. -->
  <nav class="toc" aria-label="Table of contents">
    <p class="text-black font-semibold mb-2">On this page</p>
    <ul>
      {#each headings as heading}
        <li>
          <a
            href="#{heading.id}"
            class:active={active === heading.id}
            aria-current={active === heading.id ? "location" : undefined}
          >
            {heading.text}
          </a>
        </li>
      {/each}
    </ul>
  </nav>
{/if}

<style lang="postcss">
  @reference "../../app.css";

  .toc-inline {
    @apply mb-8 text-sm border-b border-neutral-200 pb-3;
  }

  .toc-inline summary {
    @apply cursor-pointer font-medium text-neutral-500 hover:text-black;
  }

  .toc-inline ul {
    @apply mt-2;
  }

  .toc-inline a {
    @apply block py-1 text-neutral-500 hover:text-black;
  }

  .toc {
    @apply hidden;
  }

  .toc a {
    @apply block py-1 pl-3 leading-snug border-l-2 border-transparent;
    @apply text-neutral-500 hover:text-black;
  }

  .toc a.active {
    @apply border-neutral-900 text-black font-medium;
  }

  /* The margin beside the 48rem column is wide enough from here up. In rem, so
     a larger browser font size moves the breakpoint with the column. */
  @media (min-width: 72rem) {
    .toc-inline {
      @apply hidden;
    }

    .toc {
      @apply block fixed text-sm overflow-y-auto;
      top: 50%;
      transform: translateY(-50%);
      left: calc(50% + 24rem);
      width: 11.5rem;
      max-height: calc(100vh - 4rem);
    }
  }
</style>
