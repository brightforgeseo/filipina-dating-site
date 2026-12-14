import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwind from '@astrojs/tailwind';
import { readFileSync } from 'node:fs';

// Terms and Privacy need the registered business details. They live in one
// file; until all three are filled in, every build says so.
const legalDetailsCheck = {
  name: 'filwest-legal-details-check',
  hooks: {
    'astro:build:start': ({ logger }) => {
      const details = JSON.parse(readFileSync(new URL('./src/config/legal.json', import.meta.url), 'utf8'));
      const missing = ['companyName', 'registeredAddress', 'governingLaw'].filter((k) => !String(details[k] ?? '').trim());
      if (missing.length) {
        logger.warn(`LEGAL DETAILS MISSING: ${missing.join(', ')}. Terms and Privacy are showing placeholders. Fill in src/config/legal.json before public launch.`);
      }
    },
  },
};

export default defineConfig({
  // Used for absolute URLs (og:image). Update if the domain changes.
  site: 'https://filipinawest.com',
  // Pages are served as /path/ (the host redirects /path to it), so links,
  // canonicals and the dev server all use that one form.
  trailingSlash: 'always',
  integrations: [
    react(),
    tailwind({ applyBaseStyles: false }),
    legalDetailsCheck,
  ],
});
