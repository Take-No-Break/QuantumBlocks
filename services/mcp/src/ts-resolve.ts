/**
 * Lets plain Node (type stripping, no build step) load `@quantumblocks/core`.
 *
 * Core is TypeScript source whose relative imports use `.js` specifiers (`./glyph.js`), as
 * TypeScript's bundler resolution expects. Node's type stripping does not map those to `.ts`
 * files, so this synchronous resolve hook retries a failed relative `.js` import from a `.ts`
 * file with the `.ts` extension. Nothing else is changed. It must be registered before the first
 * (dynamic) import of core: static imports are resolved before any module code runs.
 */

import { registerHooks } from "node:module";

let registered = false;

export function registerTsResolve(): void {
  if (registered) return;
  registered = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        const fromTs = context.parentURL?.endsWith(".ts") === true;
        const relativeJs = (specifier.startsWith("./") || specifier.startsWith("../")) && specifier.endsWith(".js");
        if (!fromTs || !relativeJs || (error as { code?: unknown }).code !== "ERR_MODULE_NOT_FOUND") throw error;
        return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
      }
    },
  });
}
