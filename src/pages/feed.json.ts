import { renderJsonFeed } from "@utils/post-feed";
import type { APIContext } from "astro";

export function GET(context: APIContext): Promise<Response> {
	return renderJsonFeed(context);
}
