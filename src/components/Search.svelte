<script lang="ts">
export let lang = "";

import AriaKey from "@i18n/ariaKey";
import { ariaI18n } from "@i18n/ariaTranslation";
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import Icon from "@iconify/svelte";
import { createSearchSession } from "@utils/latest-search.mjs";
import { url } from "@utils/url-utils.ts";
import { onMount } from "svelte";
import type { SearchResult } from "@/global";

let keywordDesktop = "";
let keywordMobile = "";
let result: SearchResult[] = [];
let isSearching = false;
let searchBarEl: HTMLDivElement | null = null;
let searchSwitchEl: HTMLButtonElement | null = null;
let panelEl: HTMLDivElement | null = null;

const fakeResult: SearchResult[] = [
	{
		url: url("/"),
		meta: {
			title: "This Is a Fake Search Result",
		},
		excerpt:
			"Because the search cannot work in the <mark>dev</mark> environment.",
	},
	{
		url: url("/"),
		meta: {
			title: "If You Want to Test the Search",
		},
		excerpt: "Try running <mark>pnpm build && pnpm preview</mark> instead.",
	},
];

// Pagefind excerpts are HTML pulled from indexed page content. Keep only the
// <mark> highlight it emits (attributes stripped) and drop every other tag,
// so the {@html} below cannot be used for XSS. Doing this with a parser
// dependency added ~190 kB to the search bundle for one call.
const sanitizeExcerpt = (excerpt: string): string =>
	excerpt
		.replace(/<(?!\/?mark\b)[^>]*>/gi, "")
		.replace(/<mark\b[^>]*>/gi, "<mark>");

const session = createSearchSession<SearchResult>({
	isProd: import.meta.env.PROD,
	isDev: import.meta.env.DEV,
	devResults: fakeResult,
	getPagefind: () =>
		typeof window !== "undefined" ? window.pagefind : undefined,
	onResults: (searchResults) => {
		result = searchResults;
	},
	onSearching: (searching) => {
		isSearching = searching;
	},
	onError: (error) => {
		if (typeof error === "string") {
			console.error(error);
		} else {
			console.error("Search error:", error);
		}
	},
});

const togglePanel = () => {
	session.togglePanel();
};

onMount(() =>
	session.mount({
		doc: document,
		panel: panelEl,
		searchBar: searchBarEl,
		searchSwitch: searchSwitchEl,
	}),
);
</script>

<!-- search bar for desktop view -->
<div id="search-bar" bind:this={searchBarEl} class="hidden lg:flex transition-all items-center h-11 mr-2 rounded-lg
      bg-black/[0.04] hover:bg-black/[0.06] focus-within:bg-black/[0.06]
      dark:bg-white/5 dark:hover:bg-white/10 dark:focus-within:bg-white/10
">
    <Icon icon="material-symbols:search" class="absolute text-[1.25rem] pointer-events-none ml-3 transition my-auto text-black/30 dark:text-white/30"></Icon>
    <input placeholder="{i18n(I18nKey.search, lang)}" bind:value={keywordDesktop}
           on:input={(event) => session.handleInput(event.currentTarget.value, true)}
           on:focus={() => session.handleDesktopFocus()}
           class="transition-all pl-10 text-sm bg-transparent outline-0
         h-full w-40 active:w-60 focus:w-60 text-black/50 dark:text-white/50"
    >
</div>

<!-- toggle btn for phone/tablet view -->
<button on:click={togglePanel} bind:this={searchSwitchEl} aria-label={ariaI18n(AriaKey.searchPanel, lang)} id="search-switch"
        class="btn-plain scale-animation lg:!hidden rounded-lg w-11 h-11 active:scale-90">
    <Icon icon="material-symbols:search" class="text-[1.25rem]"></Icon>
</button>

<!-- search panel -->
<div id="search-panel" bind:this={panelEl} inert class="float-panel float-panel-closed search-panel absolute md:w-[30rem]
top-20 left-4 md:left-[unset] right-4 shadow-2xl rounded-2xl p-2">

    <!-- search bar inside panel for phone/tablet -->
    <div id="search-bar-inside" class="flex relative lg:hidden transition-all items-center h-11 rounded-xl
      bg-black/[0.04] hover:bg-black/[0.06] focus-within:bg-black/[0.06]
      dark:bg-white/5 dark:hover:bg-white/10 dark:focus-within:bg-white/10
  ">
        <Icon icon="material-symbols:search" class="absolute text-[1.25rem] pointer-events-none ml-3 transition my-auto text-black/30 dark:text-white/30"></Icon>
        <input placeholder={i18n(I18nKey.search, lang)} bind:value={keywordMobile}
               on:input={(event) => session.handleInput(event.currentTarget.value, false)}
               class="pl-10 absolute inset-0 text-sm bg-transparent outline-0
               focus:w-60 text-black/50 dark:text-white/50"
        >
    </div>

    <!-- search results -->
    {#each result as item}
        <a href={item.url}
           class="transition first-of-type:mt-2 lg:first-of-type:mt-0 group block
       rounded-xl text-lg px-3 py-2 hover:bg-[var(--btn-plain-bg-hover)] active:bg-[var(--btn-plain-bg-active)]">
            <div class="transition text-90 inline-flex font-bold group-hover:text-[var(--primary)]">
                {item.meta.title}<Icon icon="fa6-solid:chevron-right" class="transition text-[0.75rem] translate-x-1 my-auto text-[var(--primary)]"></Icon>
            </div>
            <div class="transition text-sm text-50">
                {@html sanitizeExcerpt(item.excerpt)}
            </div>
        </a>
    {/each}
</div>

<style>
  input:focus {
    outline: 0;
  }
  .search-panel {
    max-height: calc(100vh - 100px);
    overflow-y: auto;
  }
</style>
