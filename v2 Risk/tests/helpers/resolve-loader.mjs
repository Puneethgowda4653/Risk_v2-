// Lets Node's ESM loader import the client's extensionless relative specifiers
// (e.g. `./riskEngine`) exactly as Vite resolves them in the browser build.
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    try { return await next(spec, ctx); }
    catch (e) {
      if (e.code === 'ERR_MODULE_NOT_FOUND' && spec.startsWith('.') && !/\\.[a-z]+$/i.test(spec)) return next(spec + '.js', ctx);
      throw e;
    }
  }
`), import.meta.url);
