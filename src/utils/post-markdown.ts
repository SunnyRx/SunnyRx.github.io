import type { CollectionEntry } from "astro:content";
import { formatDateToYYYYMMDD } from "@utils/date-utils";
import { getPostUrlBySlug } from "@utils/url-utils";
import { profileConfig } from "@/config";

/**
 * Plain-Markdown edition of an article, served at /posts/<slug>.md
 * (and /ja/posts/<slug>.md) for agents and other machine readers.
 */
export function renderPostMarkdown(
	entry: CollectionEntry<"posts">,
	site: URL,
): Response {
	const ja = entry.id.startsWith("ja/") || entry.data.lang === "ja";
	const canonical = new URL(getPostUrlBySlug(entry.id), site).href;
	const author =
		ja && profileConfig.nameJa ? profileConfig.nameJa : profileConfig.name;
	const header = [
		`# ${entry.data.title}`,
		"",
		`- Author: ${author}`,
		`- Published: ${formatDateToYYYYMMDD(entry.data.published)}`,
		...(entry.data.updated
			? [`- Updated: ${formatDateToYYYYMMDD(entry.data.updated)}`]
			: []),
		`- Canonical: ${canonical}`,
		...(entry.data.description
			? [`- Description: ${entry.data.description}`]
			: []),
		"",
		"---",
		"",
	].join("\n");
	const body = typeof entry.body === "string" ? entry.body : "";
	return new Response(header + body.trim() + "\n", {
		headers: { "Content-Type": "text/markdown; charset=utf-8" },
	});
}
