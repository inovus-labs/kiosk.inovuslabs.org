// The blog's server is IPv6-only, so Ghost can't fetch IPv4-only pages such as github.com.

export const OEMBED_PATH = "/ghost/api/admin/oembed/";

const USER_AGENT = "Mozilla/5.0 (compatible; Ghost/5.0; +https://ghost.org/)";
const DEFAULT_ICON = "https://static.ghost.org/v5.0.0/images/link-icon.svg";
// Only <head> is parsed: whole pages can pass the 10 ms CPU limit.
const MAX_HEAD_BYTES = 256 * 1024;

export async function bookmarkFallback(request: Request): Promise<Response> {
	const response = await fetch(request);
	// Signed-out requests get 403, so only staff reach the fallback.
	if (request.method !== "GET" || response.status !== 422) return response;

	const params = new URL(request.url).searchParams;
	const type = params.get("type");
	const pasted = params.get("url")?.trim() ?? "";
	const target = httpUrl(pasted);
	if ((type && type !== "bookmark") || !target) return response;

	try {
		const metadata = await readPage(target);
		if (!metadata) return response;
		return Response.json(
			{ version: "1.0", type: "bookmark", url: pasted, metadata },
			{ headers: { "Cache-Control": "no-store, private" } },
		);
	} catch (error) {
		console.error(`[bookmark] ${target.href}:`, error);
		return response;
	}
}

type Icon = { rel: string; url: string; width: number; square: boolean };

async function readPage(target: URL) {
	// Not the incoming request: it carries the staff session cookie.
	const page = await fetch(target, {
		headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
		redirect: "follow",
		signal: AbortSignal.timeout(10_000),
	});
	// GitHub's 404 page for a private repo has a title too.
	if (!page.ok || !page.body || !page.headers.get("Content-Type")?.includes("text/html")) {
		await page.body?.cancel();
		return null;
	}

	const base = page.url || target.href;
	const meta = new Map<string, string>();
	const icons: Icon[] = [];
	let canonical: string | null = null;
	let title = "";
	let titleDone = false;

	await new HTMLRewriter()
		.on("meta", {
			element(el) {
				const key = (el.getAttribute("property") ?? el.getAttribute("name"))?.toLowerCase();
				const content = el.getAttribute("content");
				if (key && content && !meta.has(key)) meta.set(key, content);
			},
		})
		.on("link", {
			element(el) {
				const rel = el.getAttribute("rel")?.toLowerCase() ?? "";
				const url = absolute(el.getAttribute("href"), base);
				if (!url) return;
				if (rel === "canonical") canonical ??= url;
				if (!rel.includes("icon")) return;
				const [width, height] = (el.getAttribute("sizes") ?? "").split(/x/i).map(Number);
				icons.push({ rel, url, width: width || 0, square: !!width && width === height });
			},
		})
		.on("title", {
			element(el) {
				el.onEndTag(() => {
					titleDone = true;
				});
			},
			text(chunk) {
				if (!titleDone) title += chunk.text;
			},
		})
		.transform(new Response(await readHead(page.body)))
		.text();

	const first = (...keys: string[]) => keys.map((key) => clean(meta.get(key))).find(Boolean) ?? null;
	const cardTitle = first("og:title", "twitter:title") ?? clean(title);
	if (!cardTitle) return null;

	return {
		url: absolute(first("og:url", "twitter:url"), base) ?? canonical ?? base,
		title: cardTitle,
		description: first("og:description", "twitter:description", "description"),
		author: first("author", "article:author"),
		publisher: first("og:site_name", "application-name"),
		thumbnail: absolute(first("og:image", "og:image:url", "og:image:secure_url", "twitter:image", "twitter:image:src"), base),
		icon: pickIcon(icons) ?? DEFAULT_ICON,
	};
}

function pickIcon(icons: Icon[]): string | null {
	const standard = icons.filter((icon) => !/apple|mask-icon|fluid-icon/.test(icon.rel));
	const svg = standard.find((icon) => new URL(icon.url).pathname.endsWith(".svg"));
	if (svg) return svg.url;
	const biggest = [...standard].sort((a, b) => b.width - a.width);
	return (biggest.find((icon) => icon.square) ?? biggest[0])?.url ?? icons.find((icon) => icon.rel.includes("apple"))?.url ?? null;
}

async function readHead(body: ReadableStream<Uint8Array>): Promise<string> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let html = "";
	try {
		while (html.length < MAX_HEAD_BYTES) {
			const { done, value } = await reader.read();
			if (done) break;
			const from = Math.max(0, html.length - 6);
			html += decoder.decode(value, { stream: true });
			const end = html.slice(from).search(/<\/head>/i);
			if (end >= 0) return html.slice(0, from + end);
		}
		return html;
	} finally {
		await reader.cancel().catch(() => {});
	}
}

function httpUrl(value: string): URL | null {
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:" ? url : null;
	} catch {
		return null;
	}
}

function absolute(value: string | null | undefined, base: string): string | null {
	if (!value) return null;
	try {
		const url = new URL(decode(value), base);
		return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
	} catch {
		return null;
	}
}

function clean(value: string | null | undefined): string | null {
	return value ? decode(value).replace(/\s+/g, " ").trim() || null : null;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

// HTMLRewriter doesn't decode entities.
export function decode(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
		if (code[0] !== "#") return NAMED[code.toLowerCase()] ?? entity;
		const point = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
		return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
	});
}
