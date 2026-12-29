/**
 * Writes extensions/index.json, the catalogue the launcher reads. Run it after
 * every change to an extension:
 *
 *   npm run extensions
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { checkEntry } = require('../src/extensions');

const root = path.join(__dirname, '..', 'extensions');

function catalogue() {
  const extensions = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const dir = path.join(root, d.name);
      const { files: _, ...about } = JSON.parse(fs.readFileSync(path.join(dir, 'extension.json'), 'utf8'));
      const files = {};
      for (const name of fs.readdirSync(dir).filter((f) => f !== 'extension.json').sort()) {
        const body = fs.readFileSync(path.join(dir, name));
        if (/\.(html|js|css|json|svg)$/.test(name) && body.includes('\r')) throw new Error(`${name} has Windows line endings, the repository has not`);
        files[name] = { sha256: crypto.createHash('sha256').update(body).digest('hex'), size: body.length };
      }
      return checkEntry({ id: d.name, ...about, files });
    });
  return `${JSON.stringify({ extensions }, null, 2)}\n`;
}

module.exports = { catalogue, root };
if (require.main === module) {
  fs.writeFileSync(path.join(root, 'index.json'), catalogue());
  console.log('extensions/index.json is up to date');
}
