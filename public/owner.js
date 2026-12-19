const $=id=>document.getElementById(id);
async function api(url,body){const r=await fetch(url,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');return d;}
let experienceData=[];let archivedExperienceData=[];let controllerData=[];let templateData=[];
let selectedExperience=null;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function render(d){
 $('loginPanel').hidden=true;$('dashboard').hidden=false;
 $('ownerStatus').textContent=d.activeShow?'NOW PLAYING: '+d.activeShow.title:d.paused?'Guest requests are PAUSED':d.acceptingRequests?'Guest requests are OPEN':'Outside request hours';
 $('pauseButton').textContent=d.paused?'RESUME REQUESTS':'PAUSE REQUESTS';
 $('geofenceStatus').textContent=d.geofenceEnabled?`Location boundary is set: guests must be within ${d.geofenceRadiusFeet} feet.`:'Location boundary is not set yet.';
 if(document.activeElement!==$('geofenceRadiusFeet'))$('geofenceRadiusFeet').value=d.geofenceRadiusFeet||300;
 $('adminQueue').innerHTML=d.queue.length?d.queue.map((x,i)=>`<div class="admin-row"><div><b>#${i+1} · ${esc(x.title)}</b><small>${esc(x.experienceName||'Christmas')} · ${esc(x.durationLabel)} · ${esc(x.status.toUpperCase())} · ${new Date(x.requestedAt).toLocaleTimeString()}${x.error?' · '+esc(x.error):''}</small></div>${x.status==='error'?`<button data-retry="${esc(x.id)}" class="back-button">RETRY</button>`:x.status==='playing'||x.status==='starting'?'<span>IN PROGRESS</span>':`<button data-remove="${esc(x.id)}" class="back-button danger">REMOVE</button>`}</div>`).join(''):'<p>No pending requests.</p>';
 document.querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{try{await api('/api/admin/remove/'+encodeURIComponent(b.dataset.remove),{});await refresh();}catch(e){alert(e.message);}});
 document.querySelectorAll('[data-retry]').forEach(b=>b.onclick=async()=>{try{await api('/api/admin/retry/'+encodeURIComponent(b.dataset.retry),{});await refresh();}catch(e){alert(e.message);}});
}
async function refresh(){try{render(await api('/api/admin/state'));}catch(e){if(e.message==='Owner sign-in required.'){$('dashboard').hidden=true;$('loginPanel').hidden=false;}else $('ownerStatus').textContent=e.message;}}
function fillExperience(x){
 selectedExperience=x;
 for(const [id,key] of [['editName','name'],['editTagline','tagline'],['editWelcome','welcomeMessage'],['editSection','sectionTitle'],['editBanner','touchBanner'],['editFooter','footerMessage'],['editMascotLeft','mascotLeft'],['editMascotRight','mascotRight']])$(id).value=x[key]||'';
 $('editPrimary').value=x.theme?.primary||'#ffcf45';$('editBackground').value=x.theme?.background||'#06152b';$('editAccent').value=x.theme?.accent||'#a91e2b';
 renderShows(x.shows||[]);
 $('editController').value=x.controllerId||'default';
 $('editHosts').value=(x.hosts||[]).join(', ');
 $('availabilityMode').value=x.availabilityMode||'legacy';
 const av=x.availability||{};$('availabilityTimezone').value=av.timezone||'America/Chicago';
 $('availabilityStartDate').value=av.startDate||'';$('availabilityEndDate').value=av.endDate||'';
 $('manualOpen').checked=x.manualOpen===true;
 for(const day of document.querySelectorAll('[data-schedule-day]')){
  const key=day.dataset.scheduleDay,windows=av.weekly?.[key]||[],first=windows[0];
  day.querySelector('[data-schedule-enabled]').checked=!!first;
  day.querySelector('[data-schedule-start]').value=first?.start||'16:45';
  day.querySelector('[data-schedule-end]').value=first?.end||'22:00';
 }
 $('togglePublishButton').textContent=x.published?'UNPUBLISH EXPERIENCE':'PUBLISH EXPERIENCE';
 $('archiveExperienceButton').disabled=x.id==='christmas';
 $('publishMessage').textContent=x.published?'Published':'Draft — not yet published';
 $('editorMessage').textContent='';
}
function renderShows(shows){
 $('showEditorList').innerHTML=shows.map((s,i)=>`<article class="show-editor-card" data-show-index="${i}">
 <div class="show-editor-heading"><b>Show ${i+1}</b><button class="back-button danger" type="button" data-delete-show="${i}">REMOVE</button></div>
 <div class="editor-grid">
 <label>Show title<input data-field="title" maxlength="80" value="${esc(s.title)}"></label><label>Show ID<input data-field="id" maxlength="60" value="${esc(s.id)}"></label>
 <label>Duration (seconds)<input data-field="durationSeconds" type="number" min="1" max="3600" value="${Number(s.durationSeconds)||1}"></label><label>Subtitle<input data-field="subtitle" maxlength="100" value="${esc(s.subtitle)}"></label>
 <label>Description<input data-field="description" maxlength="240" value="${esc(s.description)}"></label><label>Artwork path<input data-field="artwork" value="${esc(s.artwork)}" placeholder="/artwork/show-1.webp"></label>
 <label>Webhook .env name<input data-field="webhookEnv" maxlength="80" value="${esc(s.webhookEnv)}"></label><label>Upload artwork<input data-artwork-file type="file" accept="image/png,image/jpeg,image/webp"></label><button class="back-button" type="button" data-upload-artwork="${i}">UPLOAD ARTWORK</button>
 </div></article>`).join('')||'<p>No shows yet. Add your first show when you are ready.</p>';
 document.querySelectorAll('[data-upload-artwork]').forEach(button=>button.onclick=async()=>{
  const card=button.closest('.show-editor-card'),file=card.querySelector('[data-artwork-file]').files[0];if(!file)return alert('Choose an image first.');
  if(file.size>3*1024*1024)return alert('Artwork must be smaller than 3 MB.');
  const reader=new FileReader();reader.onload=async()=>{button.disabled=true;try{const result=await api('/api/admin/artwork/upload',{experienceId:selectedExperience?.id,mime:file.type,data:reader.result});card.querySelector('[data-field="artwork"]').value=result.artwork;button.textContent='UPLOADED';}catch(e){alert(e.message);}finally{button.disabled=false;}};reader.readAsDataURL(file);
 });
 document.querySelectorAll('[data-delete-show]').forEach(b=>b.onclick=()=>{const index=Number(b.dataset.deleteShow);const current=collectShows();current.splice(index,1);renderShows(current);});
}
function collectShows(){
 return [...$('showEditorList').querySelectorAll('.show-editor-card')].map(card=>{
  const obj={};card.querySelectorAll('[data-field]').forEach(input=>obj[input.dataset.field]=input.dataset.field==='durationSeconds'?Number(input.value):input.value.trim());return obj;
 });
}
async function loadExperiences(){
 const data=await api('/api/admin/experiences');experienceData=data.experiences||[];archivedExperienceData=data.archived||[];
 const templateResult=await api('/api/admin/experience/templates');templateData=templateResult.templates||[];
 $('newExperienceTemplate').innerHTML=templateData.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join('');
 const selectedTemplate=templateData.find(t=>t.id===$('newExperienceTemplate').value)||templateData.find(t=>t.id==='blank');
 $('templateDescription').textContent=selectedTemplate?.description||'Choose a starting template.';
 if(selectedTemplate)$('newExperienceCategory').value=selectedTemplate.category;
 const controllerResult=await api('/api/admin/controllers');controllerData=controllerResult.controllers||[];
 $('editController').innerHTML=controllerData.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join('');
 renderControllers();
 $('archivedExperienceSelect').innerHTML=archivedExperienceData.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+' — '+esc(x.id)+'</option>').join('')||'<option value="">No archived experiences</option>';
 $('restoreExperienceButton').disabled=!archivedExperienceData.length;
 $('experienceSelect').innerHTML=experienceData.map(x=>`<option value="${esc(x.id)}">${esc(x.name)} — ${esc(x.tagline)}${x.published?'':' (DRAFT)'}</option>`).join('');
 if(experienceData.length){$('experienceSelect').value=experienceData[0].id;fillExperience(experienceData[0]);}
}
function renderControllers(){
 $('controllerEditorList').innerHTML=controllerData.map((c,i)=>'<article class="show-editor-card" data-controller-index="'+i+'"><div class="editor-grid"><label>ID<input data-controller-field="id" value="'+esc(c.id)+'"></label><label>Name<input data-controller-field="name" value="'+esc(c.name)+'"></label><label>Host/IP<input data-controller-field="host" value="'+esc(c.host)+'"></label><label>HTTPS port<input data-controller-field="port" type="number" min="1" max="65535" value="'+Number(c.port)+'"></label></div></article>').join('');
}
function collectControllers(){return [...$('controllerEditorList').querySelectorAll('[data-controller-index]')].map(card=>{const c={};card.querySelectorAll('[data-controller-field]').forEach(i=>c[i.dataset.controllerField]=i.dataset.controllerField==='port'?Number(i.value):i.value.trim());return c;});}

