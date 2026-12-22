<script lang="ts">
  import { page } from "$app/stores";

  import { SITE_URL } from "$lib/site";

  export let title: string;
  export let ogTitle: string | null = null;
  export let description: string;
  // Path or absolute URL of a raster image (png/jpg/webp) for link previews.
  export let image: string | null = null;
  export let type: "website" | "article" = "website";

  const DEFAULT_IMAGE = "/assets/images/site/kolkata-landscape.png";

  $: url = SITE_URL + $page.url.pathname;
  $: ogImage = (image ?? DEFAULT_IMAGE).startsWith("http")
    ? (image ?? DEFAULT_IMAGE)
    : SITE_URL + (image ?? DEFAULT_IMAGE);
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <link rel="canonical" href={url} />
  <meta property="og:type" content={type} />
  <meta property="og:url" content={url} />
  <meta property="og:title" content={ogTitle ?? title} />
  <meta property="og:description" content={description} />
  <meta property="og:image" content={ogImage} />
  <meta name="twitter:card" content="summary_large_image" />
</svelte:head>
