import {layout,archiveStream} from './archive-core.mjs?v=5';
const el = id => document.getElementById(id);
const config = window.galleryConfig;
const api = config.api;
document.title = config.title + ' · Klientská galerie';

const encoder = new TextEncoder();
const secret = new URLSearchParams(location.hash.slice(1)).get('k') || '';
const cache = new Map();
const thumbnails = new Map();
const groups = {sreality:'Výběr pro Sreality',dalsi:'Další fotografie',grafika:'Grafika',vizualizace:'Vizualizace'};
const tips = {sreality:'Navržené pořadí inzerátu. První fotografie je titulní.',dalsi:'Další záběry k dispozici. Pokud chcete některý zařadit do inzerátu, napište to k fotce.',grafika:'Zákresy pozemku, technické vybavení, označení domu a formát pro Pinterest.',vizualizace:'Návrhy zařízení podkroví a pohled na exteriér domu.'};
const inSection = () => manifest.photos.filter(x => x.section === active.section);
let comparing=false; const priorByGroup={};
const stateNames = { new: 'Přijato', done: 'Hotovo', question: 'K upřesnění', approved: 'Schváleno' };
const draftKey = 'foto-upravy:' + config.slug + ':' + location.pathname + ':draft';
let mediaKey, token, manifest, active, version, pendingId;
let draftPoints = [], highlighted = null, selecting = false, loading = false, sending = false;
let records = [], notesReady = false, notesError = false, notesRequest = 0, refreshing = false;
let drafts = {};

const latest = entry => entry.versions.at(-1)?.revision ?? 0;
const versionName = number => number === 0 ? 'Před první úpravou' : 'Verze ' + number;
const canCompare=()=>active && (version>=2 || (active.compare && version===1));
const slideKey = (id, number) => id + '@' + number;
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const approved = (id, number) => records.some(note => note.photo === id && note.revision === number && note.state === 'approved');

function message(text, error = false) {
  el('notice').classList.toggle('error', error);
  el('notice').textContent = text;
}

async function photo(file) {
  if (!cache.has(file)) {
    const request = (async () => {
      const linksFile = file.startsWith('client-links-');
      const response = await fetch('media/' + encodeURIComponent(file) + (linksFile ? '?v=3' : ''), linksFile ? { cache: 'no-cache' } : undefined);
      if (!response.ok) throw Error('Soubor se nepodařilo načíst.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: encoder.encode(file) }, mediaKey, bytes.subarray(12));
      return URL.createObjectURL(new Blob([clear], { type: file.endsWith('.zip.bin') ? 'application/zip' : file.endsWith('.pdf.bin') ? 'application/pdf' : file.startsWith('client-links-') ? 'application/json' : 'image/jpeg' }));
    })();
    cache.set(file, request);
    request.catch(() => cache.delete(file));
  }
  return cache.get(file);
}

async function notesAPI(body) {
  const headers = { Authorization: 'Bearer ' + token };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(api, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error('Připomínky se nepodařilo spojit se studiem.');
  return response.json();
}

function split(value) {
  const position = Math.max(0, Math.min(100, Math.round(value)));
  el('figure').style.setProperty('--split', position + '%');
  el('split').value = position;
  el('split').setAttribute('aria-valuetext', position + ' procent původní fotografie');
  el('leftTag').hidden = !comparing || version === 0 || position < 8;
  el('rightTag').hidden = !comparing || version === 0 || position > 92;
}

function compareView(enabled) {
  comparing=Boolean(enabled && canCompare());
  el('compare').hidden= !canCompare();
  el('compare').textContent=comparing?'Zavřít porovnání':version>=2?'Porovnat V1 a V2':'Porovnat před a po';
  el('compare').setAttribute('aria-pressed',String(comparing));
  el('before').hidden=el('split').hidden=el('divider').hidden=!comparing;
  el('compare-help').textContent=comparing?'Posuňte dělicí čáru.':version===0?'Náhled před úpravou.':active.section==='sreality'?'JPG pro inzerát · 1440 × 1080':'';
  el('leftTag').textContent=version>=2?'V1':'Před';el('rightTag').textContent=version>=2?'V2':'Po';split(comparing?50:0);
}
el('compare').onclick=()=>compareView(!comparing);
function relative(event) {
  const rect = el('figure').getBoundingClientRect();
  const norm = (value, size) => Math.max(0, Math.min(1000, Math.round(1000 * value / size)));
  return { x: norm(event.clientX - rect.left, rect.width), y: norm(event.clientY - rect.top, rect.height) };
}

el('split').addEventListener('input', event => split(event.target.value));
el('split').addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  event.preventDefault();
  event.currentTarget.focus({ preventScroll: true });
  event.currentTarget.setPointerCapture(event.pointerId);
  split(relative(event).x / 10);
});
el('split').addEventListener('pointermove', event => {
  if (event.currentTarget.hasPointerCapture(event.pointerId)) split(relative(event).x / 10);
});

