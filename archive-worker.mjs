import { layout,archiveStream } from './archive-core.mjs?v=5';
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
const queue=new Map(),base=new URL(self.registration.scope);
self.addEventListener('message',event=>{
  if(event.data?.type!=='prepare-zip'||!event.ports[0]||!event.source?.url)return;
  const src=new URL(event.source.url);if(src.origin!==base.origin||!src.pathname.startsWith(base.pathname))return;
  event.waitUntil((async()=>{try {
    for(const [id,v] of queue)if(v.until<Date.now())queue.delete(id);
    const key=event.data.key,p=await layout(key),id=crypto.randomUUID();
    queue.set(id,{key,p,until:Date.now()+180000});event.ports[0].postMessage({url:new URL('download-v2/'+id+'/'+p.name,base).href,name:p.name});
  }catch{event.ports[0].postMessage({error:true})}})());
});
self.addEventListener('fetch',event=>{
 const u=new URL(event.request.url),prefix=base.pathname+'download-v2/';if(u.origin!==base.origin||!u.pathname.startsWith(prefix))return;
 const [id,name]=u.pathname.slice(prefix.length).split('/'),r=queue.get(id);
 if(!r||r.until<Date.now()||r.p.name!==name){event.respondWith(new Response('Otevřete stahování znovu z galerie.',{status:404}));return}
 queue.delete(id);event.respondWith(new Response(archiveStream(r.p,r.key),{headers:{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="'+name+'"','Content-Length':String(r.p.size),'Cache-Control':'no-store'}}));
});
