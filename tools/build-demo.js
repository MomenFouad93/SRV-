// Builds the browser-only demo into dist/ for GitHub Pages. Invented data only.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const root = path.resolve(import.meta.dirname, '..'), d = path.join(root, 'dist'); fs.rmSync(d, { recursive: true, force: true }); fs.cpSync(path.join(root, 'public'), d, { recursive: true });
for (const f of ['core', 'crypto', 'qr', 'xlsx', 'pptx', 'seed', 'starter']) fs.copyFileSync(path.join(root, 'core', f + '.js'), path.join(d, f + '.js'));
const p = path.join(d, 'index.html'), csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'";
fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('<html ', '<html data-demo="1" ').replace('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${csp}">`).replace('<title>SRV+ Next</title>', '<title>SRV+ Next demo</title>')); fs.writeFileSync(path.join(d, '.nojekyll'), '');
// The page compares this number every minute and loads the new version by itself.
const files = fs.readdirSync(d).filter(f => /\.(js|css|html|svg|png|webmanifest)$/.test(f)), h = crypto.createHash('sha1'); for (const f of files) h.update(fs.readFileSync(path.join(d, f))); const v = h.digest('hex').slice(0, 12);
fs.writeFileSync(path.join(d, 'app.js'), fs.readFileSync(path.join(d, 'app.js'), 'utf8').replace('__VER__', v)); fs.writeFileSync(path.join(d, 'version.json'), JSON.stringify({ v, files: ['./', ...files] })); console.log('Demo built in dist/');
