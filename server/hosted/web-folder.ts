import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * cPanel can put the folder of a new address inside public_html. Then the rules of the main website count there too.
 * Those of WordPress and most others send every request for something that is not a file to their index.php, so all of
 * this app except its first page would be lost. One line in the folder of the app's own address keeps them out.
 */
const KEEP_OUT = `# Nightpost: rules of websites in the folders above are not meant for this address
<IfModule mod_rewrite.c>
  RewriteEngine Off
</IfModule>

`

// Such files can hold any bytes. As latin1 they all come back unchanged.
const read = (file: string) => {
  try {
    return fs.readFileSync(file, 'latin1')
  } catch {
    return ''
  }
}
const real = (file: string) => {
  try {
    return fs.realpathSync(file)
  } catch {
    return null
  }
}
const folders = (parent: string) => {
  try {
    return fs.readdirSync(parent, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? [path.join(parent, entry.name)] : []))
  } catch {
    return []
  }
}

/** The .htaccess files that lead to this app. "Setup Node.js App" keeps a list of those it wrote; the usual places are looked at too. */
function leadingHere(root: string, home: string): string[] {
  const listed = [...read(path.join(home, '.cl.selector/htaccess_cache')).matchAll(/^\s*htaccess_list\s*[=:]\s*(.+)$/gm)].flatMap((m) => m[1]!.split(',').map((file) => file.trim()))
  const usual = [...folders(home), ...folders(path.join(home, 'public_html'))].map((folder) => path.join(folder, '.htaccess'))
  return [...new Set([...listed, ...usual])].filter((file) => {
    const app = /^\s*PassengerAppRoot\s+"?([^"\r\n]+?)"?\s*$/im.exec(read(file))?.[1]
    return app !== undefined && real(app) === real(root)
  })
}

export function keepOutOtherRules(root: string, home = os.homedir()): void {
  for (const file of leadingHere(root, home)) {
    const text = read(file)
    if (/^\s*RewriteEngine\b/im.test(text)) continue
    const above = path.dirname(path.dirname(file))
    if (real(above) === real(home) && !/^\s*RewriteEngine\s+on\b/im.test(read(path.join(home, '.htaccess')))) continue
    // Written beside it first: on a full disk the old file has to stay whole, because it is what starts this app.
    const next = `${file}.next`
    try {
      fs.writeFileSync(next, KEEP_OUT + text, { encoding: 'latin1', mode: fs.statSync(file).mode & 0o777 })
      fs.renameSync(next, file)
    } catch (error) {
      console.error(`The rules of other websites could not be kept out in ${file}:`, error)
      fs.rm(next, () => {})
    }
  }
}
