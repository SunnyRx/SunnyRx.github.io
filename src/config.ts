import type {
	ExpressiveCodeConfig,
	LicenseConfig,
	NavBarConfig,
	ProfileConfig,
	SiteConfig,
} from "./types/config";
import { LinkPreset } from "./types/config";

export const siteConfig: SiteConfig = {
	title: "Weekend",
	subtitle: "游戏、创作与生活记录",
	subtitleJa: "日々の思考とものづくりの記録",
	lang: "zh_CN",
	themeColor: {
		hue: 205,
		fixed: false,
	},
	banner: {
		enable: true,
		src: "/img/home-bg.webp",
		position: "center",
		credit: {
			enable: false,
			text: "",
			url: "",
		},
	},
	toc: {
		enable: true,
		depth: 2,
	},
	favicon: [
		{
			src: "/img/favicon.ico",
		},
	],
};

export const navBarConfig: NavBarConfig = {
	links: [
		LinkPreset.Home,
		LinkPreset.Archive,
		{
			name: "作品",
			nameJa: "作品",
			url: "/works/",
			urlJa: "/ja/works/",
		},
		{
			name: "工具",
			nameJa: "ツール",
			url: "/tools/",
			urlJa: "/ja/tools/",
		},
		LinkPreset.About,
		],
};

export const profileConfig: ProfileConfig = {
	avatar: "/img/avatar-rx.webp",
	name: "热心人士 (SunnyRx)",
	nameJa: "熱心 (SunnyRx)",
	bio: "热爱生活和追梦的魔法师。傻傻的，就是想做自己想做的事情。",
	bioJa:
		"暮らしを愛し、夢を追う魔法使い。ちょっと抜けてるけど、ただ自分のやりたいことをやりたいだけ。",
	links: [
		{
			name: "X",
			icon: "fa6-brands:x-twitter",
			url: "https://x.com/SunnyRx",
		},
		{
			name: "Bluesky",
			icon: "fa6-brands:bluesky",
			url: "https://bsky.app/profile/sunnyrx.com",
		},
		{
			name: "Bilibili",
			icon: "fa6-brands:bilibili",
			url: "https://space.bilibili.com/11865",
		},
		{
			name: "itch.io",
			icon: "fa6-brands:itch-io",
			url: "https://sunnyrx.itch.io/",
		},
		{
			name: "Steam",
			icon: "fa6-brands:steam",
			url: "https://steamcommunity.com/id/SunnyRx/",
		},
		{
			name: "GitHub",
			icon: "fa6-brands:github",
			url: "https://github.com/SunnyRx",
		},
	],
};

export const licenseConfig: LicenseConfig = {
	enable: true,
	name: "CC BY-NC-ND 4.0",
	url: "https://creativecommons.org/licenses/by-nc-nd/4.0/",
};

export const baiduAnalyticsId: string = "81f5525033c6774262ce60bfdf938b0e";

export const expressiveCodeConfig: ExpressiveCodeConfig = {
	theme: "github-dark",
};