function saveDraft() {
  if (!active) return;
  const text = el('text').value;
  const key = slideKey(active.id, version);
  if (text || draftPoints.length) drafts[key] = { text, points: draftPoints, id: pendingId };
  else delete drafts[key];
  try { localStorage.setItem(draftKey, JSON.stringify(drafts)); } catch {}
}

function numberedPoints(revision = version) {
  return records.filter(note => note.photo === active.id && note.revision === revision && note.point)
    .sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
}

function drawPoints() {
  const saved = numberedPoints();
  const points = [...saved, ...draftPoints];
  el('markers').replaceChildren(...points.map((entry, index) => {
    const marker = document.createElement('span');
    marker.className = 'marker';
    marker.classList.toggle('saved', index < saved.length);
    marker.classList.toggle('selected', entry.id === highlighted);
    marker.style.left = entry.point.x / 10 + '%';
    marker.style.top = entry.point.y / 10 + '%';
    marker.textContent = index + 1;
    return marker;
  }));
}

function updatePointLabels() {
  const offset = numberedPoints().length;
  for (const [index, badge] of Array.from(el('point-drafts').querySelectorAll('.point-badge')).entries()) {
    badge.textContent = offset + index + 1;
  }
  el('submit-label').textContent = draftPoints.length + Number(Boolean(el('text').value.trim())) > 1
    ? 'Odeslat připomínky' : 'Odeslat připomínku';
  drawPoints();
}

function renderPointDrafts(focusId) {
  const fields = draftPoints.map((entry, index) => {
    const item = document.createElement('section');
    item.className = 'point-draft';
    const header = document.createElement('header');
    const label = document.createElement('label');
    const badge = document.createElement('span');
    badge.className = 'point-badge';
    label.append('Bod ', badge);
    const field = document.createElement('textarea');
    field.id = 'point-text-' + index;
    field.rows = 2;
    field.maxLength = 1600;
    field.placeholder = 'Co na tomto místě upravit?';
    field.value = entry.text;
    label.htmlFor = field.id;
    field.addEventListener('focus', () => { highlighted = entry.id; drawPoints(); });
    field.addEventListener('input', () => {
      if (entry.attempted) {
        entry.id = crypto.randomUUID();
        entry.attempted = false;
        highlighted = entry.id;
        drawPoints();
      }
      entry.text = field.value;
      saveDraft();
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.textContent = 'Odebrat bod';
    remove.onclick = () => {
      draftPoints = draftPoints.filter(draft => draft !== entry);
      highlighted = null;
      saveDraft();
      renderPointDrafts();
      el('point').focus();
    };
    header.append(label, remove);
    item.append(header, field);
    return item;
  });
  el('point-drafts').replaceChildren(...fields);
  updatePointLabels();
  syncControls();
  if (focusId) {
    const i = draftPoints.findIndex(entry => entry.id === focusId);
    el('point-text-' + i)?.focus();
  }
}

function selectionMode(enabled) {
  selecting = enabled;
  el('point').setAttribute('aria-pressed', String(enabled));
  el('point-label').textContent = enabled ? 'Klikněte do fotky · Zrušit' : 'Přidat bod do fotky';
  el('pick').hidden = !enabled;
  el('split').disabled = enabled;
}

function pick(point) {
  const id = crypto.randomUUID();
  draftPoints.push({ id, point, text: '' });
  highlighted = id;
  selectionMode(false);
  saveDraft();
  renderPointDrafts(id);
}

el('point').addEventListener('click', () => {
  selectionMode(!selecting);
  if (selecting) {
    el('figure').scrollIntoView({ block: 'nearest' });
    el('pick').focus({ preventScroll: true });
  }
});
el('pick').addEventListener('click', event => pick(event.detail ? relative(event) : { x: 500, y: 500 }));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && selecting) {
    selectionMode(false);
    el('point').focus();
  }
});
el('text').addEventListener('input', () => { pendingId = null; saveDraft(); updatePointLabels(); });

