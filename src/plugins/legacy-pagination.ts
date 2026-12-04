import type { AstroIntegration } from "astro";

export function legacyPagination(): AstroIntegration {
	return {
		name: "legacy-pagination",
		hooks: {
			"astro:config:setup": ({ updateConfig }) => {
				updateConfig({
					redirects: {
						"/page2/": "/2/",
						"/page3/": "/3/",
						"/page4/": "/4/",
						"/page5/": "/5/",
					},
				});
			},
		},
	};
}
