import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unified } from "@astrojs/markdown-remark";
import sitemap from "@astrojs/sitemap";
import svelte from "@astrojs/svelte";
import { pluginCollapsibleSections } from "@expressive-code/plugin-collapsible-sections";
import { pluginLineNumbers } from "@expressive-code/plugin-line-numbers";
import swup from "@swup/astro";
import expressiveCode from "astro-expressive-code";
import icon from "astro-icon";
import { defineConfig } from "astro/config";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import rehypeComponents from "rehype-components"; /* Render the custom directive content */
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
import remarkDirective from "remark-directive"; /* Handle directives */
import remarkGithubAdmonitionsToDirectives from "remark-github-admonitions-to-directives";
import remarkMath from "remark-math";
import remarkSectionize from "remark-sectionize";
import { expressiveCodeConfig } from "./src/config.ts";
import { legacyRedirects } from "./src/data/legacy-redirects.ts";
import { legacySlugRedirects } from "./src/data/legacy-slug-redirects.ts";
import { pluginLanguageBadge } from "./src/plugins/expressive-code/language-badge.ts";
import { legacyPagination } from "./src/plugins/legacy-pagination.ts";
import { AdmonitionComponent } from "./src/plugins/rehype-component-admonition.mjs";
import { GithubCardComponent } from "./src/plugins/rehype-component-github-card.mjs";
import { rehypeFragmentDirectives } from "./src/plugins/rehype-fragment-directives.mjs";
import { parseDirectiveNode } from "./src/plugins/remark-directive-rehype.js";
import { remarkExcerpt } from "./src/plugins/remark-excerpt.js";
import { remarkReadingTime } from "./src/plugins/remark-reading-time.mjs";
import { remarkNormalizePostHeadings } from "./src/plugins/remark-normalize-post-headings.mjs";
import { pluginCustomCopyButton } from "./src/plugins/expressive-code/custom-copy-button.js";

const site = "https://sunnyrx.com";
const legacyRedirectPaths = new Set([
	...Object.keys(legacyRedirects),
	...Object.keys(legacySlugRedirects),
]);


// Sitemap enrichment: per-post lastmod (updated ?? published) and hreflang
// alternates for zh/ja pairs, read from post frontmatter at config load.
// The content collection is not available here, so parse the few scalar
// fields we need directly; anything unparsable is simply skipped.
const postsDir = fileURLToPath(new URL("./src/content/posts/", import.meta.url));
function readPostFrontmatter() {
	const posts = [];
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.name.endsWith(".md")) {
				const id = path.relative(postsDir, full).replace(/\.md$/, "").split(path.sep).join("/");
				const text = readFileSync(full, "utf8");
				const fm = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
				const field = (name) =>
					fm.match(new RegExp(`^${name}:\\s*"?([^"\\n]+)"?\\s*$`, "m"))?.[1]?.trim();
				if (field("draft") === "true") continue;
				const ja = id.startsWith("ja/") || field("lang") === "ja";
				const date = field("updated") ?? field("published");
				posts.push({
					id,
					ja,
					translationKey: field("translationKey") ?? "",
					urlPath: ja ? `/ja/posts/${id.replace(/^ja\//, "")}/` : `/posts/${id}/`,
					lastmod: date && !Number.isNaN(Date.parse(date)) ? new Date(date) : undefined,
				});
			}
		}
	};
	walk(postsDir);
	return posts;
}
const sitemapPosts = readPostFrontmatter();
const sitemapLastmod = new Map();
const sitemapLinks = new Map();
const latestPostDate = sitemapPosts.reduce(
	(latest, post) => (post.lastmod && (!latest || post.lastmod > latest) ? post.lastmod : latest),
	undefined,
);
for (const post of sitemapPosts) {
	if (post.lastmod) sitemapLastmod.set(post.urlPath, post.lastmod);
}
if (latestPostDate) {
	for (const p of ["/", "/ja/", "/archive/", "/ja/archive/"]) {
		sitemapLastmod.set(p, latestPostDate);
	}
}
// Static zh/ja page pairs.
for (const [zh, ja] of [
	["/", "/ja/"],
	["/about/", "/ja/about/"],
	["/archive/", "/ja/archive/"],
	["/tools/", "/ja/tools/"],
	["/works/", "/ja/works/"],
]) {
	const links = [
		{ lang: "zh-Hans", url: new URL(zh, site).href },
		{ lang: "ja", url: new URL(ja, site).href },
		{ lang: "x-default", url: new URL(zh, site).href },
	];
	sitemapLinks.set(zh, links);
	sitemapLinks.set(ja, links);
}
// Translated post pairs, matched by translationKey.
const postsByTranslationKey = new Map();
for (const post of sitemapPosts) {
	if (!post.translationKey) continue;
	const group = postsByTranslationKey.get(post.translationKey) ?? [];
	group.push(post);
	postsByTranslationKey.set(post.translationKey, group);
}
for (const group of postsByTranslationKey.values()) {
	if (group.length < 2) continue;
	const zh = group.find((post) => !post.ja);
	const links = group.map((post) => ({
		lang: post.ja ? "ja" : "zh-Hans",
		url: new URL(post.urlPath, site).href,
	}));
	if (zh) links.push({ lang: "x-default", url: new URL(zh.urlPath, site).href });
	for (const post of group) sitemapLinks.set(post.urlPath, links);
}