function row(note) {
  const item = document.createElement('article');
  item.className = 'note';
  const body = document.createElement('p');
  body.textContent = note.text;
  body.classList.toggle('approved', note.state === 'approved');
  const info = document.createElement('small');
  const stamp = new Date(note.created).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
  info.textContent = (stateNames[note.state] || 'Přijato') + ' · ' + versionName(note.version ?? note.revision) + ' · ' + stamp;
  item.append(body, info);
  if (note.point) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'text-action';
    const number = numberedPoints(note.revision).findIndex(entry => entry.id === note.id) + 1;
    button.textContent = 'Ukázat bod ' + number;
    button.onclick = async () => {
      if (await showSlide(active, note.revision)) {
        highlighted = note.id;
        drawPoints();
        el('figure').scrollIntoView({ block: 'nearest' });
      }
    };
    item.append(button);
  }
  if (note.answer) {
    const answer = document.createElement('p');
    answer.className = 'answer';
    answer.textContent = 'Studio · ' + note.answer;
    item.append(answer);
  }
  return item;
}

function syncControls() {
  if (!active) return;
  const locked = loading || sending;
  const accepted = approved(active.id, version);
  for(const tab of document.querySelectorAll('.section-tab')) tab.disabled=locked;
  el('accept-set').disabled=locked||!notesReady||manifest.photos.filter(x=>x.section==='sreality').every(x=>approved(x.id,latest(x)));
  el('previous').disabled = locked || inSection()[0].id === active.id;
  el('next').disabled = locked || inSection().at(-1).id === active.id;
  for (const id of ['submit', 'text', 'point', 'versions', 'unapprove']) el(id).disabled = locked;
  for (const field of el('point-drafts').querySelectorAll('textarea, button')) field.disabled = locked;
  el('approve').disabled = locked || !notesReady || accepted;
  el('approve').setAttribute('aria-pressed', String(accepted));
  el('approve-label').textContent = accepted ? 'OK · Schváleno' : 'OK · Schválit fotku';
  el('unapprove').hidden = !accepted || !notesReady;
}

function showRecords() {
  if (!active) return;
  const notes = records.filter(note => note.photo === active.id);
  if (notes.length) {
    el('notes').replaceChildren(...notes.map(row));
  } else {
    const blank = document.createElement('p');
    blank.textContent = notesReady ? 'Zatím tu žádné nejsou.' : notesError ? 'Přehled se nepodařilo načíst.' : 'Načítám…';
    el('notes').replaceChildren(blank);
  }
  let total = 0;
  for (const entry of manifest.photos) {
    const { button, mark } = thumbnails.get(entry.id);
    const accepted = approved(entry.id, latest(entry));
    mark.hidden = !accepted;
    if (entry.section === active.section) total += Number(accepted);
    button.setAttribute('aria-label', entry.title + ' · ' + entry.id + (accepted ? ' · schváleno' : ''));
  }
  el('progress').hidden = !notesReady;
  el('progress').textContent = groups[active.section] + ' · ' + total + ' z ' + inSection().length + ' schváleno';
  el('retry').hidden = !notesError;
  updatePointLabels();
  syncControls();
}

async function loadNotes() {
  const request = ++notesRequest;
  try {
    const data = await notesAPI();
    if (request !== notesRequest) return;
    records = data.notes.map(note => ({ ...note, photo: note.photo || manifest.defaultPhoto }));
    notesReady = true;
    notesError = false;
  } catch {
    if (request !== notesRequest) return;
    notesReady = false;
    notesError = true;
  }
  showRecords();
}
el('retry').addEventListener('click', loadNotes);

