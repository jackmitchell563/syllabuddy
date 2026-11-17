// Must be the first import of the worker. zod probes for eval when the first schema is built, which
// Chrome's extension CSP blocks and logs as an error on every worker start. This turns the probe off.
import * as z from 'zod';

z.config({ jitless: true });
