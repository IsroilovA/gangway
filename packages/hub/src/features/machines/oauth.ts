// The three things pi-env asks of a hub besides its link, at the addresses and in the words it knows from Radius
// (`pi-env/docs/agent.md`): to be enrolled with a code, to have its token renewed, and to be forgotten.
//
// It gets one secret, as every host here, and that is both of its tokens. So a renewal gives the same one again, and
// there is nothing to lose on the way.

import { type Checked, object, optional, PI_ENV_OWNER, text } from "@gangway/protocol";
import { type Answer, json, refusal } from "../../core/answer.ts";

export const ENROLLMENT = "urn:radius:params:oauth:grant-type:enrollment_code";

export const TokenForm = object({
	grant_type: text({ max: 100 }),
	code: optional(text({ max: 100 })),
	/** The id it gives itself, or has here already. */
	server_id: optional(text({ max: 100 })),
	name: optional(text({ max: 200 })),
	refresh_token: optional(text({ max: 100 })),
});
export type TokenForm = Checked<typeof TokenForm>;

export const RevokeForm = object({ token: text({ max: 100 }) });

/** It renews when this ends. Nothing depends on it: a machine that was removed is out at once. */
const TOKEN_SECONDS = 365 * 24 * 3600;

type Enrolled = { readonly id: string; readonly secret: string; readonly address: string };

export const tokens = ({ id, secret, address }: Enrolled): Answer =>
	json({
		access_token: secret,
		refresh_token: secret,
		token_type: "Bearer",
		expires_in: TOKEN_SECONDS,
		server_id: id,
		principal_id: PI_ENV_OWNER.id,
		organization_id: PI_ENV_OWNER.organization_id,
		// Never opened itself. pi-env makes the addresses of its dev servers from it.
		public_origin: address,
	});

/** pi-env's words: `invalid_grant` ends it, and with `server_id_claimed` it tries again under another id. */
export const refused = (why: "invalid_grant" | "server_id_claimed" | "unsupported_grant_type"): Answer =>
	refusal(400, why);
