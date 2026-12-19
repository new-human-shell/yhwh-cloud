Build via make box-ui into dist/box/index.html with relative assets.
Desktop exposes window.cloud.request(method,args) => Promise<result>.
Android exposes window.AndroidCloud.request(JSON.stringify({id,method,args})), returns via window.cloudReply({id,result,error}).
All args are objects. Reject on error. Methods:
- boxes {} => {active:string,boxes:[{id,name,path}],global:string} (ensure default local box exists, global is merged settings text)
- create {name} or {pick:true} => {id,name,path} add new or pick existing
- select {box} => void persist active
- global {text} => void save global settings
Following methods always take box (id string) in args plus:
- list {} => [{path,size,mtime}] recursive regular files, exclude dot components, mtime numeric ms
- read {path} => base64 string
- write {path,data,expected?} data base64 => {path,size,mtime}, create parents. expected null=create only, object {size,mtime}=check before replace.
- remove {path,expected} => void move to local trash. check size,mtime.
- settings {} => string .yhwh/settings plain text (empty when absent)
- configure {text} => void write .yhwh/settings
- connection {} => null or {url,user} url is full https://host/dav/main/ (single root, trailing slash)
- connect {url,user,password} => void save per-box secret native, or {url:""} forget. allow loopback http.
- dav {method,path,headers,data?} => {status,etag,data} relative decoded path (empty for root, trailing slash for collections), encode segments natively; data is base64 both ways. No redirects. PROPFIND GET MKCOL PUT DELETE.
- open {url} => void open external https in browser

Large transfers pass a local path as upload, download or compare on dav.
Check expected before streaming an upload and before installing a download.
GET with download returns file metadata in result.file. GET with compare
returns result.equal. Neither returns the bytes to the renderer.
The boxes response also includes personal (unmerged global preferences)
and optional connect (a URL to prefill, never a request to start syncing).
Android's server action opens the separate website chooser. Desktop
connections can report temporary when no system keyring is available.
Await window.flushBox() before closing the desktop window.

Use snippets with a box ID to read a sorted list of {name,css} from
.obsidian/snippets and .yhwh/snippets. Omit the .css suffix from name.
The second directory overrides the first. Bypass ordinary file access only
for this method and the explicit settings methods. Never sync hidden paths.

Use the same WebView origin for the local editor and the Android sync job.
A Web Lock per box keeps the shared IndexedDB baseline and credentials
consistent. The local editor can read and save independently during a job.
