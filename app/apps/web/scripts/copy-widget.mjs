// Serves the built widget from the dashboard at /widget.js (and /widget/app.*.js, which it loads
// on demand), so sites embed it with a script tag. On Cloudflare the same files are also deployed
// as static assets, which answer first (deploy/cloudflare/wrangler.jsonc):
//   node copy-widget.mjs [target directory]
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const dist = fileURLToPath(
  new URL("../../../sdks/capture/dist/", import.meta.url)
)
const target = process.argv[2]
  ? resolve(process.argv[2])
  : fileURLToPath(new URL("../public/", import.meta.url))

if (!(existsSync(`${dist}widget.js`) && existsSync(`${dist}widget/app.js`))) {
  console.error("Widget bundle missing: build @crikket-io/capture first.")
  process.exit(1)
}
mkdirSync(target, { recursive: true })
rmSync(`${target}/widget`, { force: true, recursive: true })
cpSync(`${dist}widget.js`, `${target}/widget.js`)
cpSync(`${dist}widget`, `${target}/widget`, { recursive: true })
console.log(`Copied widget to ${target}`)