async function loadWebhooks(){
 const result=await api('/api/admin/webhooks');
 $('webhookList').innerHTML=(result.webhooks||[]).map(w=>'<div class="admin-row"><div><b>'+esc(w.name)+'</b><small>'+(w.configured?'Credential configured':'Credential missing')+' · '+esc(w.source)+'</small></div><button class="back-button danger" type="button" data-delete-webhook="'+esc(w.name)+'">REMOVE VAULT ENTRY</button></div>').join('')||'<p class="small-note">No webhook mappings found yet. Add a show and save its WEBHOOK_ mapping first.</p>';
 document.querySelectorAll('[data-delete-webhook]').forEach(button=>button.onclick=async()=>{if(!confirm('Remove the saved credential for '+button.dataset.deleteWebhook+'?'))return;try{await api('/api/admin/webhooks/delete',{name:button.dataset.deleteWebhook});await loadWebhooks();$('webhookMessage').textContent='Vault entry removed.';}catch(e){$('webhookMessage').textContent=e.message;}});
}
$('saveWebhookButton').onclick=async()=>{
 const name=$('webhookName').value.trim(),credential=$('webhookCredential').value;
 const button=$('saveWebhookButton');button.disabled=true;
 try{await api('/api/admin/webhooks/save',{name,credential});$('webhookCredential').value='';await loadWebhooks();$('webhookMessage').textContent='Credential encrypted and saved. The secret will not be displayed again.';}
 catch(e){$('webhookMessage').textContent=e.message;}
 finally{button.disabled=false;}
};
$('refreshWebhooksButton').onclick=async()=>{try{await loadWebhooks();$('webhookMessage').textContent='Webhook status refreshed.';}catch(e){$('webhookMessage').textContent=e.message;}};
$('addControllerButton').onclick=()=>{const id=$('newControllerId').value.trim().toLowerCase(),name=$('newControllerName').value.trim(),host=$('newControllerHost').value.trim(),port=Number($('newControllerPort').value);if(!id||!name||!host||!port){$('controllerMessage').textContent='Complete all controller fields first.';return;}controllerData.push({id,name,host,port});renderControllers();$('editController').innerHTML=controllerData.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join('');$('newControllerId').value='';$('newControllerName').value='';$('newControllerHost').value='';$('controllerMessage').textContent='Controller added locally. Save controllers to persist.';};
$('saveControllersButton').onclick=async()=>{try{const result=await api('/api/admin/controllers/save',{controllers:collectControllers()});controllerData=result.controllers;renderControllers();await loadExperiences();$('controllerMessage').textContent='Controllers saved.';}catch(e){$('controllerMessage').textContent=e.message;}};
$('restoreExperienceButton').onclick=async()=>{const id=$('archivedExperienceSelect').value;if(!id)return;try{await api('/api/admin/experience/restore',{experienceId:id});await loadExperiences();$('editorMessage').textContent='Restored as an unpublished draft.';}catch(e){$('editorMessage').textContent=e.message;}};
$('saveHostsButton').onclick=async()=>{if(!selectedExperience)return;const hosts=$('editHosts').value.split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);try{const result=await api('/api/admin/experience/hosts',{experienceId:selectedExperience.id,hosts});await loadExperiences();$('experienceSelect').value=result.experience.id;fillExperience(result.experience);$('editorMessage').textContent='Hostnames saved. DNS and tunnel routing are separate steps.';}catch(e){$('editorMessage').textContent=e.message;}};
$('duplicateExperienceButton').onclick=async()=>{if(!selectedExperience)return;const name=prompt('Name for the copy:',selectedExperience.name+' Copy');if(!name)return;const id=prompt('New URL ID (lowercase, use hyphens):',selectedExperience.id+'-copy');if(!id)return;const host=prompt('New dedicated hostname:');if(!host)return;try{const result=await api('/api/admin/experience/duplicate',{experienceId:selectedExperience.id,name,id,host});await loadExperiences();$('experienceSelect').value=result.experience.id;fillExperience(result.experience);$('editorMessage').textContent='Duplicate created as an unpublished draft.';}catch(e){$('editorMessage').textContent=e.message;}};
$('saveAvailabilityButton').onclick=async()=>{if(!selectedExperience)return;const weekly={};for(const day of document.querySelectorAll('[data-schedule-day]')){const key=day.dataset.scheduleDay;weekly[key]=day.querySelector('[data-schedule-enabled]').checked?[{start:day.querySelector('[data-schedule-start]').value,end:day.querySelector('[data-schedule-end]').value}]:[];}const body={experienceId:selectedExperience.id,availabilityMode:$('availabilityMode').value,manualOpen:$('manualOpen').checked,controllerId:$('editController').value,availability:{timezone:$('availabilityTimezone').value.trim(),startDate:$('availabilityStartDate').value,endDate:$('availabilityEndDate').value,weekly}};try{const result=await api('/api/admin/experience/availability',body);await loadExperiences();$('experienceSelect').value=result.experience.id;fillExperience(result.experience);$('availabilityMessage').textContent='Availability saved.';}catch(e){$('availabilityMessage').textContent=e.message;}};
$('experienceSelect').onchange=()=>{const x=experienceData.find(x=>x.id===$('experienceSelect').value);if(x)fillExperience(x);};
$('archiveExperienceButton').onclick=async()=>{
 if(!selectedExperience || selectedExperience.id==='christmas')return;
 if(!confirm('Archive '+selectedExperience.name+'? This removes it from the manager and disables its guest page.'))return;
 const button=$('archiveExperienceButton');button.disabled=true;
 try{await api('/api/admin/experience/archive',{experienceId:selectedExperience.id});await loadExperiences();$('editorMessage').textContent='Experience archived.';}
 catch(e){$('editorMessage').textContent=e.message;button.disabled=false;}
};
$('togglePublishButton').onclick=async()=>{
 if(!selectedExperience)return;
 const published=!selectedExperience.published;
 const button=$('togglePublishButton');button.disabled=true;
 try{
  if(published){
   const readiness=await api('/api/admin/experience/readiness?experienceId='+encodeURIComponent(selectedExperience.id));
   if(!readiness.ready){
    $('publishMessage').textContent='Not ready to publish:\\n• '+readiness.blockers.join('\\n• ');
    return;
   }
   if(readiness.warnings.length && !confirm('Publishing readiness warnings:\\n\\n• '+readiness.warnings.join('\\n• ')+'\\n\\nContinue publishing?'))return;
  }
  const result=await api('/api/admin/experience/publish',{experienceId:selectedExperience.id,published});
  await loadExperiences();$('experienceSelect').value=result.experience.id;fillExperience(result.experience);
  $('publishMessage').textContent=published?'Published. DNS and tunnel routing must also be configured before the new hostname works publicly.':'Unpublished.';
 }catch(e){$('publishMessage').textContent=e.message;}
 finally{button.disabled=false;}
};
$('newExperienceTemplate').onchange=()=>{const t=templateData.find(x=>x.id===$('newExperienceTemplate').value);if(t){$('newExperienceCategory').value=t.category;$('templateDescription').textContent=t.description;}};
$('createExperienceButton').onclick=async()=>{
 const name=$('newExperienceName').value.trim();
 const id=$('newExperienceId').value.trim().toLowerCase();
 const category=$('newExperienceCategory').value;
 const host=$('newExperienceHost').value.trim().toLowerCase();
 const templateId=$('newExperienceTemplate').value;
 const button=$('createExperienceButton');button.disabled=true;
 try{
  const result=await api('/api/admin/experience/create',{name,id,category,host,templateId});
  $('newExperienceName').value='';$('newExperienceId').value='';$('newExperienceHost').value='';
  await loadExperiences();
  $('experienceSelect').value=result.experience.id;fillExperience(result.experience);
  $('editorMessage').textContent='Experience created as a draft. Add shows and branding, then publish it when ready.';
 }catch(e){$('editorMessage').textContent=e.message;}
 finally{button.disabled=false;}
};
$('addShowButton').onclick=()=>{const shows=collectShows();const n=shows.length+1;shows.push({id:'new-show-'+n,title:'New show',subtitle:'',description:'',durationSeconds:120,artwork:'/artwork/default-show.svg',webhookEnv:'WEBHOOK_NEW_SHOW'});renderShows(shows);};
$('saveExperienceButton').onclick=async()=>{
 if(!selectedExperience)return;
 const button=$('saveExperienceButton');button.disabled=true;$('editorMessage').textContent='Saving…';
 const body={experienceId:selectedExperience.id};
 for(const [id,key] of [['editName','name'],['editTagline','tagline'],['editWelcome','welcomeMessage'],['editSection','sectionTitle'],['editBanner','touchBanner'],['editFooter','footerMessage'],['editMascotLeft','mascotLeft'],['editMascotRight','mascotRight']])body[key]=$(id).value.trim();
 body.theme={primary:$('editPrimary').value,background:$('editBackground').value,accent:$('editAccent').value};
 body.shows=collectShows();
 try{const saved=await api('/api/admin/experience/save',body);const index=experienceData.findIndex(x=>x.id===saved.experience.id);experienceData[index]=saved.experience;fillExperience(saved.experience);$('editorMessage').textContent='Saved. The guest page will use these settings immediately.';}
 catch(e){$('editorMessage').textContent=e.message;}
 finally{button.disabled=false;}
};
$('exportBackupButton').onclick=async()=>{
 const button=$('exportBackupButton'), password=$('backupPassword').value;
 if(password.length<12){$('backupMessage').textContent='Use a backup password at least 12 characters long.';return;}
 button.disabled=true;$('backupMessage').textContent='Preparing encrypted backup…';
 try{
  const response=await fetch('/api/admin/backup/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});
  if(!response.ok){let message='Backup could not be created.';try{message=(await response.json()).error||message;}catch{}throw Error(message);}
  const blob=await response.blob(), url=URL.createObjectURL(blob), link=document.createElement('a');
  link.href=url;link.download='beck-family-spectacular-backup.bfsbackup';document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
  $('backupMessage').textContent='Encrypted backup downloaded. Store it somewhere secure.';
 }catch(error){$('backupMessage').textContent=error.message;}
 finally{button.disabled=false;}
};
$('restoreBackupButton').onclick=async()=>{
 const button=$('restoreBackupButton'), file=$('restoreBackupFile').files[0], password=$('backupPassword').value;
 if(!file){$('backupMessage').textContent='Choose a backup file first.';return;}
 if(password.length<12){$('backupMessage').textContent='Enter the password used when the backup was created.';return;}
 if(file.size>25*1024*1024){$('backupMessage').textContent='Backup files must be 25 MB or smaller.';return;}
 if(!confirm('Restore this backup? Saved experiences, settings, controllers, queue, artwork, and webhook credentials will be replaced. This computer’s administrator sign-in and encryption key will be preserved.'))return;
 button.disabled=true;$('backupMessage').textContent='Checking backup and restoring…';
 try{
  const bytes=new Uint8Array(await file.arrayBuffer());let binary='';
  for(let offset=0;offset<bytes.length;offset+=0x8000)binary+=String.fromCharCode(...bytes.subarray(offset,Math.min(offset+0x8000,bytes.length)));
  const result=await api('/api/admin/backup/restore',{password,archive:btoa(binary)});
  $('backupMessage').textContent='Restore completed. Refreshing dashboard…';
  await loadExperiences();await loadWebhooks();await refresh();
  $('backupMessage').textContent='Restore completed successfully. This computer’s administrator sign-in and OS-protected key were preserved.';
 }catch(error){$('backupMessage').textContent=error.message;}
 finally{button.disabled=false;}
};
$('loginForm').onsubmit=async e=>{e.preventDefault();$('loginError').textContent='';try{await api('/api/admin/login',{pin:$('pin').value});$('pin').value='';await refresh();await loadExperiences();await loadWebhooks();}catch(err){$('loginError').textContent=err.message;}};
$('setGeofenceButton').onclick=async()=>{const b=$('setGeofenceButton');if(!navigator.geolocation){alert('Location services are not available in this browser.');return;}b.disabled=true;b.textContent='GETTING GPS LOCATION…';navigator.geolocation.getCurrentPosition(async pos=>{try{await api('/api/admin/geofence/set',{latitude:pos.coords.latitude,longitude:pos.coords.longitude,accuracy:pos.coords.accuracy});await refresh();alert('Home location saved.');}catch(e){alert(e.message);}finally{b.disabled=false;b.textContent='UPDATE HOME LOCATION';}},err=>{alert(err.code===1?'Please allow location access for this owner page.':'Could not get an accurate GPS location. Try again outdoors.');b.disabled=false;b.textContent='SET THIS DEVICE AS HOME LOCATION';},{enableHighAccuracy:true,timeout:20000,maximumAge:0});};
$('saveGeofenceRadiusButton').onclick=async()=>{const b=$('saveGeofenceRadiusButton');b.disabled=true;try{const radiusFeet=Number($('geofenceRadiusFeet').value);const result=await api('/api/admin/geofence/radius',{radiusFeet});await refresh();alert('Guest request radius saved: '+result.geofenceRadiusFeet+' feet.');}catch(e){alert(e.message);}finally{b.disabled=false;}};
$('pauseButton').onclick=async()=>{try{const paused=$('pauseButton').textContent.startsWith('PAUSE');await api(paused?'/api/admin/pause':'/api/admin/resume',{});await refresh();}catch(e){alert(e.message);}};
$('clearButton').onclick=async()=>{if(!confirm('Remove every pending guest request?'))return;try{await api('/api/admin/clear',{});await refresh();}catch(e){alert(e.message);}};
$('logoutButton').onclick=async()=>{await api('/api/admin/logout',{});$('dashboard').hidden=true;$('loginPanel').hidden=false;};
refresh().then(async()=>{if(!$('dashboard').hidden)try{await loadExperiences();await loadWebhooks();}catch(e){$('ownerStatus').textContent=e.message;}});
setInterval(()=>{if(!$('dashboard').hidden)refresh();},8000);