// https://astro.build/config
export default defineConfig({
	site,
	base: "/",
	trailingSlash: "always",
	// Astro 7 default switched compressHTML from `true` to `'jsx'` (JSX-style whitespace
	// collapsing between elements). Pin the pre-v7 HTML-aware compression explicitly so
	// existing inline-element spacing in the Fuwari templates keeps rendering unchanged.
	compressHTML: true,
	integrations: [
		legacyPagination(),
		swup({
			theme: false,
			animationClass: "transition-swup-", // see https://swup.js.org/options/#animationselector
			// the default value `transition-` cause transition delay
			// when the Tailwind class `transition-all` is used
			containers: ["main", "#toc"],
			smoothScrolling: true,
			cache: true,
			preload: true,
			accessibility: true,
			updateHead: true,
			updateBodyClass: false,
			globalInstance: true,
		}),
		icon({
			include: {
				"material-symbols": ["*"],
				"fa6-brands": ["*"],
				"fa6-regular": ["*"],
				"fa6-solid": ["*"],
			},
		}),
		expressiveCode({
			themes: [expressiveCodeConfig.theme, expressiveCodeConfig.theme],
			plugins: [
				pluginCollapsibleSections(),
				pluginLineNumbers(),
				pluginLanguageBadge(),
				pluginCustomCopyButton()
			],
			defaultProps: {
				wrap: true,
				overridesByLang: {
					'shellsession': {
						showLineNumbers: false,
					},
				},
			},
			styleOverrides: {
				codeBackground: "var(--codeblock-bg)",
				borderRadius: "0.75rem",
				borderColor: "none",
				codeFontSize: "0.875rem",
				codeFontFamily: "'JetBrains Mono Variable', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
				codeLineHeight: "1.5rem",
				frames: {
					editorBackground: "var(--codeblock-bg)",
					terminalBackground: "var(--codeblock-bg)",
					terminalTitlebarBackground: "var(--codeblock-topbar-bg)",
					editorTabBarBackground: "var(--codeblock-topbar-bg)",
					editorActiveTabBackground: "none",
					editorActiveTabIndicatorBottomColor: "var(--primary)",
					editorActiveTabIndicatorTopColor: "none",
					editorTabBarBorderBottomColor: "var(--codeblock-topbar-bg)",
					terminalTitlebarBorderBottomColor: "none"
				},
				textMarkers: {
					delHue: 0,
					insHue: 180,
					markHue: 250
				}
			},
			frames: {
				showCopyToClipboardButton: false,
			}
		}),
        svelte(),
		sitemap({
			filter: (page) => !legacyRedirectPaths.has(new URL(page).pathname),
			serialize(item) {
				const pathname = new URL(item.url).pathname;
				const lastmod = sitemapLastmod.get(pathname);
				const links = sitemapLinks.get(pathname);
				return {
					...item,
					...(lastmod ? { lastmod } : {}),
					...(links ? { links } : {}),
				};
			},
		}),
	],
	markdown: {
		processor: unified({
			remarkPlugins: [
				remarkMath,
				remarkReadingTime,
				remarkExcerpt,
				remarkGithubAdmonitionsToDirectives,
				remarkDirective,
				remarkNormalizePostHeadings,
				remarkSectionize,
				parseDirectiveNode,
			],
			rehypePlugins: [
				[rehypeFragmentDirectives, { site }],
				rehypeKatex,
				rehypeSlug,
				[
					rehypeComponents,
					{
						components: {
							github: GithubCardComponent,
							note: (x, y) => AdmonitionComponent(x, y, "note"),
							tip: (x, y) => AdmonitionComponent(x, y, "tip"),
							important: (x, y) => AdmonitionComponent(x, y, "important"),
							caution: (x, y) => AdmonitionComponent(x, y, "caution"),
							warning: (x, y) => AdmonitionComponent(x, y, "warning"),
						},
					},
				],
				[
					rehypeAutolinkHeadings,
					{
						behavior: "append",
						properties: {
							className: ["anchor"],
						},
						content: {
							type: "element",
							tagName: "span",
							properties: {
								className: ["anchor-icon"],
								"data-pagefind-ignore": true,
							},
							children: [
								{
									type: "text",
									value: "#",
								},
							],
						},
					},
				],
			],
		}),
	},
	vite: {
		build: {
			rollupOptions: {
				onwarn(warning, warn) {
					// temporarily suppress this warning
					if (
						warning.message.includes("is dynamically imported by") &&
						warning.message.includes("but also statically imported by")
					) {
						return;
					}
					warn(warning);
				},
			},
		},
	},
});
