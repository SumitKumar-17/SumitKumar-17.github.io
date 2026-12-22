<script lang="ts">
  import { onMount } from "svelte";

  import Seo from "$lib/components/Seo.svelte";
  import { loadRepoInfo, type RepoInfo } from "$lib/github";
  import Project from "../Project.svelte";
  import type { PageData } from "./$types";

  export let data: PageData;
  $: project = data.project;

  const rawImages = import.meta.glob("../../../projects/*/*.{png,jpg,svg}", {
    eager: true,
  }) as Record<string, { default: string }>;

  // Keyed by bare filename so it matches Project.svelte's lookup regardless
  // of how deep this route is nested relative to src/projects.
  const images: Record<string, string> = Object.fromEntries(
    Object.entries(rawImages).map(([path, mod]) => [
      path.split("/").pop() as string,
      mod.default,
    ])
  );

  $: previewImage =
    [project.image, ...(project.subimages ?? [])]
      .filter((name): name is string => Boolean(name))
      .find((name) => /\.(png|jpe?g|webp)$/i.test(name)) ?? null;

  // null while loading; the GitHub link and stars only show for public repos.
  let repoInfo: RepoInfo | null = null;
  onMount(async () => {
    repoInfo = await loadRepoInfo([project.repo]);
  });
</script>

<Seo
  title="{project.title} – Sumit Kumar"
  description={project.lead}
  image={previewImage ? images[previewImage] : null}
/>

<section class="layout-md py-12">
  <p class="mb-6">
    <a class="link" href="/projects">← Back to projects</a>
  </p>

  <Project data={project} {images} {repoInfo} />
</section>
