import rss from "@astrojs/rss";
import { getSortedPosts } from "@utils/content-utils";
import { url } from "@utils/url-utils";
import type { APIContext } from "astro";
import MarkdownIt from "markdown-it";
import sanitizeHtml from "sanitize-html";
import { profileConfig, siteConfig } from "@/config";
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

function escapeXml(str: string): string {
	return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function postContentHtml(post: { body?: string }): string {
	const content =
		typeof post.body === "string" ? post.body : String(post.body || "");
	return sanitizeHtml(parser.render(stripInvalidXmlChars(content)), {
		allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img"]),
	});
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
		xmlns: {
			atom: "http://www.w3.org/2005/Atom",
			dc: "http://purl.org/dc/elements/1.1/",
		},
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
			const guid = legacyPath
				? `<guid isPermaLink="true">${new URL(url(legacyPath), site).href}</guid>`
				: "";
			return {
				title: post.data.title,
				pubDate: post.data.published,
				description: post.data.description || "",
				link: url(postPath),
				// RSS readers use the GUID to recognize an existing item even when its link changes.
				customData: `${guid}<dc:creator>${escapeXml(profileConfig.name)}</dc:creator>`,
				categories: [...categories],
				content: postContentHtml({ body: cleanedContent }),
			};
		}),
		customData: `<language>${siteConfig.lang}</language>
			<dc:creator>${escapeXml(profileConfig.name)}</dc:creator>
			<atom:link href="${new URL(url(`/${endpoint}`), site).href}" rel="self" type="application/rss+xml" />`,
	});
}

export async function renderJsonFeed(context: APIContext): Promise<Response> {
	const blog = await getSortedPosts();
	const site = context.site ?? "https://sunnyrx.com";
	const feed = {
		version: "https://jsonfeed.org/version/1.1",
		title: siteConfig.title,
		description: siteConfig.subtitle,
		home_page_url: new URL("/", site).href,
		feed_url: new URL("/feed.json", site).href,
		language: siteConfig.lang.replace("_", "-"),
		authors: [
			{
				name: profileConfig.name,
				url: new URL("/about/", site).href,
				avatar: profileConfig.avatar
					? new URL(profileConfig.avatar, site).href
					: undefined,
			},
		],
		items: blog.map((post) => {
			const postUrl = new URL(url(`/posts/${post.id}/`), site).href;
			const categories = new Set(post.data.tags);
			if (post.data.category) categories.add(post.data.category);
			return {
				id: postUrl,
				url: postUrl,
				title: post.data.title,
				summary: post.data.description || undefined,
				content_html: postContentHtml(post),
				date_published: post.data.published.toISOString(),
				date_modified: (post.data.updated ?? post.data.published).toISOString(),
				tags: [...categories],
				authors: [
					{ name: profileConfig.name, url: new URL("/about/", site).href },
				],
			};
		}),
	};
	return new Response(JSON.stringify(feed, null, 2), {
		headers: { "Content-Type": "application/feed+json; charset=utf-8" },
	});
}
