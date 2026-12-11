const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const publicDir = path.join(root, 'public');
const distDir = path.join(root, 'dist');
const indexPath = path.join(distDir, 'index.html');

if (!fs.existsSync(distDir)) {
  console.error('dist/ does not exist. Run expo export --platform web first.');
  process.exit(1);
}

// 1. Copy all static public assets (manifest, high-res icons, privacy/terms pages) into dist/
if (fs.existsSync(publicDir)) {
  for (const entry of fs.readdirSync(publicDir)) {
    const src = path.join(publicDir, entry);
    const dest = path.join(distDir, entry);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, dest);
    }
  }
}

// 2. Inject crisp PWA & Apple Home Screen icon tags into dist/index.html
if (fs.existsSync(indexPath)) {
  let html = fs.readFileSync(indexPath, 'utf8');
  const pwaTags = [
    '<meta name="theme-color" content="#FBF8F3" />',
    '<meta name="mobile-web-app-capable" content="yes" />',
    '<meta name="apple-mobile-web-app-capable" content="yes" />',
    '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
    '<meta name="apple-mobile-web-app-title" content="RoamSplit" />',
    '<link rel="manifest" href="/manifest.json" />',
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />',
    '<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />',
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />',
    '<script>window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };</script>',
    '<script defer src="/_vercel/insights/script.js"></script>',
  ].join('\n    ');

  if (!html.includes('apple-touch-icon.png')) {
    html = html.replace('</head>', `    ${pwaTags}\n  </head>`);
    fs.writeFileSync(indexPath, html, 'utf8');
  }
}

console.log('post-export-web: copied public/ assets and injected high-res PWA & Apple touch icons.');
