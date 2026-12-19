import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {extractFile} from '@electron/asar'
import {createHash} from 'node:crypto'
const asar = path.resolve(process.argv[2] || 'release/linux-unpacked/resources/app.asar')
const hash = b=>createHash('sha256').update(b).digest('hex')
for (const file of ['desktop.mjs','preload.cjs','sync.mjs','disk.mjs','dav.mjs','publish.mjs',...fs.readdirSync('dist').map(n=>'dist/'+n)]) {
  assert.equal(hash(extractFile(asar,file)),hash(fs.readFileSync(file)),file)
}
assert.equal(JSON.parse(extractFile(asar,'package.json').toString()).main,'desktop.mjs')
console.log('Desktop source and embedded assets match.')