async function setApproval(accept, fromText = false) {
  if (loading || sending || !notesReady) {
    if (!notesReady) message('Schválení teď nelze ověřit. Zkuste načíst přehled znovu.', true);
    return;
  }
  sending = true;
  syncControls();
  const body = { action: accept ? 'approve' : 'unapprove', photo: active.id, revision: version };
  try {
    const result = await notesAPI(body);
    if (accept && (result.note?.state !== 'approved' || result.note.photo !== body.photo || result.note.revision !== body.revision)) throw Error();
    if (!accept && result.approved !== false) throw Error();
    records = records.filter(note => note.state !== 'approved' || note.photo !== body.photo || note.revision !== body.revision);
    if (accept) records.unshift(result.note);
    if (fromText) {
      el('text').value = '';
      pendingId = null;
      highlighted = null;
      selectionMode(false);
      saveDraft();
    }
    message(accept ? 'OK bylo uloženo k této fotce.' : 'Schválení bylo zrušeno.');
    await loadNotes();
  } catch { message('Změnu schválení se nepodařilo potvrdit. Zkuste to znovu.', true); }
  finally { sending = false; syncControls(); }
}
el('approve').onclick = () => setApproval(true);
el('unapprove').onclick = () => setApproval(false);

el('form').addEventListener('submit', async event => {
  event.preventDefault();
  const text = el('text').value.trim();
  if (loading || sending) return;
  selectionMode(false);
  if (!text && !draftPoints.length) {
    message('Napište připomínku nebo přidejte bod do fotky.', true);
    return;
  }
  const empty = draftPoints.find(entry => !entry.text.trim());
  if (empty) {
    const index = draftPoints.indexOf(empty);
    message('K bodu ' + (numberedPoints().length + index + 1) + ' doplňte připomínku nebo ho odeberte.', true);
    el('point-text-' + index).focus();
    return;
  }
  const confirm = /^ok[.!]?$/i.test(text);
  if (confirm && !draftPoints.length) { await setApproval(true, true); return; }
  if (confirm) {
    message('OK schvaluje celou fotku. Nejdřív odešlete připomínky k bodům.', true);
    el('text').focus();
    return;
  }
  if (text) pendingId ||= crypto.randomUUID();
  const entries = draftPoints.map(entry => ({ ...entry, text: entry.text.trim() }));
  if (text) entries.push({ id: pendingId, text, point: null });
  sending = true;
  syncControls();
  message('Odesílám…');
  let accepted = 0;
  for (const entry of entries) {
    const draft = draftPoints.find(draft => draft.id === entry.id);
    if (draft) draft.attempted = true;
    saveDraft();
    try {
      const body = { action: 'add', id: entry.id, photo: active.id, revision: version, text: entry.text, point: entry.point };
      const result = await notesAPI(body);
      if (result.note?.id !== body.id || result.note.photo !== body.photo) throw Error('Chybí potvrzení.');
      records = [result.note, ...records.filter(note => note.id !== entry.id)];
      if (draft) draftPoints = draftPoints.filter(item => item !== draft);
      else { el('text').value = ''; pendingId = null; }
      accepted++;
      saveDraft();
    } catch {}
  }
  highlighted = null;
  sending = false;
  renderPointDrafts();
  showRecords();
  if (accepted === entries.length) {
    message(accepted === 1 ? 'Připomínka byla přijata ke zpracování.' : 'Všechny připomínky byly přijaty ke zpracování.');
  } else {
    message('Potvrzeno ' + accepted + ' z ' + entries.length + '. Zbývající připomínky jsou tu k opakovanému odeslání.', true);
  }
  await loadNotes();
});

