import { serviceToken } from "#lib/services/index.js";
import type { WatchParties } from "./parties.ts";

/** Server, process-wide: every running watch party, in memory. */
export const PARTIES = serviceToken<WatchParties>("WatchParties");
