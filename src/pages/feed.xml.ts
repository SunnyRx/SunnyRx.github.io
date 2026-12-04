import { renderPostFeed } from "@utils/post-feed";
import type { APIContext } from "astro";

export function GET(context: APIContext): Promise<Response> {
	return renderPostFeed(context, "feed.xml");
}