for(const tab of document.querySelectorAll('.section-tab')) tab.onclick=()=>{const group=tab.dataset.section;const entry=manifest.photos.find(x=>x.id===priorByGroup[group])||manifest.photos.find(x=>x.section===group);showSlide(entry)};
el('gridtoggle').onclick=()=>{const open=el('thumbnails').classList.toggle('grid');el('gridtoggle').textContent=open?'Zobrazit pás náhledů':'Zobrazit mřížku';el('gridtoggle').setAttribute('aria-pressed',String(open));};
async function saveFile(file,name) {const a=document.createElement('a');a.href=await photo(file);a.download=name;document.body.append(a);a.click();a.remove()}
el('preview-download').onclick = async () => {
  const preview = active?.previewDownload;
  if (!preview) return;
  try { await saveFile(preview.file, preview.name); }
  catch { message('Náhled se nepodařilo stáhnout. Zkuste to znovu.', true); }
};
el('master').onclick=async()=>{try{await saveFile(active.versions.find(v=>v.revision===version)?.master || active.master,active.masterName)}catch{message('Plné JPG se nepodařilo stáhnout.',true)}};
el('zip').onclick=async()=>{const b=el('zip');b.disabled=true;el('batch-status').textContent='Připravuji ZIP…';try{await saveFile('sreality-30-v2.zip.bin','Hate_99_Sreality_30_V2.zip');el('batch-status').textContent='Stahování ZIPu bylo zahájeno.'}catch{el('batch-status').textContent='ZIP se nepodařilo stáhnout. Zkuste to znovu.'}finally{b.disabled=false}};
el('accept-set').onclick=async()=>{
 if(!notesReady||sending||loading||!confirm('Schválit všech 30 fotografií ve výběru pro Sreality? Další fotografie a grafika zůstanou beze změny.'))return;
 sending=true;syncControls();el('batch-status').textContent='Ukládám schválení…';
 try{const queue=manifest.photos.filter(x=>x.section==='sreality'&&!approved(x.id,latest(x)));for(let i=0;i<queue.length;i+=5){const batch=await Promise.allSettled(queue.slice(i,i+5).map(x=>notesAPI({action:'approve',photo:x.id,revision:latest(x)})));if(batch.some(r=>r.status==='rejected'||r.value.note?.state!=='approved'))throw Error()}
 el('batch-status').textContent='Všech 30 fotografií ve výběru je schváleno.'}catch{el('batch-status').textContent='Část schválení se nepodařilo ověřit. Akci můžete zopakovat.'}finally{await loadNotes();sending=false;syncControls()}
};
function buildThumbnails() {
  for (const [i, entry] of manifest.photos.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'thumb';
    const img = new Image();
    img.alt = '';
    const title = document.createElement('span');
    title.textContent = String(entry.position).padStart(2,'0') + ' · ' + entry.title;
    const mark = document.createElement('span');
    mark.textContent = 'OK';
    mark.className = 'approved-mark';
    mark.hidden = true;
    button.append(img, title, mark);
    button.addEventListener('click', async () => {if(await showSlide(entry) && el('thumbnails').classList.contains('grid')) document.querySelector('.photo-heading').scrollIntoView({block:'start'});});
    thumbnails.set(entry.id, { button, mark });
    el('thumbnails').append(button);
    photo(entry.thumbnail).then(url => { img.src = url; }).catch(() => {});
  }
}

