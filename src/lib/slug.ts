// One slug function for heading ids and the table of contents. Accepts either
// raw markdown or rendered HTML for a heading.
export function slugify(heading: string): string {
  return heading
    .replace(/\]\([^)]*\)/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&[#a-z0-9]+;/gi, "")
    .replace(/['"`]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
