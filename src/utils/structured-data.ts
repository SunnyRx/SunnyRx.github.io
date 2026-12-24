import { formatDateToYYYYMMDD } from "@utils/date-utils";
import { licenseConfig, profileConfig, siteConfig } from "@/config";

/**
 * schema.org structured data shared by the home, about and article pages.
 *
 * The Person and WebSite nodes use stable @id anchors so article pages can
 * reference them instead of re-describing the author on every post.
 */

export function isJapaneseLang(lang?: string): boolean {
	return (lang ?? "").toLowerCase().startsWith("ja");
}

export function personId(site: URL): string {
	return new URL("/#person", site).href;
}

export function websiteId(site: URL): string {
	return new URL("/#website", site).href;
}

export function buildPersonJsonLd(
	site: URL,
	lang?: string,
): Record<string, unknown> {
	const ja = isJapaneseLang(lang);
	return {
		"@type": "Person",
		"@id": personId(site),
		name:
			ja && profileConfig.nameJa ? profileConfig.nameJa : profileConfig.name,
		alternateName: ja ? profileConfig.name : profileConfig.nameJa,
		description:
			ja && profileConfig.bioJa ? profileConfig.bioJa : profileConfig.bio,
		url: new URL(ja ? "/ja/about/" : "/about/", site).href,
		image: profileConfig.avatar
			? new URL(profileConfig.avatar, site).href
			: undefined,
		sameAs: profileConfig.links.map((link) => link.url),
	};
}

export function buildWebSiteJsonLd(
	site: URL,
	lang?: string,
): Record<string, unknown> {
	const ja = isJapaneseLang(lang);
	return {
		"@type": "WebSite",
		"@id": websiteId(site),
		name: siteConfig.title,
		description:
			ja && siteConfig.subtitleJa ? siteConfig.subtitleJa : siteConfig.subtitle,
		url: new URL(ja ? "/ja/" : "/", site).href,
		inLanguage: ja ? "ja" : siteConfig.lang.replace("_", "-"),
		author: { "@id": personId(site) },
		publisher: { "@id": personId(site) },
	};
}

/** Home pages: WebSite + Person in one graph. */
export function buildHomeJsonLd(
	site: URL,
	lang?: string,
): Record<string, unknown> {
	return {
		"@context": "https://schema.org",
		"@graph": [buildWebSiteJsonLd(site, lang), buildPersonJsonLd(site, lang)],
	};
}

/** About pages: ProfilePage whose main entity is the Person. */
export function buildProfilePageJsonLd(
	site: URL,
	lang?: string,
): Record<string, unknown> {
	const ja = isJapaneseLang(lang);
	return {
		"@context": "https://schema.org",
		"@type": "ProfilePage",
		"@id": new URL(ja ? "/ja/about/#profilepage" : "/about/#profilepage", site)
			.href,
		url: new URL(ja ? "/ja/about/" : "/about/", site).href,
		name:
			ja && profileConfig.nameJa ? profileConfig.nameJa : profileConfig.name,
		inLanguage: ja ? "ja" : siteConfig.lang.replace("_", "-"),
		isPartOf: { "@id": websiteId(site) },
		mainEntity: buildPersonJsonLd(site, lang),
	};
}

export interface BlogPostingInput {
	site: URL;
	/** Canonical article URL. */
	url: string;
	title: string;
	description?: string;
	tags?: string[];
	category?: string | null;
	published: Date;
	updated?: Date;
	/** Cover image path or absolute URL; empty means none. */
	image?: string;
	lang?: string;
}

export function buildBlogPostingJsonLd(
	input: BlogPostingInput,
): Record<string, unknown> {
	const { site } = input;
	const image = input.image?.trim()
		? new URL(input.image.trim(), site).href
		: undefined;
	return {
		"@context": "https://schema.org",
		"@type": "BlogPosting",
		"@id": `${input.url}#blogposting`,
		url: input.url,
		mainEntityOfPage: { "@type": "WebPage", "@id": input.url },
		headline: input.title,
		description: input.description || input.title,
		keywords: input.tags ?? [],
		articleSection: input.category?.trim() ? input.category.trim() : undefined,
		author: { "@id": personId(site) },
		publisher: { "@id": personId(site) },
		isPartOf: { "@id": websiteId(site) },
		datePublished: formatDateToYYYYMMDD(input.published),
		dateModified: formatDateToYYYYMMDD(input.updated ?? input.published),
		image,
		license: licenseConfig.enable ? licenseConfig.url : undefined,
		inLanguage: (input.lang ?? siteConfig.lang).replace("_", "-"),
	};
}
