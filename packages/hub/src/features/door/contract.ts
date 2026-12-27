// The page that asks someone how to join, and where its two answers lead.

import { signInPage } from "../../core/contract.ts";

/** With the query the address sent them to the hub with: it says where they come from, and what they want there. */
export const JOIN_PAGE = "/join";

export const OPEN_PATH = "/open";

/** In that query: they join without an email. */
export const ALONE = "alone";

export const aloneAt = (query: string): string => `${OPEN_PATH}${query}&${ALONE}`;
export const byEmailAt = (query: string): string => signInPage(`${OPEN_PATH}${query}`);
