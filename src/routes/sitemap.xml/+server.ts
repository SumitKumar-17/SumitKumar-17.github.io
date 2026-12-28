import { buildSitemap } from "$lib/llms";

export const prerender = true;

export function GET() {
  return new Response(buildSitemap(), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
