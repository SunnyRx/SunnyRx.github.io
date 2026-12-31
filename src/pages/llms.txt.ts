import { getAllSortedPosts, isJapanesePost } from "@utils/content-utils";
import { formatDateToYYYYMMDD } from "@utils/date-utils";
import { getPostUrlBySlug } from "@utils/url-utils";
import type { APIContext } from "astro";
import { profileConfig, siteConfig } from "@/config";

/**
 * /llms.txt — a machine-readable index of the site for AI agents,
 * following the llms.txt convention (https://llmstxt.org/).
 * Generated at build time from the post collection, so it never goes stale.
 */
export async function GET({ site, url }: APIContext): Promise<Response> {
	const origin = site ?? url;
	const abs = (path: string) => new URL(path, origin).href;
	const posts = await getAllSortedPosts();
	const zhPosts = posts.filter((post) => !isJapanesePost(post));
	const jaPosts = posts.filter((post) => isJapanesePost(post));

	const postLine = (post: (typeof posts)[number]) => {
		const date = formatDateToYYYYMMDD(post.data.published);
		const desc = post.data.description?.trim();
		const mdPath = isJapanesePost(post)
			? `/ja/posts/${post.id.replace(/^ja\//, "")}.md`
			: `/posts/${post.id}.md`;
		return `- [${post.data.title}](${abs(getPostUrlBySlug(post.id))}): ${date}${desc ? ` — ${desc}` : ""} (Markdown: ${abs(mdPath)})`;
	};

	const lines = [
		`# ${siteConfig.title}`,
		"",
		`> ${siteConfig.subtitle}. Personal blog of ${profileConfig.name} (game development, tools, and life notes), mainly in Chinese with some Japanese articles.`,
		"",
		"## Pages",
		"",
		`- [About](${abs("/about/")}): author profile (${profileConfig.name})`,
		`- [Japanese about](${abs("/ja/about/")}): author profile in Japanese (${profileConfig.nameJa ?? profileConfig.name})`,
		`- [Works](${abs("/works/")}): games and projects`,
		`- [Tools](${abs("/tools/")}): tools and recommendations`,
		`- [Archive](${abs("/archive/")}): all articles by date`,
		"",
		"## Feeds",
		"",
		`- [RSS](${abs("/rss.xml")}): full-text RSS feed`,
		`- [JSON Feed](${abs("/feed.json")}): full-text JSON Feed`,
		`- [Sitemap](${abs("/sitemap-index.xml")})`,
		"",
		"## Articles (Chinese)",
		"",
		...zhPosts.map(postLine),
		"",
		"## Articles (Japanese)",
		"",
		...jaPosts.map(postLine),
		"",
	];

	return new Response(lines.join("\n"), {
		headers: { "Content-Type": "text/plain; charset=utf-8" },
	});
}
