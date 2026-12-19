// Optional end-to-end test against the real multi-user binary and a throwaway account.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import net from 'node:net'
import http from 'node:http'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {execFileSync,spawn} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {Disk} from '../disk.mjs'
import {Dav,syncBox} from '../dav.mjs'
const binary=process.env.YHWH_TEST_SERVER
test('Two boxes edit offline and reconnect through the actual account file service', {skip:!binary,timeout:50000},async t=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'cloud-integration-'))
  t.after(()=>fs.rm(home,{recursive:true,force:true}))
  const site=path.join(home,'server'),remote=path.join(site,'spaces/horeb')
  const username='writer',password=randomUUID()
  const env={...process.env,HOME:home,SB_UPDATE_CHECK:'0',YHWH_WEBDAV:'1',SB_SHELL_BACKEND:'disabled'}
  execFileSync(binary,['setup',site,'--admin',username+':'+password],{env,stdio:'pipe'})
  await fs.mkdir(remote,{recursive:true})
  await fs.writeFile(path.join(site,'server.json'),JSON.stringify({primaryUrl:'https://yhwhs.cloud'}))
  await fs.writeFile(path.join(site,'spaces.json'),JSON.stringify({horeb:{name:'Horeb',folder:'spaces/horeb',binding:{prefix:'/horeb'},access:'none',members:{writer:{role:'write'}}}}))
  const listener=net.createServer().listen(0,'127.0.0.1')
  await once(listener,'listening')
  const {port}=listener.address()
  listener.close()
  const child=spawn(binary,[site,'-L','127.0.0.1','-p',String(port)],{env,stdio:'ignore'})
  t.after(async()=>{if(child.exitCode===null){child.kill();await once(child,'exit')}})
  const proxy=http.createServer((req,res)=>{
    const up=http.request({hostname:'127.0.0.1',port,path:req.url,method:req.method,
      headers:{...req.headers,host:'yhwhs.cloud','x-forwarded-proto':'https'}},reply=>{
        res.writeHead(reply.statusCode,reply.headers)
        reply.pipe(res)
      })
    up.on('error',()=>res.writeHead(503).end())
    req.pipe(up)
  }).listen(0,'127.0.0.1')
  await once(proxy,'listening')
  t.after(()=>{proxy.close();proxy.closeAllConnections()})
  const account={username,password,url:'http://127.0.0.1:'+proxy.address().port+'/dav/'}
  for(let i=0;i<80;i++){
    const r=await fetch(account.url,{method:'PROPFIND'})
    await r.body?.cancel()
    if(r.status===401)break
    await sleep(120)
  }
  const folders=await new Dav(account).list()
  assert.ok(folders.some(e=>e.path==='horeb'&&e.folder))
  account.url+='horeb/'
  const [a,b]=['a','b'].map(s=>new Disk(path.join(home,s),path.join(home,'cache')))
  for(const d of [a,b])await fs.mkdir(d.root)
  const note='My folder/雲 + #.md'
  await a.write({path:note,text:'initial',local:null})
  await syncBox(a,account)
  await syncBox(b,account)
  assert.equal((await b.read({path:note})).text,'initial')
  const edit=async(d,text)=>d.write({path:note,text,local:(await d.read({path:note})).rev})
  await edit(a,'Laptop offline')
  await edit(b,'Phone offline')
  await syncBox(a,account)
  assert.equal(await fs.readFile(path.join(remote,note),'utf8'),'Laptop offline')
  assert.equal((await syncBox(b,account)).conflicts,1)
  await syncBox(b,account)
  await syncBox(a,account)
  const conflict=(await a.fastList()).find(f=>f.includes('conflict'))
  assert.equal((await a.read({path:conflict})).text,'Phone offline')
  assert.equal((await b.read({path:note})).text,'Laptop offline')
  await a.trash({path:note,local:(await a.read({path:note})).rev})
  await syncBox(a,account)
  await syncBox(b,account)
  assert.deepEqual(await b.fastList(),[conflict])
  assert.equal((await fs.readdir(path.join(b.root,'.trash'))).length,1)
})
