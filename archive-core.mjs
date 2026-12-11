const enc = new TextEncoder();
const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function clearFile(name,key) {
  const response = await fetch(new URL('./media/'+encodeURIComponent(name),import.meta.url));
  if(!response.ok) throw Error('Soubor se nepodařilo načíst.');
  const b=new Uint8Array(await response.arrayBuffer());
  return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.subarray(0,12),additionalData:enc.encode(name)},key,b.subarray(12)));
}
export async function layout(key) {return JSON.parse(new TextDecoder().decode(await clearFile('complete-layout-film.bin',key)))}
export function archiveStream(plan,key) {
  let index=0,stopped=false;
  return new ReadableStream({async pull(controller){
    if(stopped)return;
    try {
      if(index===plan.items.length){controller.enqueue(decode(plan.tail));controller.close();stopped=true;return}
      const item=plan.items[index++];const bytes=await clearFile(item.file,key);
      if(stopped)return;if(bytes.byteLength!==item.n)throw Error('Chybí část souboru.');
      controller.enqueue(decode(item.header));controller.enqueue(bytes);
    } catch(e){if(!stopped)controller.error(e);stopped=true}
  },cancel(){stopped=true}});
}
