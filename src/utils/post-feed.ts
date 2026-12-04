import rss from "@astrojs/rss";
import { getSortedPosts } from "@utils/content-utils";
import { url } from "@utils/url-utils";
import type { APIContext } from "astro";
import MarkdownIt from "markdown-it";
import sanitizeHtml from "sanitize-html";
import { siteConfig } from "@/config";
import { legacyRedirects } from "@/data/legacy-redirects";

const parser = new MarkdownIt();
const legacyPathByPost = new Map(
	Object.entries(legacyRedirects).map(([legacy, current]) => [current, legacy]),
);

function stripInvalidXmlChars(str: string): string {
	return str.replace(
		// biome-ignore lint/suspicious/noControlCharactersInRegex: https://www.w3.org/TR/xml/#charsets
		/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFDD0-\uFDEF\uFFFE\uFFFF]/g,
		"",
	);
}

export async function renderPostFeed(
	context: APIContext,
	endpoint: "feed.xml" | "rss.xml",
): Promise<Response> {
	const blog = await getSortedPosts();
	const site = context.site ?? "https://fuwari.vercel.app";
	const isLegacyFeed = endpoint === "feed.xml";
	const posts = isLegacyFeed ? blog.slice(0, 10) : blog;

	return rss({
		title: siteConfig.title,
		description: siteConfig.subtitle || "No description",
		site,
		xmlns: { atom: "http://www.w3.org/2005/Atom" },
		items: posts.map((post) => {
			const content =
				typeof post.body === "string" ? post.body : String(post.body || "");
			const cleanedContent = stripInvalidXmlChars(content);
			const postPath = `/posts/${post.id}/`;
			const legacyPath = isLegacyFeed
				? legacyPathByPost.get(postPath)
				: undefined;
			const categories = new Set(post.data.tags);
			if (post.data.category) categories.add(post.data.category);
			return {
				title: post.data.title,
				pubDate: post.data.published,
				description: post.data.description || "",
				link: url(postPath),
				// RSS readers use the GUID to recognize an existing item even when its link changes.
				customData: legacyPath
					? `<guid isPermaLink="true">${new URL(url(legacyPath), site).href}</guid>`
					: undefined,
				categories: [...categories],
				content: sanitizeHtml(parser.render(cleanedContent), {
					allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img"]),
				}),
			};
		}),
		customData: `<language>${siteConfig.lang}</language>
			<atom:link href="${new URL(url(`/${endpoint}`), site).href}" rel="self" type="application/rss+xml" />`,
	});
}
