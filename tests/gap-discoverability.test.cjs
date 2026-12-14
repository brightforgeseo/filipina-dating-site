const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const html = route => fs.readFileSync(path.join(root, 'dist', route, 'index.html'), 'utf8');
test('public schema uses factual identity and preferred breadcrumb URLs without invented proof', () => {
  for (const route of ['', 'tl', 'pricing', 'guides', 'guides/first-video-call-tips']) {
    const body=html(route);
    const blocks=[...body.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(m=>JSON.parse(m[1]));
    assert.equal(blocks.length,1,route);
    const graph=blocks[0]['@graph'];
    assert.ok(graph.some(n=>n['@type']==='Organization' && n.name==='FilWest'));
    assert.ok(graph.some(n=>n['@type']==='WebSite' && n.url==='https://filipinawest.com/'));
    assert.doesNotMatch(JSON.stringify(graph), /aggregateRating|reviewCount|priceCurrency|datePublished|dateModified/);
    if (route==='guides/first-video-call-tips') {
      const article=graph.find(n=>n['@type']==='Article');
      assert.equal(article.headline,'First video call with a Filipina: timing, conversation and safety');
      assert.equal(article.mainEntityOfPage,'https://filipinawest.com/guides/first-video-call-tips/');
      assert.equal(graph.find(n=>n['@type']==='BreadcrumbList').itemListElement.length,3);
    }
  }
});
test('form and app utilities are noindexed but remain crawlable; sitemap excludes them', () => {
  for (const route of ['signup','login','tl/signup','tl/login','ceb/signup','ceb/login','search','admin','verify','app','app/messages']) {
    assert.match(html(route), /<meta\b[^>]*name="robots"[^>]*content="noindex(?:,\s*follow)?"/,route);
  }
  const sitemap=fs.readFileSync(path.join(root,'dist/sitemap.xml'),'utf8');
  assert.doesNotMatch(sitemap, /\/(?:signup|login|app|admin|verify|search)(?:<|\/|\")/);
  const robots=fs.readFileSync(path.join(root,'dist/robots.txt'),'utf8');
  assert.doesNotMatch(robots,/Disallow:\s*\/app/);
});
test('canonical is absolute, query-free and uses the served trailing-slash path per locale', () => {
  for (const [route, preferred] of [['','/'], ['guides','/guides/'], ['guides/red-flags-international-dating','/guides/red-flags-international-dating/'], ['tl','/tl/'], ['ceb/pricing','/ceb/pricing/']]) {
    const body=html(route);
    const tags=body.match(/<link\b[^>]*rel="canonical"[^>]*>/g)||[];
    assert.equal(tags.length,1,`one canonical on ${route}`);
    assert.ok(tags[0].includes(`href="https://filipinawest.com${preferred}"`),tags[0]);
  }
});
test("sitemap lists every indexable built page and nothing that is noindex", () => {
  const dist = path.join(root, "dist");
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : e.name === "index.html" ? [path.join(dir, e.name)] : []);
  const norm = p => p.replace(/\/+$/, "") || "/";
  const indexable = new Set(), hidden = new Set();
  for (const file of walk(dist)) {
    const route = norm("/" + path.relative(dist, path.dirname(file)).split(path.sep).join("/"));
    (/<meta\b[^>]*name="robots"[^>]*content="noindex/.test(fs.readFileSync(file, "utf8")) ? hidden : indexable).add(route);
  }
  const listed = new Set([...fs.readFileSync(path.join(dist, "sitemap.xml"), "utf8").matchAll(/<loc>https:\/\/filipinawest\.com([^<]*)<\/loc>/g)].map(m => norm(m[1])));
  assert.deepEqual([...indexable].filter(r => !listed.has(r)), [], "indexable pages missing from sitemap");
  assert.deepEqual([...listed].filter(r => !indexable.has(r)), [], "sitemap entries that are not indexable pages");
});

// The host serves every page at /path/ and redirects /path to it. Anything we
// publish (links, canonicals, hreflang, sitemap, schema) must use that form.
const pageFiles = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? pageFiles(path.join(dir, e.name)) : e.name.endsWith('.html') ? [path.join(dir, e.name)] : []);
const isPagePath = p => !/\.[a-z0-9]+$/i.test(p) && !p.startsWith('/_astro') && !p.startsWith('/.netlify');
test('no built page links to an address that would redirect', () => {
  const bad = [];
  for (const file of pageFiles(path.join(root, 'dist'))) {
    const body = fs.readFileSync(file, 'utf8');
    for (const m of body.matchAll(/\bhref="(\/[^"#?]*)([#?][^"]*)?"/g)) {
      if (isPagePath(m[1]) && !m[1].endsWith('/')) bad.push(`${path.relative(root, file)}: ${m[1]}`);
    }
    for (const m of body.matchAll(/https:\/\/filipinawest\.com(\/[^"#?<\\\s]*)/g)) {
      if (isPagePath(m[1]) && !m[1].endsWith('/')) bad.push(`${path.relative(root, file)}: ${m[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});
test('sitemap and hreflang addresses end in a slash', () => {
  const sitemap = fs.readFileSync(path.join(root, 'dist/sitemap.xml'), 'utf8');
  const urls = [...sitemap.matchAll(/https:\/\/filipinawest\.com[^<"]*/g)].map(m => m[0]);
  assert.ok(urls.length > 30);
  assert.deepEqual(urls.filter(u => !u.endsWith('/')), []);
  const alternates = [...html('pricing').matchAll(/<link rel="alternate" hreflang="[^"]+" href="([^"]+)"/g)].map(m => m[1]);
  assert.equal(alternates.length, 4);
  assert.deepEqual(alternates.filter(u => !u.endsWith('/')), []);
});
