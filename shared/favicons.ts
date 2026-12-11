import { z } from 'zod';

// Icons of the sites named in the ban history: off until an admin turns it on (the server then
// fetches each icon from the site itself)
export const faviconSettings = z.object({ enabled: z.boolean() });

// The icon as a data URI, null when none was found or the option is off
export const favicon = z.object({ domain: z.string(), dataUri: z.string().nullable() });
