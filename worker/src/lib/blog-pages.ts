import { documentUri } from "./standard-site";

export const PUBLICATION_WELL_KNOWN = "/.well-known/site.standard.publication";

// Standard.site verification: post pages link to their own document; Bluesky's crawler reads this from the HTML, so
// it's added here rather than by script on the page. The publication link is in Ghost's site-wide code injection.
export async function linkToDocument(request: Request): Promise<Response> {
	const response = await fetch(request);
	const isPage = request.method === "GET" && response.status === 200;
	if (!isPage || !response.headers.get("Content-Type")?.includes("text/html")) return response;

	const path = new URL(request.url).pathname;
	let publishedAt: string | null = null;
	return new HTMLRewriter()
		.on('meta[property="article:published_time"]', {
			element(meta) {
				publishedAt = meta.getAttribute("content");
			},
		})
		.on("head", {
			element(head) {
				head.onEndTag((end) => {
					if (publishedAt) end.before(`<link rel="site.standard.document" href="${documentUri(publishedAt, path)}">`, { html: true });
				});
			},
		})
		.transform(response);
}
