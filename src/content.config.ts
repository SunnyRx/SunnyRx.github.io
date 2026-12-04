import { defineCollection } from "astro:content";
import type { CollectionConfig } from "astro/content/config";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const PLACEHOLDER_COVER = "/img/post-bg-gray.webp";

type PostSchemaOutput = {
	title: string;
	published: Date;
	updated?: Date;
	draft: boolean;
	description: string;
	image: string;
	tags: string[];
	category: string | null;
	lang: string;
	translationKey: string;
	prevTitle: string;
	prevSlug: string;
	nextTitle: string;
	nextSlug: string;
};

const postsCollection: CollectionConfig<z.ZodType<PostSchemaOutput>> =
	defineCollection({
		loader: glob({ pattern: "**/*.md", base: "./src/content/posts" }),
		schema: z.object({
			title: z.string(),
			published: z.date(),
			updated: z.date().optional(),
			draft: z.boolean().optional().default(false),
			description: z.string().optional().default(""),
			image: z
				.string()
				.optional()
				.default("")
				.transform((val) => (val === PLACEHOLDER_COVER ? "" : val)),
			tags: z.array(z.string()).optional().default([]),
			category: z.string().optional().nullable().default(""),
			lang: z.string().optional().default("zh_CN"),
			translationKey: z.string().optional().default(""),

			/* For internal use */
			prevTitle: z.string().default(""),
			prevSlug: z.string().default(""),
			nextTitle: z.string().default(""),
			nextSlug: z.string().default(""),
		}),
	});
const specCollection: CollectionConfig<z.ZodType<Record<string, never>>> =
	defineCollection({
		loader: glob({ pattern: "**/*.md", base: "./src/content/spec" }),
		schema: z.object({}),
	});
export const collections: {
	posts: typeof postsCollection;
	spec: typeof specCollection;
} = {
	posts: postsCollection,
	spec: specCollection,
};
