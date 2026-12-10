import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {gzipSync} from 'node:zlib'
import {desktopApplicationSources} from '../tools/package-files.mjs'

test('the Windows application projection excludes the independent market UI and author builder',()=>{
  const host=['package.json','host/renderer/market-guest.mjs','host/renderer/market-panel.mjs',
    'plugins/sdk/author-runtime.mjs','plugins/marketplace/source.json']
  assert.deepEqual(desktopApplicationSources([...host,'plugins/marketplace/build.mjs',
    'plugins/marketplace/ui/market-view.mjs','plugins/marketplace/ui/market.css',
    'plugins/conversation/index.mjs','plugins/sessions/index.mjs',
    'host/renderer/market-view.mjs','host/renderer/market.css','']),host)
})

test('the first-party shell stays within the initial JS budget and defers the market',async t=>{
  const htmlUrl=new URL('../host/renderer/index.html',import.meta.url)
  const html=await readFile(htmlUrl,'utf8')
  assert.equal(existsSync(new URL('./market-view.mjs',htmlUrl)),false,'host/renderer must contain zero built-in market UI script')
  assert.equal(existsSync(new URL('./market.css',htmlUrl)),false,'host/renderer must contain zero built-in market stylesheet')
  assert.doesNotMatch(html,/id="market"/,'minimal core HTML must not hardcode a built-in market button')
  const roots=[...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(match=>new URL(match[1],htmlUrl))
  assert.ok(roots.length,'the desktop start document must have a renderer entry')
  const visited=new Set()
  let bytes=0
  async function visit(url){
    assert.equal(url.protocol,'file:')
    if(visited.has(url.href))return
    visited.add(url.href)
    const source=await readFile(url,'utf8')
    bytes+=gzipSync(source).byteLength
    for(const match of source.matchAll(/^\s*(?:import|export)\s+(?:[^'";]*?\bfrom\s+)?['"]([^'"]+)['"]/gm)){
      await visit(new URL(match[1],url))
    }
  }
  for(const root of roots)await visit(root)
  assert.ok(!visited.has(new URL('../../plugins/marketplace/ui/market-view.mjs',htmlUrl).href),'standalone market plugin UI must load only when installed')
  assert.doesNotMatch(html,/href="market\.css"/)
  assert.ok(bytes<=350*1024,`${bytes} compressed renderer bytes exceed the 350 KiB limit`)
  t.diagnostic(`${visited.size} initial modules, ${bytes} bytes gzip`)
})
