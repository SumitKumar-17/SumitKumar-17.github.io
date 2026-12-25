<script lang="ts">
  import { ArrowUpRight } from "lucide-svelte";

  import Seo from "$lib/components/Seo.svelte";
  import oss from "$lib/oss.json";

  const featuredProjects = [
    {
      name: "KeystoneDB",
      href: "/projects/keystonedb",
      desc: "custom relational database engine with its own SQL parser",
    },
    {
      name: "sandkiln",
      href: "/projects/sandkiln",
      desc: "hardware-isolated Firecracker microVMs for running untrusted code",
    },
    {
      name: "TimeFS",
      href: "/projects/timefs",
      desc: "userspace filesystem with time travel - content-addressed history you can branch and merge",
    },
    {
      name: "Cache-Pot",
      href: "/projects/cache-pot",
      desc: "Redis-compatible memory engine for AI agents, one server instead of four",
    },
    {
      name: "Mini RISC Processor",
      href: "/projects/mini-risc-processor",
      desc: "pipelined RISC processor in Verilog, run on an FPGA",
    },
  ];

  // Orgs with merged work, most recent first.
  const openSource = [
    { name: "LiveKit", desc: "fixes in the WHIP ingest and RTC server paths" },
    {
      name: "Ubicloud",
      desc: "GitHub Actions runner quotas, host filtering and end-to-end tests",
    },
    {
      name: "Supabase",
      desc: "typed JWT claims, a storage exists() fix and ETL docs",
    },
    { name: "PeerDB", desc: "ClickHouse replication path fix" },
    { name: "NixOS", desc: "a clearer rke2 module validation error in nixpkgs" },
  ];
</script>

<Seo
  title="Sumit Kumar"
  description="Final-year dual degree (B.Tech + M.Tech) CS student at IIT Kharagpur. Building systems, databases, compilers, and things I get too invested in."
/>

<p
  class="layout-md text-black text-xl leading-tight font-light mb-16"
  id="sumit-is"
>
  <span class="g">is a</span> student<span class="g">,</span><br />
  researcher<span class="g">,</span><br />
  systems tinkerer<span class="g">, and</span><br />
  builder<span class="g">.</span>
</p>

<div class="layout-md text-lg space-y-14">
  <div class="space-y-5">
    <p>
      I'm in my final year of the dual degree (B.Tech + M.Tech) program in <a
        class="link"
        href="/resume">Computer Science and Engineering</a
      >
      at the
      <a class="link" href="https://www.iitkgp.ac.in/"
        >Indian Institute of Technology, Kharagpur</a
      >.
    </p>

    <p>
      I like working on <em>systems</em> - databases, compilers, distributed systems,
      GPU and AI infra, and the Linux kernel - and I have a habit of turning ordinary
      course assignments, or a small tool I needed, into projects I get way too invested
      in.
    </p>

    <p>
      Towards that goal, I care about understanding how things work from the
      ground up: writing a SQL parser instead of using one, building a mini
      Kafka to understand why the real one is fast, implementing my own RISC
      processor instead of just studying one.
    </p>
  </div>

  <div class="leading-snug space-y-4">
    <p class="pb-2">Notable projects:</p>

    {#each featuredProjects as project}
      <a class="project-pair" href={project.href}>
        <div class="text-black font-medium">
          {project.name}
          <ArrowUpRight size={18} class="inline text-neutral-400" />
        </div>
        <div>
          <p>{project.desc}</p>
        </div>
      </a>
    {/each}
  </div>

  <div class="leading-snug space-y-4">
    <p class="pb-2">Open source:</p>

    {#each openSource as org}
      <a class="project-pair" href="/oss">
        <div class="text-black font-medium">
          {org.name}
          <ArrowUpRight size={18} class="inline text-neutral-400" />
        </div>
        <div>
          <p>{org.desc}</p>
        </div>
      </a>
    {/each}

    <p>
      <a class="link" href="/oss"
        >All pull requests: {oss.merged.length} merged, {oss.open.length} in
        review</a
      >
    </p>
  </div>

  <div class="space-y-5">
    <p>
      I've interned at <a class="link" href="https://www.atlassian.com/"
        >Atlassian</a
      >, <a class="link" href="https://paralleldots.com/">ParallelDots</a>,
      <a class="link" href="https://qficapital.in/">QFI Capital</a>, and
      <a class="link" href="https://autonmis.com/">Autonmis</a>.
    </p>

    <p>
      I'm also a developer for
      <a class="link" href="https://www.instagram.com/iitkgp.springfest/"
        >Spring Fest</a
      >, IIT Kharagpur's annual cultural festival - one of the student-run
      technical societies, not a course or a job, where I help build and scale
      the platform that actually runs the fest: registrations, ticketing,
      payments, and event access for tens of thousands of attendees.
    </p>

    <p>
      Before college, I spent a couple of years deep in JEE and other
      engineering entrance exam prep - it paid off, and I made it into IIT.
    </p>

    <p>
      Other interests: basketball, swimming, sleeping in, and traveling. I also
      spent two years volunteering with NSS on campus.
    </p>
  </div>

  <div class="space-y-5">
    <img
      alt="A black-and-white photograph of the Howrah Bridge across the Hooghly river in Kolkata"
      src="/assets/images/site/kolkata-landscape.webp"
      width="1200"
      height="628"
      loading="lazy"
      decoding="async"
    />
  </div>
</div>

<style lang="postcss">
  @reference "../app.css";
  .g {
    @apply text-neutral-400;
  }

  em {
    @apply font-serif text-[110%] leading-[100%];
  }

  .project-pair {
    @apply grid sm:grid-cols-[1fr,2fr] gap-y-1 -mx-3 px-3 py-2 hover:bg-neutral-100 transition-colors;
  }

  /* Correction for vertical navigation links on mobile. */
  @media (max-width: 420px) {
    #sumit-is {
      @apply -mt-10;
    }
  }
</style>
