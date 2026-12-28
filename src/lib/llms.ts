import oss from "$lib/oss.json";
import { SITE_NAME, SITE_URL } from "$lib/site";
import { formatTime, isVisible } from "$lib/utils";

type Entry = {
  title: string;
  url: string;
  date: string;
  lead: string;
  content: string;
};

const rawPosts = import.meta.glob("../writing/*.md", {
  eager: true,
}) as Record<string, any>;
const rawProjects = import.meta.glob("../projects/*/index.md", {
  eager: true,
}) as Record<string, any>;

function collect(
  modules: Record<string, any>,
  pattern: RegExp,
  basePath: string,
): Entry[] {
  return Object.entries(modules)
    .filter(([, data]) => isVisible(data))
    .map(([id, data]) => ({
      title: data.title,
      url: `${SITE_URL}${basePath}/${id.match(pattern)?.[1]}`,
      date: data.date,
      lead: String(data.lead ?? "")
        .replace(/\s+/g, " ")
        .trim(),
      content: data.content ?? "",
    }))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export const posts = () => collect(rawPosts, /writing\/(.*)\.md$/, "/writing");
export const projects = () =>
  collect(rawProjects, /projects\/(.*)\/index\.md$/, "/projects");

// Listed only once the /oss page exists, so there is never a dead link.
const hasOssPage =
  Object.keys(import.meta.glob("../routes/oss/+page.svelte")).length > 0;

// Generated from the same snapshot as /oss, most merged pull requests first.
function openSource(): string {
  const byOrg = new Map<string, number>();
  for (const pull of oss.merged) {
    byOrg.set(pull.org, (byOrg.get(pull.org) ?? 0) + 1);
  }
  const merged = [...byOrg]
    .sort((a, b) => b[1] - a[1])
    .map(([org, count]) => `${org} (${count})`)
    .join(", ");

  return `${oss.merged.length} merged pull requests in ${merged}. ${oss.open.length} more are in review. Full list with links: ${SITE_URL}/oss`;
}

// Hand-maintained facts. Keep in sync with the resume page
// (src/routes/resume/+page.svelte); posts and projects below are generated.
const SUMMARY = `${SITE_NAME} is a final-year dual-degree (B.Tech + M.Tech) Computer Science and Engineering student at IIT Kharagpur who builds systems software: databases, filesystems, sandboxes, compilers, and backend infrastructure.`;

const ABOUT = `## About

- Name: ${SITE_NAME} (GitHub: SumitKumar-17). Not to be confused with other people of the same name: this is the IIT Kharagpur student, roll number 22CS30056, in the 5-year dual degree program (2022 - present).
- Education: IIT Kharagpur, B.Tech + M.Tech in Computer Science and Engineering, CGPA 8.93/10, Micro Specialisation in Entrepreneurship and Innovation. Class XII (CBSE) 94.2%, Class X (CBSE) 96.6%, Delhi Public School, Kalyanpur.
- Interests: databases, compilers, distributed systems, GPU and AI infrastructure, the Linux kernel.
- Languages: English, Hindi, German.
- Programming languages: C/C++, Rust, Go, Elixir, Python, TypeScript, JavaScript, Bash, Awk, Verilog, SQL.
- Competitive programming: Codeforces (sumitkumar-17) rated 1700 (Expert); LeetCode (SumitKumar-17) rated 2181 (Guardian).

## Experience

- Software Engineer Intern, GitHub Actions - Ubicloud (Aug 2026 - Sep 2026): GitHub runner quotas, runner-pool demand modeling, webhook redelivery fixes, AWS AMI sharing.
- Software Engineer Intern - Atlassian, Bengaluru (May 2026 - Jul 2026): bulkDeleteTeams GraphQL mutation and bulk archive/delete UI, async hierarchical team deletion on AWS SQS and DynamoDB, bulk notification RFC, SignalFx and Terraform alerting.
- Backend Engineer Intern - Steps AI (Jun 2025 - May 2026): async Python microservices (FastAPI), LangGraph/LangChain agents, DAG-based workflow platform, Temporal ingestion workflows.
- Software Engineer Intern - QFI Research Capital (Oct 2025 - Dec 2025): algorithmic trading strategies, broker integrations, options analytics, real-time market-data pipeline.
- System Architecture and Platform Design - Spring Fest, IIT Kharagpur (Jul 2024 - Apr 2025): backend and platform for the annual cultural festival (100M+ API requests, payments, ticketing).
- Frontend Engineer Intern - Autonmis (Oct 2024 - Nov 2024); Software Developer Intern - ParallelDots (Dec 2024 - Jan 2025).

## Open source

${openSource()}

## Contact

- Email: sumitkanpur2005@gmail.com
- GitHub: https://github.com/SumitKumar-17
- LinkedIn: https://www.linkedin.com/in/sumitkumar371
- X: https://x.com/SumitK371
- Resume: ${SITE_URL}/resume`;

const stamp = (entry: Entry) => formatTime("%B %-d, %Y", entry.date);

export function buildIndex(): string {
  const line = (e: Entry) =>
    `- [${e.title}](${e.url}) (${stamp(e)}): ${e.lead}`;
  return `# ${SITE_NAME}

> ${SUMMARY}

Site: ${SITE_URL}. Everything below is also available as a single plain-text file at ${SITE_URL}/llms-full.txt.

${ABOUT}

## Writing

${posts().map(line).join("\n")}

## Projects

${projects().map(line).join("\n")}
`;
}

export function buildFull(): string {
  // Relative image links mean nothing outside the page, so drop them.
  const clean = (markdown: string) =>
    markdown.replace(/!\[[^\]]*\]\([^)]*\)\n?/g, "").trim();
  const section = (e: Entry) =>
    `### ${e.title}\n\nURL: ${e.url}\nDate: ${stamp(e)}\n\n${clean(e.content)}`;
  return `# ${SITE_NAME}

> ${SUMMARY}

${ABOUT}

## Writing

${posts().map(section).join("\n\n---\n\n")}

## Projects

${projects().map(section).join("\n\n---\n\n")}
`;
}

export function buildSitemap(): string {
  const paths = ["", "/projects", "/resume", "/writing", "/gallery"];
  if (hasOssPage) paths.push("/oss");
  const pages = paths.map(
    (path) => `  <url><loc>${SITE_URL}${path}</loc></url>`,
  );
  const entries = [...posts(), ...projects()].map(
    (e) =>
      `  <url><loc>${e.url}</loc><lastmod>${new Date(e.date)
        .toISOString()
        .slice(0, 10)}</lastmod></url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...pages, ...entries].join("\n")}
</urlset>
`;
}
