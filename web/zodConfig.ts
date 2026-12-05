import { z } from 'zod';

// zod 4 probes `new Function('')` on first parse to decide whether it can JIT-compile
// object schemas. The probe is caught, but helmet's strict CSP (script-src 'self', no
// 'unsafe-eval') still reports it in the browser console. jitless skips the probe and
// the JIT: parsing stays correct, only slightly slower, which the web app never notices.
z.config({ jitless: true });
