import { createHash, randomBytes } from "node:crypto";

/** A new secret: 32 random bytes, safe in an address and a header. */
export const newSecret = (): string => randomBytes(32).toString("base64url");

/** What is kept of a secret. Enough for a random one: there is nothing to guess. */
export const hashOf = (secret: string): string => createHash("sha256").update(secret).digest("hex");