function markActive() {
  priorByGroup[active.section] = active.id;
  const position = active.position-1;
  el('section-info').textContent=tips[active.section];
  el('batch').hidden=active.section!=='sreality';
  for(const tab of document.querySelectorAll('.section-tab')) tab.setAttribute('aria-pressed',String(tab.dataset.section===active.section));
  el('photo-title').textContent = active.title;
  el('photo-number').textContent = groups[active.section]+' · '+String(position+1).padStart(2,'0')+' / '+inSection().length+(active.section==='sreality'&&position===0?' · Titulní fotografie':'');
  for (const [id, { button }] of thumbnails) {
    button.hidden=manifest.photos.find(x=>x.id===id).section!==active.section;
    if (id === active.id) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
  const strip = el('thumbnails'), button = thumbnails.get(active.id).button;
  const buttonBox = button.getBoundingClientRect(), stripBox = strip.getBoundingClientRect();
  if (buttonBox.left < stripBox.left || buttonBox.right > stripBox.right) {
    strip.scrollLeft += buttonBox.left - stripBox.left - (stripBox.width - buttonBox.width) / 2;
  }
}

function setVersions() {
  const options = [...(active.compare?[0]:[]), ...active.versions.map(v => v.revision)].map(n => new Option(versionName(n), String(n)));
  el('versions').replaceChildren(...options);
  el('versions').hidden = options.length === 1;
  el('version').hidden = options.length > 1;
  el('version').textContent = versionName(version);
  el('versions').value = String(version);
}

async function decode(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

async function showSlide(selection, number) {
  if (!selection || loading || sending) return false;
  const entry = manifest.photos.find(photo => photo.id === selection.id);
  number ??= latest(entry);
  if (active?.id === entry.id && version === number) return true;
  loading = true;
  syncControls();
  el('figure').setAttribute('aria-busy', 'true');
  try {
    const selectedVersion=entry.versions.find(v=>v.revision===number);
    const before = await photo(selectedVersion?.before || entry.before);
    const afterFile = entry.versions.find(v => v.revision === number)?.image;
    if (number !== 0 && !afterFile) throw Error();
    const after = afterFile ? await photo(afterFile) : before;
    const [base] = await Promise.all([decode(before), ...(afterFile ? [decode(after)] : [])]);
    active = entry;
    version = number;
    const draft = drafts[slideKey(active.id, version)];
    el('text').value = draft?.text || '';
    draftPoints = draft?.points || (draft?.point ? [{
      id: draft.id || crypto.randomUUID(), text: draft.text || '', point: draft.point
    }] : []);
    if (draft?.point && !draft?.points) el('text').value = '';
    pendingId = draft?.point && !draft?.points ? null : draft?.id || null;
    highlighted = null;
    el('before').src = before;
    el('before').alt = active.title + ' · před úpravou';
    el('before').hidden = !afterFile;
    el('after').src = after;
    el('after').alt = active.title + (afterFile ? ' · po úpravě' : ' · originál');
    el('figure').style.aspectRatio = base.naturalWidth + ' / ' + base.naturalHeight;
    el('split').hidden = el('divider').hidden = !afterFile;
    el('compare-help').textContent = afterFile ? 'Posuňte čáru pro porovnání.' : 'Zobrazen je originál.';
    el('download').href = after;
    el('download').dataset.file = afterFile ? (entry.versions.find(v => v.revision === number).download || afterFile) : (entry.beforeDownload || entry.before);
    el('download').download = number===0?('nahled-pred-'+entry.id+'.jpg'):entry.filename;
    el('download').hidden = false;
    el('preview-download').hidden = !entry.previewDownload;
    el('access').hidden = true;
    el('gallery-nav').hidden = el('workspace').hidden = false;
    selectionMode(false);
    compareView(false);
    el('master').hidden=!(selectedVersion?.master || entry.master) || number===0;
    el('version-box').hidden=entry.versions.length<2;
    markActive();
    setVersions();
    renderPointDrafts();
    message('');
    showRecords();
    return true;
  } catch {
    if (active) {
      el('versions').value = String(version);
      message('Fotografii se nepodařilo načíst. Zkuste ji vybrat znovu.', true);
    }
    return false;
  } finally {
    loading = false;
    syncControls();
    el('figure').setAttribute('aria-busy', 'false');
  }
}

function move(delta) {
  const group=inSection();const i=group.findIndex(entry=>entry.id===active.id);
  showSlide(group[i+delta]);
}
el('previous').onclick = () => move(-1);
el('next').onclick = () => move(1);
el('versions').onchange = event => showSlide(active, Number(event.target.value));

async function loadManifest() {
  const response = await fetch('revize.json?t=' + Date.now(), { cache: 'no-store' });
  if (!response.ok) throw Error();
  return response.json();
}

async function refresh() {
  if (refreshing || document.hidden || !active) return;
  refreshing = true;
  try {
    const nextManifest = await loadManifest();
    if (loading || sending) return;
    const entry = nextManifest.photos.find(photo => photo.id === active.id);
    if (entry && latest(entry) > latest(active)) {
      const autoOpen = version === latest(active) && !el('text').value.trim() && !draftPoints.length;
      manifest = nextManifest;
      active = entry;
      setVersions();
      if (autoOpen) await showSlide(entry, latest(entry));
    } else {
      manifest = nextManifest;
    }
    await loadNotes();
  } catch {} finally { refreshing = false; }
}

async function start() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) {
    el('access').textContent = 'Fotografie se otevírají přes celý sdílený odkaz.';
    return;
  }
  try {
    const bytes = Uint8Array.from(atob(secret.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
    mediaKey = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt']);
    token = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode('review:' + secret))));
    manifest = await loadManifest();
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey));
      drafts = saved || {};
    } catch {}
    buildThumbnails();
    el('download').addEventListener('click', async event => {
      event.preventDefault();
      const file = el('download').dataset.file;
      const name = el('download').download;
      try {
        const link = document.createElement('a');
        link.href = await photo(file);
        link.download = name;
        document.body.append(link);
        link.click();
        link.remove();
      } catch { message('JPG se nepodařilo stáhnout. Zkuste to znovu.', true); }
    });
    const search = new URLSearchParams(location.search);
    const entry = manifest.photos.find(photo => photo.id === search.get('foto')) || manifest.photos.find(photo => photo.id === manifest.defaultPhoto);
    if (!await showSlide(entry)) throw Error();
    if (search.get('porovnat') === '1' && canCompare()) compareView(true);
    el('delivery').hidden=false;
    el('light-offer').hidden = false;
    loadClientLinks().catch(() => {});
    loadFilm().catch(() => {});
    loadPlans().catch(() => {});
    await loadNotes();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    setInterval(refresh, 60000);
  } catch {
    el('access').textContent = 'Galerii se nepodařilo otevřít. Zkontrolujte celý odkaz a zkuste stránku znovu načíst.';
  }
}
const lightDemo = el('light-demo');
const lightPlay = el('light-play');
lightPlay.addEventListener('click', async () => {
  try {
    await lightDemo.play();
    lightDemo.focus();
  } catch {
    lightPlay.hidden = true;
    lightDemo.focus();
  }
});
lightDemo.addEventListener('play', () => { lightPlay.hidden = true; });
lightDemo.addEventListener('ended', () => { lightPlay.hidden = false; });

