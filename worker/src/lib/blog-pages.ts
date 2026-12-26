import { decode } from "./bookmark-cards";
import { documentUri, publicationUri } from "./standard-site";

export const PUBLICATION_WELL_KNOWN = "/.well-known/site.standard.publication";

const ASSETS_HOST = "blog-assets.inovuslabs.org";
const UNSPLASH_HOST = "images.unsplash.com";
// Both sides: a width cap alone leaves tall images over WhatsApp's limit.
const SHARE_MAX = 1200;

// The assets' resize rule uses format=auto, which hands link preview bots the original file. A PNG with an alpha
// channel can't become a JPEG there, so a big one reaches WhatsApp as is, and WhatsApp drops the thumbnail.
// Ghost asks Unsplash for 2,000 px, which can be over WhatsApp's limit too.
function shareImage(content: string | null): string | null {
	try {
		// HTMLRewriter hands over attribute values undecoded, and Ghost writes "=" in URLs as "&#x3D;".
		const url = new URL(decode(content ?? ""));
		if (url.hostname === UNSPLASH_HOST) {
			url.searchParams.set("w", String(SHARE_MAX));
			url.searchParams.set("h", String(SHARE_MAX));
			url.searchParams.set("fit", "max");
			url.searchParams.set("fm", "jpg");
			return url.href;
		}
		if (url.hostname !== ASSETS_HOST || url.pathname.startsWith("/cdn-cgi/")) return null;
		const options = `width=${SHARE_MAX},height=${SHARE_MAX},fit=scale-down,format=jpeg,quality=75,background=white`;
		return `https://${ASSETS_HOST}/cdn-cgi/image/${options}${url.pathname}`;
	} catch {
		return null;
	}
}

// Rounded down, as Cloudflare does.
function fitShareBox(width: number, height: number): [number, number] {
	const scale = Math.min(1, SHARE_MAX / width, SHARE_MAX / height);
	return scale > 0 ? [Math.floor(width * scale), Math.floor(height * scale)] : [width, height];
}

// Every page links to the standard.site publication, and post pages to their own document; Bluesky's crawler reads
// these from the HTML. Share images become JPEGs that fit in 1,200 × 1,200 px.
export async function rewriteBlogPage(request: Request): Promise<Response> {
	const response = await fetch(request);
	const isPage = request.method === "GET" && response.status === 200;
	if (!isPage || !response.headers.get("Content-Type")?.includes("text/html")) return response;

	const path = new URL(request.url).pathname;
	let publishedAt: string | null = null;
	let resized = false;
	let width: number | null = null;
	const toJpeg = {
		element(meta: Element) {
			const src = shareImage(meta.getAttribute("content"));
			if (!src) return;
			meta.setAttribute("content", src);
			resized = true;
		},
	};
	const sizeTags = (w: number, h?: number) =>
		`<meta property="og:image:width" content="${w}">` + (h === undefined ? "" : `<meta property="og:image:height" content="${h}">`);
	return new HTMLRewriter()
		.on('meta[property="article:published_time"]', {
			element(meta) {
				publishedAt = meta.getAttribute("content");
			},
		})
		.on('meta[property="og:image"]', toJpeg)
		.on('meta[name="twitter:image"]', toJpeg)
		// Ghost writes the width first; it's held back until the height arrives, since the new size needs both.
		.on('meta[property="og:image:width"]', {
			element(meta) {
				const value = Number(meta.getAttribute("content"));
				if (!resized || !(value > 0)) return;
				width = value;
				meta.remove();
			},
		})
		.on('meta[property="og:image:height"]', {
			element(meta) {
				const height = Number(meta.getAttribute("content"));
				if (width === null || !(height > 0)) return;
				meta.replace(sizeTags(...fitShareBox(width, height)), { html: true });
				width = null;
			},
		})
		.on("head", {
			element(head) {
				head.onEndTag((end) => {
					let links = `<link rel="site.standard.publication" href="${publicationUri}">`;
					if (publishedAt) links += `<link rel="site.standard.document" href="${documentUri(publishedAt, path)}">`;
					if (width !== null) links += sizeTags(width);
					end.before(links, { html: true });
				});
			},
		})
		.transform(response);
}
