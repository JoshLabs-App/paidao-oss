// pd.joshlabs.app: the website is static files (dist/); only /api/* runs code (see wrangler.jsonc).
import { api } from './api.js';
export { Quota } from './api.js';
export default {
  fetch: (req, env) => (new URL(req.url).pathname.startsWith('/api/') ? api(req, env) : env.ASSETS.fetch(req)),
};
