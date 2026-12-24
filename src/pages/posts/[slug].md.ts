import type { CollectionEntry } from "astro:content";
import { getSortedPosts } from "@utils/content-utils";
import { renderPostMarkdown } from "@utils/post-markdown";
import type { APIContext } from "astro";

export async function getStaticPaths(): Promise<
	{ params: { slug: string }; props: { entry: CollectionEntry<"posts"> } }[]
> {
	const blogEntries = await getSortedPosts();
	return blogEntries.map((entry) => ({
		params: { slug: entry.id },
		props: { entry },
	}));
}

export function GET({ props, site, url }: APIContext): Response {
	return renderPostMarkdown(props.entry, site ?? url);
}
