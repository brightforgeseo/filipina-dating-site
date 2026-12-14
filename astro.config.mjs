import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwind from '@astrojs/tailwind';

export default defineConfig({
  // Used for absolute URLs (og:image). Update if the domain changes.
  site: 'https://filipinawest.com',
  // Pages are served as /path/ (the host redirects /path to it), so links,
  // canonicals and the dev server all use that one form.
  trailingSlash: 'always',
  integrations: [
    react(),
    tailwind({ applyBaseStyles: false }),
  ],
});