async function loadPlans() {
  const plans = await (await fetch(await photo('client-links-pudorysy.bin'))).json();
  const card = el('plans-card'), view = el('plans-view'), open = el('plans-open'), preview = el('plans-preview'), status = el('plans-status');
  const get = async (file, name) => {
    status.textContent = '';
    try { await saveFile(file, name); } catch { status.textContent = 'Stažení se nepodařilo. Zkuste to znovu.'; }
  };
  el('plans-pdf').onclick = () => get(plans.pdf, plans.pdfName);
  el('plans-pdf-plain').onclick = () => get(plans.pdfPlain, plans.pdfPlainName);
  let built = false;
  async function build() {
    if (built) return; built = true;
    for (const floor of plans.floors) {
      const fig = document.createElement('figure'), img = document.createElement('img'), cap = document.createElement('figcaption');
      img.alt = 'Půdorys – ' + floor.title; img.loading = 'lazy';
      img.onclick = async () => window.open(await photo(floor.web), '_blank', 'noopener');
      const title = document.createElement('b'); title.textContent = floor.title;
      const a = document.createElement('button'); a.type = 'button'; a.textContent = 'JPG s výměrami ↓'; a.onclick = () => get(floor.jpg, floor.jpgName);
      const b = document.createElement('button'); b.type = 'button'; b.textContent = 'JPG bez výměr ↓'; b.onclick = () => get(floor.jpgPlain, floor.jpgPlainName);
      cap.append(title, a, b); fig.append(img, cap); view.append(fig);
      img.src = await photo(floor.web);
    }
  }
  async function toggle() {
    const opening = view.hidden;
    if (opening) await build();
    view.hidden = !opening;
    open.textContent = opening ? 'Skrýt půdorysy' : 'Zobrazit půdorysy';
    open.setAttribute('aria-expanded', String(opening)); preview.setAttribute('aria-expanded', String(opening));
    if (opening) view.scrollIntoView({block: 'nearest'});
  }
  open.onclick = preview.onclick = toggle;
  el('plans-thumb').src = await photo(plans.thumb);
  card.hidden = false;
}

async function loadFilm() {
  const file = await photo('client-links-film.bin');
  const film = await (await fetch(file)).json();
  const watch = new URL(film.watch);
  const embed = new URL(film.embed);
  if (watch.origin !== 'https://vimeo.com' || embed.origin !== 'https://player.vimeo.com') return;
  el('film-download').href = watch.href;
  el('film-card').hidden = false;
  const viewer = el('film-view');
  const play = el('film-play');
  const preview = el('film-preview');
  function toggleFilm() {
    const opening = viewer.hidden;
    if (opening) {
      const frame = document.createElement('iframe');
      embed.searchParams.set('autoplay', '1');
      embed.searchParams.set('dnt', '1');
      frame.src = embed.href;
      frame.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
      frame.allowFullscreen = true;
      frame.title = 'Film o rodinném domě Hatě 99';
      viewer.replaceChildren(frame);
    } else { viewer.replaceChildren(); }
    viewer.hidden = !opening;
    play.textContent = opening ? 'Zavřít přehrávač' : 'Přehrát film';
    play.setAttribute('aria-expanded', String(opening));
    preview.setAttribute('aria-expanded', String(opening));
    preview.setAttribute('aria-label', play.textContent);
    if (opening) viewer.scrollIntoView({block:'nearest'});
  }
  play.onclick = preview.onclick = toggleFilm;
  el('film-poster').src = await photo(film.poster);
}

