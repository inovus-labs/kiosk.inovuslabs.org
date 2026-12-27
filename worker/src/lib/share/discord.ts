import { env } from "cloudflare:workers";
import { sendEmbed } from "../discord";
import { excerpt, truncate, type GhostPost, type Platform } from "./platform";

const COLOR = 0xacd4ff;
const MAX_TITLE = 256;
const MAX_DESCRIPTION = 300;

interface Draft {
	embed: Record<string, unknown>;
}

export const discord: Platform<Draft> = {
	id: "discord",

	async prepare(post) {
		return { embed: buildEmbed(post) };
	},

	async publish(_post, { embed }) {
		// Ghost keeps the same address with /slack at the end, which takes a different format.
		return sendEmbed(env.DISCORD_WEBHOOK_URL.replace(/\/slack\/?$/, ""), embed);
	},
};

export function buildEmbed(post: GhostPost) {
	const authors = (post.authors ?? []).map((author) => author.name.trim()).filter(Boolean);
	return {
		color: COLOR,
		author: { name: "New on Inovus Blogs", url: new URL("/", post.url).href },
		title: truncate(post.title, MAX_TITLE),
		url: post.url,
		description: truncate(excerpt(post), MAX_DESCRIPTION) || undefined,
		image: post.feature_image ? { url: post.feature_image } : undefined,
		footer: authors.length ? { text: truncate(`By ${new Intl.ListFormat("en").format(authors)}`, 2048) } : undefined,
		timestamp: post.published_at ?? undefined,
	};
}
