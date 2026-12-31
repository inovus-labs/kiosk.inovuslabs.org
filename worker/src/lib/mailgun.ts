// The blog's server is IPv6-only and Mailgun's API is IPv4-only.

export const MAILGUN_PREFIX = "/v3/";

// Everything Ghost calls. Anything else stays closed.
const ALLOWED: [method: string, path: RegExp][] = [
	["POST", /^messages$/],
	["GET", /^events(\/[^/]+)?$/],
	["DELETE", /^(bounces|complaints|unsubscribes)\/[^/]+$/],
];

export async function proxyMailgun(request: Request, target: string, domain: string): Promise<Response> {
	const url = new URL(request.url);
	const base = `${MAILGUN_PREFIX}${domain}/`;
	const path = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : "";
	if (!ALLOWED.some(([method, pattern]) => method === request.method && pattern.test(path))) {
		return new Response("Not found", { status: 404 });
	}
	if (!request.headers.has("Authorization")) return new Response("Unauthorized", { status: 401 });

	const headers = new Headers();
	for (const name of ["Authorization", "Content-Type", "Accept", "User-Agent"]) {
		const value = request.headers.get(name);
		if (value) headers.set(name, value);
	}

	// Never retried here: a second try could send the newsletter twice.
	return fetch(new URL(url.pathname + url.search, target), {
		method: request.method,
		headers,
		body: request.body,
		redirect: "manual",
	});
}