async function loadClientLinks() {
  const blobUrl = await photo('client-links-v1.bin');
  const links = await (await fetch(blobUrl)).json();
  const tour = new URL(links.tour);
  if (tour.origin !== 'https://my.matterport.com' || tour.pathname !== '/show/' || !tour.searchParams.get('m')) return;
  el('tour-link').href = tour.href;
  if (links.transfer) {
    const link = new URL(links.transfer);
    if (link.protocol === 'https:') { el('full-transfer').href = link.href; el('full-transfer').hidden = false; el('old-transfer').hidden=false; }
  }
  const viewer = el('tour-view'), start = el('tour-start'), preview = el('tour-preview');
  function toggle() {
    const opening = viewer.hidden;
    if (opening) {
      const frame = document.createElement('iframe'), embed = new URL(tour);
      embed.searchParams.set('play','1');
      frame.title = 'Virtuální prohlídka domu Hatě 99 na Matterportu';
      frame.allow = 'fullscreen; xr-spatial-tracking; autoplay'; frame.allowFullscreen = true;
      frame.referrerPolicy = 'no-referrer'; frame.src = embed.href;
      viewer.replaceChildren(frame);
    } else { viewer.replaceChildren(); }
    viewer.hidden = !opening;
    start.textContent = opening ? 'Zavřít prohlídku' : 'Spustit prohlídku';
    start.setAttribute('aria-expanded', String(opening));
    preview.setAttribute('aria-expanded', String(opening));
    preview.setAttribute('aria-label', opening ? 'Zavřít virtuální prohlídku domu' : 'Spustit virtuální prohlídku domu');
    if(opening) viewer.scrollIntoView({block:'nearest'});
  }
  start.onclick = preview.onclick = toggle;
  el('tour-card').hidden = false;
  el('tour-thumb').src = await photo(links.thumb);
}
function startFile(url,name) {const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove()}
async function prepareStreaming(key) {
 if(!navigator.serviceWorker)throw Error();
 await navigator.serviceWorker.register('./archive-worker.mjs?v=5',{type:'module',scope:'./'});
 const reg=await navigator.serviceWorker.ready;
 if(!navigator.serviceWorker.controller)await new Promise((ok,fail)=>{const t=setTimeout(fail,4000);navigator.serviceWorker.addEventListener('controllerchange',()=>{clearTimeout(t);ok()},{once:true})});
 return new Promise((ok,fail)=>{const ch=new MessageChannel(),timer=setTimeout(fail,8000);ch.port1.onmessage=e=>{clearTimeout(timer);ch.port1.close();e.data.url && e.data.name === 'Hate_99_fotografie_a_vizualizace.zip' ? ok(e.data) : fail()};reg.active.postMessage({type:'prepare-zip',key},[ch.port2])});
}
el('latest-archive').onclick=async()=>{
 const b=el('latest-archive'),msg=el('complete-status');if(b.disabled)return;b.disabled=true;msg.textContent='Připravuji stažení…';
 try{let download;try{download=await Promise.race([prepareStreaming(mediaKey),new Promise((_,no)=>setTimeout(no,14000))])}catch{
   const p=await layout(mediaKey);msg.textContent='Připravuji celý ZIP. Nechte galerii otevřenou.';
   const blob=await new Response(archiveStream(p,mediaKey)).blob();if(blob.size!==p.size)throw Error();
   download={name:p.name,url:URL.createObjectURL(blob)};setTimeout(()=>URL.revokeObjectURL(download.url),180000);
 }if(download.url.startsWith('blob:'))startFile(download.url,download.name);else{const frame=document.createElement('iframe');frame.hidden=true;frame.title='Stažení kompletní fotosady';frame.src=download.url;document.body.append(frame);setTimeout(()=>frame.remove(),1800000)}msg.textContent='Stahování bylo zahájeno.'}catch{msg.textContent='Stažení se nepodařilo zahájit. Zkuste to prosím znovu.'}finally{b.disabled=false}
};
start();
