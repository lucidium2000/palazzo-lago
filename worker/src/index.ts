/**
 * No Tomorrow's optional AI reply brain: a Cloudflare Worker that holds the
 * Anthropic API key (a Worker secret) and answers the game's small "what do
 * they say?" requests. Setup: worker/README.md.
 */

import { handle, type Env } from './handler';
import { makeCallModel } from './model';

const callModel = makeCallModel();

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, env, callModel);
  },
};
