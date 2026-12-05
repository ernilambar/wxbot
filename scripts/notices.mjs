// Regenerates THIRD_PARTY_NOTICES.md from the installed license files.
import { readFileSync, writeFileSync } from "node:fs"
const root = new URL("..", import.meta.url).pathname.replace(/\/$/, "")
const nm = `${root}/node_modules`
const pkg = (p) => JSON.parse(readFileSync(`${nm}/${p}/package.json`, "utf8"))
const entries = []
for (const name of ["tui", "smol-toml"]) {
    const j = pkg(name)
    entries.push({ title: `${name} ${j.version}`, license: j.license, text: readFileSync(`${nm}/${name}/LICENSE`, "utf8") })
}
const rt = "@scriptc/runtime-darwin-arm64"
const rj = pkg(rt)
const pack = JSON.parse(readFileSync(`${nm}/${rt}/runtime-pack.json`, "utf8"))
for (const l of pack.licenses) {
    const base = l.path.split("/").pop().replace(/\.txt$/, "")
    entries.push({ title: `${base} (scriptc runtime ${rj.version})`, license: l.license, text: readFileSync(`${nm}/${rt}/${l.path}`, "utf8") })
}
let out = "# Third-party notices\n\nThe wxbot binary includes the following third-party software. The scriptc runtime is linked into the executable by `scriptc build`; its components are listed as the runtime pack declares them.\n"
for (const e of entries) out += `\n## ${e.title}\n\nLicense: ${e.license}\n\n\`\`\`\`text\n${e.text.trimEnd()}\n\`\`\`\`\n`
writeFileSync(`${root}/THIRD_PARTY_NOTICES.md`, out)
