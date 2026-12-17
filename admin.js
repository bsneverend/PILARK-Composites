const KEY='pilarkAdminOverridesV1';
const SESSION_KEY='pilarkAdminSessionV1';

const mediaDefaults=[
  {key:'navbarLogo',name:'Navbar logo',description:'Logo displayed in the website navigation bar',src:'assets/pilark-logo.svg'},
  {key:'footerLogo',name:'Footer logo',description:'Logo displayed in the website footer',src:'assets/pilark-logo-footer.svg'},
  {key:'hero',name:'Hero thumbnail',description:'Homepage hero image',src:'assets/hero-thumbnail.jpg'},
  {key:'company',name:'Company image',description:'Our Company section',src:'assets/company-thumbnail.jpg'},
  {key:'applications',name:'Applications image',description:'Applications feature background',src:'assets/applications-thumbnail.jpg'},
  {key:'vision',name:'Vision & Mission',description:'Popup image',src:'assets/vision-mission.jpg'}
];

const productDefaults=[
['grp-jacking-pipe','GRP Jacking Pipe',''],['molded-grating','Molded Grating','assets/molded-grating-product.jpg?v=20260829'],['pultruded-grating','Pultruded Grating','assets/pultruded-grating-thumb.jpg'],['bmc-manhole','BMC Manhole Cover','assets/bmc-manhole-cover-thumb.jpg'],['grating-manhole','Grating Manhole Cover','assets/grating-manhole-cover-thumb.jpg'],['cable-tray','FRP Cable Tray','assets/frp-cable-tray-thumb.jpg'],['cable-ladder','FRP Cable Ladder','assets/frp-cable-ladder-thumb.jpg'],['gfrp-profiles','GFRP Profiles','assets/gfrp-profiles-thumb.jpg'],['handrail','GFRP Handrail','assets/gfrp-handrail-thumb.jpg'],['cage-ladder','FRP Cage Ladder','assets/frp-cage-ladder-thumb.jpg'],['gfrp-rebar','GFRP Rebar','assets/gfrp-rebar-thumb.jpg'],['gfrp-wire-mesh','GFRP Wire Mesh','assets/grp-wire-mesh.jpg'],['drainage-bmc','BMC Trench Drainage','assets/bmc-trench-drainage.jpg'],['drainage-pp','Polypropylene Drainage','assets/polypropylene-drainage.jpg'],['polymer-concrete','Polymer Concrete Drainage','assets/polymer-concrete-drainage.jpg'],['individual-septic','Individual Bio Septic Tank','assets/individual-bio-septic-tank.jpg'],['communal-septic','Communal Bio Septic Tank','assets/communal-bio-septic-tank.jpg'],['frp-sheet-piling','FRP Sheet Piling','assets/frp-sheet-piling.jpg'],['gfrp-optic-pole','GFRP Optic Pole','assets/gfrp-optic-pole.jpg']
];

const contentGroups=[
  {key:'hero',title:'Homepage Hero',description:'Main introduction shown at the top of the website.',fields:[
    ['eyebrow','Eyebrow','PILARK Composites · PT Panca Integra Laguna Reksa','input'],
    ['title','Main heading','Composite solutions built for real environments.','textarea'],
    ['copy','Description','Fiberglass Reinforced Polymer solutions for industrial, residential, commercial and infrastructure applications — engineered around durability, corrosion resistance, strength and long-term performance.','textarea']
  ]},
  {key:'company',title:'About Us',description:'Main company introduction section.',fields:[
    ['eyebrow','Eyebrow','Our Company','input'],
    ['title','Main heading','Quality is our commitment. Innovation is our step.','textarea'],
    ['copy1','First paragraph','PILARK Composites delivers reliable Fiberglass Reinforced Plastic (FRP) solutions for industrial, commercial and infrastructure applications. We combine engineering expertise, manufacturing capability and a commitment to quality to deliver solutions built for demanding environments.','textarea'],
    ['copy2','Second paragraph','With a focus on innovation, durability and long-term performance, we work to support our customers with composite solutions that meet evolving project requirements.','textarea']
  ]},
  {key:'applications',title:'Applications',description:'Introduction for the applications section.',fields:[
    ['title','Main heading','From plant floors to public infrastructure.','textarea'],
    ['copy','Description','Our composite solutions are designed for a wide range of industrial, commercial and infrastructure applications. From demanding production environments to public facilities, PILARK supports projects with durable and reliable material solutions tailored to their specific requirements.','textarea']
  ]},
  {key:'services',title:'Services',description:'Introduction for the services section.',fields:[
    ['title','Main heading','More than products.','textarea'],
    ['copy','Description','Beyond manufacturing, we provide technical support throughout the project process. From initial consultation and engineering to fabrication and installation supervision, our team works closely with customers to deliver practical and reliable solutions.','textarea']
  ]}
];

let cloudState={media:{},products:{},content:{}};
let adminChatState={conversations:[],selected:null,timer:null,lastUnread:0};
let adminAccessState={roles:[],permissions:[],userId:null,loaded:false};

const accessMap={
  'virtual-office':'ai_office.view',
  dashboard:'cms.overview',
  media:'cms.media',
  products:'cms.products',
  sections:'cms.content',
  chat:'chat.manage',
  'erp-overview':'erp.overview',
  'odoo-director-dashboard':'erp.overview',
  'general-ledger':'accounting.manage', 'transaction-input':'accounting.manage',
  sales:'sales.manage',
  'company-letters':'sales.manage',
  'document-register':'sales.manage',
  purchase:'purchase.manage',
  inventory:'inventory.manage',
  accounting:'accounting.manage',
  settings:'settings.manage',
  'research-schedule':'research.manage'
};

const roleLabels={
  administrator:'Administrator',
  finance:'Finance',
  sales:'Sales',
  purchase:'Purchase',
  inventory:'Inventory',
  research:'Research',
  content_manager:'Content Manager',
  support:'Support'
};

function hasAdminPermission(permission){return adminAccessState.permissions.includes(permission)}
function hasViewAccess(view){
  // Fail closed: until the database confirms the user's permissions, protected
  // views must not be exposed.
  if(!adminAccessState.loaded)return false;
  if(!adminAccessState.roles.length)return view==='settings';
  if(view==='virtual-office')return hasAdminPermission('ai_office.view')||adminAccessState.roles.length>0;
  const permission=accessMap[view];
  return !permission||hasAdminPermission(permission);
}

async function loadAdminAccess(){
  if(!cloudReady())return;
  const {data,error}=await window.PILARK_CMS.client.rpc('cms_get_my_access');
  if(error)throw error;
  adminAccessState={
    roles:Array.isArray(data?.roles)?data.roles:[],
    permissions:Array.isArray(data?.permissions)?data.permissions:[],
    userId:data?.user_id||null,
    loaded:true
  };
  applyAdminAccess();
  renderSettingsAccess();
  if(!adminAccessState.roles.length) showView('settings');
}

function applyAdminAccess(){
  document.querySelectorAll('.side-link[data-view]').forEach(button=>{
    const view=button.dataset.view;
    button.hidden=!hasViewAccess(view);
  });
  // Hide entire parent groups when the role has no permitted child views.
  document.querySelectorAll('.sidebar-menu-group[data-menu-group]').forEach(group=>{
    const children=[...group.querySelectorAll('.side-link[data-view]')];
    group.hidden=children.length>0&&!children.some(button=>!button.hidden);
  });
  const settings= document.getElementById('settingsUserManagement');
  if(settings) settings.hidden=!hasAdminPermission('settings.manage');
  const bootstrap=document.getElementById('settingsBootstrap');
  if(bootstrap) bootstrap.hidden=adminAccessState.roles.length!==0;
}

function renderSettingsAccess(){
  const summary=document.getElementById('myAccessSummary');
  if(!summary)return;
  if(!adminAccessState.roles.length){
    summary.innerHTML='<div class="settings-access-item"><b>No application role assigned</b><span>Use the first-time Administrator activation above if this is the initial setup.</span></div>';
  }else{
    const roles=adminAccessState.roles.map(r=>'<span class="settings-role-chip">'+escapeHtml(r.name||roleLabels[r.key]||r.key)+'</span>').join('');
    const permissions=adminAccessState.permissions.map(p=>'<span class="settings-role-chip">'+escapeHtml(p)+'</span>').join('');
    summary.innerHTML='<div class="settings-access-item"><b>Roles</b><span>'+roles+'</span></div><div class="settings-access-item"><b>Permissions</b><span>'+permissions+'</span></div>';
  }
  if(hasAdminPermission('settings.manage')) loadSettingsUsers();
}

async function loadSettingsUsers(){
  const body=document.getElementById('settingsUsersBody');
  if(!body||!hasAdminPermission('settings.manage'))return;
  body.innerHTML='<tr><td colspan="4">Loading users…</td></tr>';
  const {data,error}=await window.PILARK_CMS.client.rpc('cms_list_users');
  if(error){body.innerHTML='<tr><td colspan="4">Unable to load users.</td></tr>';console.warn('Role user list failed:',error.message);return;}
  body.innerHTML=(data||[]).map(user=>{
    const roles=(user.roles||[]).map(role=>'<span class="settings-role-chip">'+escapeHtml(role)+'</span>').join('');
    const actions=(user.roles||[]).map(role=>'<button type="button" class="settings-remove-btn" data-remove-email="'+escapeHtml(user.email||'')+'" data-remove-role="'+escapeHtml(role)+'">Remove '+escapeHtml(role)+'</button>').join(' ');
    return '<tr><td><b>'+escapeHtml(user.email||'Unknown user')+'</b></td><td>'+new Date(user.created_at).toLocaleDateString()+'</td><td>'+roles+'</td><td>'+actions+'</td></tr>';
  }).join('')||'<tr><td colspan="4">No users found.</td></tr>';
  body.querySelectorAll('[data-remove-email]').forEach(button=>button.onclick=async()=>{
    if(!confirm('Remove the '+button.dataset.removeRole+' role from '+button.dataset.removeEmail+'?'))return;
    try{
      button.disabled=true;
      const {error}=await window.PILARK_CMS.client.rpc('cms_remove_role',{p_email:button.dataset.removeEmail,p_role_key:button.dataset.removeRole});
      if(error)throw error;
      await loadAdminAccess();
    }catch(err){button.disabled=false;alert('Role removal failed: '+err.message);}
  });
}

async function bootstrapAdmin(){
  const status=document.getElementById('bootstrapStatus');
  const button=document.getElementById('bootstrapAdminBtn');
  try{
    if(button)button.disabled=true;
    if(status)status.textContent='Activating Administrator access…';
    const {error}=await window.PILARK_CMS.client.rpc('cms_bootstrap_admin');
    if(error)throw error;
    if(status)status.textContent='Administrator access activated.';
    await loadAdminAccess();
    showView('settings');
  }catch(err){
    if(status)status.textContent=err.message||'Administrator activation failed.';
  }finally{
    if(button)button.disabled=false;
  }
}
function checkZohoConnectionOnCmsLogin(){
  const client=window.PILARK_CMS?.client;
  if(!client?.functions?.invoke)return;
  // Silent server-side check/refresh only; never open Zoho consent automatically.
  client.functions.invoke('zoho-mail-status',{body:{}})
    .then(({data,error})=>{
      if(error)console.warn('Zoho background connection check failed:',error.message||error);
      else window.dispatchEvent(new CustomEvent('pilark:zoho-status-checked',{detail:data||{connected:false}}));
    })
    .catch(err=>console.warn('Zoho background connection check failed:',err?.message||err));
}
function cloudReady(){return !!window.PILARK_CMS?.ready}
function load(){try{return JSON.parse(localStorage.getItem(KEY)||'{}')}catch{return {}}}
function activeData(){return cloudReady()?cloudState:load()}
async function loadCloudState(){if(!cloudReady())return false;cloudState=await window.PILARK_CMS.load()||{media:{},products:{},content:{}};return true}
async function cloudUpload(file,path){
  const c=window.PILARK_CMS.client;
  const {error}=await c.storage.from('website-media').upload(path,file,{upsert:true,cacheControl:'3600',contentType:file.type});
  if(error)throw error;
  const {data}=c.storage.from('website-media').getPublicUrl(path);
  return data.publicUrl;
}
async function saveMediaCloud(key,src){const {error}=await window.PILARK_CMS.client.from('site_media').upsert({key,src,updated_at:new Date().toISOString()});if(error)throw error;cloudState.media[key]=src}
async function saveProductCloud(id,record){
  const payload={...record,id,updated_at:new Date().toISOString()};
  const {error}=await window.PILARK_CMS.client.from('site_products').upsert(payload);
  if(error)throw error;
  cloudState.products[id]={...(cloudState.products[id]||{}),...payload,img:payload.image_url};
}
function productSlug(v){return String(v||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70)}
function defaultProductCategory(name){
  if(/grating/i.test(name))return 'FRP Grating';
  if(/manhole/i.test(name))return 'Manhole Covers';
  if(/cable/i.test(name))return 'Cable Management';
  if(/profile/i.test(name))return 'Structural FRP';
  if(/handrail|ladder/i.test(name))return 'Access & Safety';
  if(/rebar|mesh/i.test(name))return 'Reinforcement';
  if(/drain|septic/i.test(name))return 'Drainage & Septic';
  if(/sheet piling/i.test(name))return 'FRP Sheet Piling';
  return 'Other';
}
function productRecord(id,name,src){
  const row=cloudState.products?.[id]||{};
  return {id,title:row.title||name,category:row.category||defaultProductCategory(name),description:row.description||'',image_url:row.image_url||row.img||src,modal_image_url:row.modal_image_url||'',features:Array.isArray(row.features)?row.features:[],specifications:Array.isArray(row.specifications)?row.specifications:[],catalog_page:row.catalog_page||null,is_active:row.is_active!==false,sort_order:Number(row.sort_order??productDefaults.findIndex(x=>x[0]===id))};
}
function productField(v){return escapeHtml(String(v??''))}
async function uploadProductImage(file,id){
  if(!file)return '';
  if(!cloudReady())throw new Error('Connect to the CMS database before uploading product images.');
  if(!file.type.startsWith('image/'))throw new Error('Please select an image file.');
  if(file.size>8*1024*1024)throw new Error('Product images must be 8 MB or smaller.');
  return await cloudUpload(file,'products/'+id+'-'+Date.now()+'-'+file.name.replace(/[^a-z0-9._-]/gi,'-'));
}
async function saveProductEditor(card){
  const id=card.dataset.productId;
  const get=name=>card.querySelector('[name="'+name+'"]');
  const name=get('title').value.trim(),category=get('category').value.trim(),description=get('description').value.trim();
  if(!name||!category||!description)throw new Error('Product name, category and short description are required.');
  const old=productRecord(id,name,'');
  let image=old.image_url,modalImage=old.modal_image_url;
  const imageFile=get('image').files[0],modalFile=get('modal_image').files[0];
  if(imageFile)image=await uploadProductImage(imageFile,id);
  if(modalFile)modalImage=await uploadProductImage(modalFile,id+'-detail');
  if(!image)throw new Error('Please upload a product image.');
  const features=get('features').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const specifications=get('specifications').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(line=>{const i=line.indexOf('|');return i<0?[line,'']: [line.slice(0,i).trim(),line.slice(i+1).trim()]});
  const record={title:name,category,description,image_url:image,modal_image_url:modalImage||null,features,specifications,catalog_page:Number(get('catalog_page').value)||null,is_active:get('is_active').checked,sort_order:Number(get('sort_order').value)||0};
  await saveProductCloud(id,record);
  renderProducts(document.getElementById('productSearch')?.value||'');
}
function closeProductEditor(){
  const modal=document.getElementById('productEditModal');
  if(modal)modal.remove();
  document.body.classList.remove('product-editor-open');
}
function openProductEditor(row){
  closeProductEditor();
  const modal=document.createElement('div');
  modal.id='productEditModal';
  modal.className='product-edit-modal';
  modal.innerHTML='<div class="product-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="productEditModalTitle">'+
    '<div class="product-edit-modal-head"><div><span class="product-edit-kicker">PRODUCT MANAGEMENT</span><h2 id="productEditModalTitle">Edit '+productField(row.title)+'</h2></div><button type="button" class="product-edit-close" aria-label="Close editor">×</button></div>'+
    '<article class="product-edit-form-card" data-product-id="'+productField(row.id)+'"><div class="product-edit-form-grid">'+
    '<label>Product name *<input name="title" maxlength="120" value="'+productField(row.title)+'" required></label>'+
    '<label>Category *<input name="category" maxlength="80" value="'+productField(row.category)+'" required></label>'+
    '<label class="wide">Short description *<textarea name="description" rows="4" maxlength="1200" required>'+productField(row.description)+'</textarea></label>'+
    '<label class="wide">Features (one per line)<textarea name="features" rows="4">'+productField((row.features||[]).join('\n'))+'</textarea></label>'+
    '<label class="wide">Specifications (Label | Value, one per line)<textarea name="specifications" rows="5">'+productField((row.specifications||[]).map(x=>Array.isArray(x)?x.join(' | '):x).join('\n'))+'</textarea></label>'+
    '<label>Catalog page<input name="catalog_page" type="number" min="1" max="49" value="'+productField(row.catalog_page||'')+'"></label>'+
    '<label>Display order<input name="sort_order" type="number" min="0" value="'+productField(row.sort_order??0)+'"></label>'+
    '<label class="wide">Main product image<input name="image" type="file" accept="image/*"><small>Current: '+productField(row.image_url||'No image')+'</small></label>'+
    '<label class="wide">Popup / detail image (optional)<input name="modal_image" type="file" accept="image/*"><small>Current: '+productField(row.modal_image_url||'Uses main image if empty')+'</small></label>'+
    '<label class="wide product-publish-check"><input name="is_active" type="checkbox" '+(row.is_active?'checked':'')+'> Show on public website</label>'+
    '</div><div class="product-edit-modal-actions"><span data-product-status role="status"></span><button type="button" class="text-btn" data-cancel-product>Cancel</button><button type="button" class="save-btn" data-save-product>Save changes</button></div></article></div>';
  document.body.appendChild(modal);
  document.body.classList.add('product-editor-open');
  modal.querySelector('.product-edit-close')?.addEventListener('click',closeProductEditor);
  modal.querySelector('[data-cancel-product]')?.addEventListener('click',closeProductEditor);
  modal.addEventListener('click',e=>{if(e.target===modal)closeProductEditor();});
  modal.querySelector('[data-save-product]')?.addEventListener('click',async e=>{
    const btn=e.currentTarget,card=modal.querySelector('[data-product-id]'),status=modal.querySelector('[data-product-status]');
    btn.disabled=true;if(status)status.textContent='Saving product…';
    try{await saveProductEditor(card);closeProductEditor();updateStats();}
    catch(err){if(status)status.textContent='Save failed: '+(err.message||err);}
    finally{btn.disabled=false;}
  });
  modal.querySelector('[name="title"]')?.focus();
}
function renderProducts(query=''){
  const q=query.trim().toLowerCase();
  const rows=productDefaults.map(([id,name,src])=>productRecord(id,name,src));
  Object.values(cloudState.products||{}).forEach(row=>{
    if(row?.id&&row.title&&!rows.some(x=>x.id===row.id))rows.push(productRecord(row.id,row.title,row.image_url||row.img||''));
  });
  const list=rows.filter(row=>(row.title+' '+row.category+' '+row.description).toLowerCase().includes(q));
  const target=document.getElementById('productEditor');if(!target)return;
  target.innerHTML=list.map(row=>'<article class="product-edit-card"><div class="product-edit-thumb"><img src="'+productField(row.image_url)+'" alt="'+productField(row.title)+'"></div><div class="product-edit-body"><h3>'+productField(row.title)+'</h3><p>'+productField(row.category||'Uncategorized')+'</p><span class="product-edit-description">'+productField(row.description||'No short description yet.')+'</span><button type="button" class="save-btn product-edit-open" data-edit-product="'+productField(row.id)+'">Edit product</button></div></article>').join('')||'<p>No products match your search.</p>';
  target.querySelectorAll('[data-edit-product]').forEach(btn=>btn.addEventListener('click',()=>{
    const row=rows.find(x=>x.id===btn.dataset.editProduct);if(row)openProductEditor(row);
  }));
}

function initProductManagement(){
  const form=document.getElementById('newProductForm'),toggle=document.getElementById('addProductToggle'),status=document.getElementById('newProductStatus');
  toggle?.addEventListener('click',()=>{form.hidden=!form.hidden;});
  document.getElementById('cancelNewProduct')?.addEventListener('click',()=>{form.reset();form.hidden=true;if(status)status.textContent='';});
  form?.addEventListener('submit',async e=>{
    e.preventDefault();if(!cloudReady())return alert('CMS database is not connected.');
    const data=new FormData(form),title=String(data.get('title')||'').trim(),category=String(data.get('category')||'').trim(),description=String(data.get('description')||'').trim(),file=data.get('image');
    if(!title||!category||!description||!(file instanceof File)||!file.size)return alert('Complete the required fields and choose a product image.');
    let id=productSlug(title);if(!id)return alert('Please enter a valid product name.');
    if(cloudState.products[id]||productDefaults.some(p=>p[0]===id))id=id+'-'+Date.now().toString(36);
    const submit=form.querySelector('[type="submit"]');submit.disabled=true;if(status)status.textContent='Uploading and saving…';
    try{
      const image_url=await uploadProductImage(file,id),modalFile=data.get('modal_image');
      const modal_image_url=modalFile instanceof File&&modalFile.size?await uploadProductImage(modalFile,id+'-detail'):null;
      const features=String(data.get('features')||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
      const specifications=String(data.get('specifications')||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(line=>{const i=line.indexOf('|');return i<0?[line,'']:[line.slice(0,i).trim(),line.slice(i+1).trim()]});
      await saveProductCloud(id,{title,category,description,image_url,modal_image_url,features,specifications,catalog_page:Number(data.get('catalog_page'))||null,is_active:true,sort_order:Number(data.get('sort_order'))||100});
      form.reset();form.hidden=true;renderProducts(document.getElementById('productSearch')?.value||'');updateStats();if(status)status.textContent='Product published to the website.';
    }catch(err){if(status)status.textContent='Save failed: '+(err.message||err);}
    finally{submit.disabled=false;}
  });
}
async function saveContentCloud(section,data){const {error}=await window.PILARK_CMS.client.from('site_content').upsert({section,data,updated_at:new Date().toISOString()});if(error)throw error;cloudState.content[section]=data}
function save(data){localStorage.setItem(KEY,JSON.stringify(data))}
function getMedia(item){return activeData().media?.[item.key]||item.src}
function getProduct(id,src){return activeData().products?.[id]?.img||src}
function getContent(group,field,fallback){return activeData().content?.[group]?.[field]??fallback}
function upload(file,done){if(!file)return;if(cloudReady()){done(file);return;}if(file.size>3500000){alert('For local dashboard mode, please use an image below 3.5 MB.');return}const r=new FileReader();r.onload=()=>done(r.result);r.readAsDataURL(file)}

function mediaCard(item){const previewClass=(item.key==='navbarLogo'||item.key==='footerLogo')?'media-preview logo-preview':'media-preview';return '<article class="media-card"><div class="'+previewClass+'"><img src="'+getMedia(item)+'" alt=""></div><div class="media-card-body"><b>'+item.name+'</b><span>'+item.description+'</span><label class="upload-btn">Replace image<input type="file" accept="image/*" data-media="'+item.key+'"></label></div></article>'}
function renderMedia(){document.getElementById('mediaGrid').innerHTML=mediaDefaults.map(mediaCard).join('');document.getElementById('quickMedia').innerHTML=mediaDefaults.map(mediaCard).join('');bindUploads()}

function bindUploads(){
  document.querySelectorAll('input[data-media]').forEach(input=>input.onchange=e=>upload(e.target.files[0],async result=>{
    try{
      const key=e.target.dataset.media;
      if(cloudReady()){const src=await cloudUpload(result,'media/'+key+'-'+Date.now()+'-'+result.name.replace(/[^a-z0-9._-]/gi,'-'));await saveMediaCloud(key,src);}
      else {const d=load();d.media=d.media||{};d.media[key]=result;save(d);}
      renderMedia();updateStats();
    }catch(err){alert('Upload failed: '+err.message);}
  }));
  document.querySelectorAll('input[data-product]').forEach(input=>input.onchange=e=>upload(e.target.files[0],async result=>{
    try{
      const id=e.target.dataset.product;
      if(cloudReady()){const src=await cloudUpload(result,'products/'+id+'-'+Date.now()+'-'+result.name.replace(/[^a-z0-9._-]/gi,'-'));const row=productRecord(id,productDefaults.find(p=>p[0]===id)?.[1]||id,src);await saveProductCloud(id,{title:row.title,category:row.category,description:row.description,image_url:src,modal_image_url:row.modal_image_url||null,features:row.features,specifications:row.specifications,catalog_page:row.catalog_page,is_active:row.is_active,sort_order:row.sort_order});}
      else {const d=load();d.products=d.products||{};d.products[id]={img:result};save(d);}
      renderProducts(document.getElementById('productSearch')?.value||'');updateStats();
    }catch(err){alert('Upload failed: '+err.message);}
  }));
}

function renderContentEditor(){
  const el=document.getElementById('contentEditor');
  el.innerHTML=contentGroups.map(group=>{
    const fields=group.fields.map(([key,label,fallback,type])=>{
      const value=getContent(group.key,key,fallback).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
      return '<label>'+label+(type==='textarea'?'<textarea rows="3" data-field="'+key+'">'+value+'</textarea>':'<input data-field="'+key+'" value="'+value+'">')+'</label>';
    }).join('');
    return '<article class="content-card" data-group="'+group.key+'"><div class="content-card-head"><div><h3>'+group.title+'</h3><p>'+group.description+'</p></div></div><div class="content-fields">'+fields+'</div><div class="content-actions"><button type="button" class="reset-section-btn" data-reset-group="'+group.key+'">Reset section</button><button type="button" class="save-btn" data-save-group="'+group.key+'">Save changes</button></div><div class="content-status" data-status="'+group.key+'"></div></article>';
  }).join('');
  el.querySelectorAll('[data-save-group]').forEach(btn=>btn.onclick=()=>{
    const card=btn.closest('[data-group]'),group=card.dataset.group;
    const payload={};card.querySelectorAll('[data-field]').forEach(field=>payload[field.dataset.field]=field.value.trim());
    if(cloudReady()){saveContentCloud(group,payload).then(()=>{card.querySelector('[data-status]').textContent='Saved to cloud. The live website will use the new content.';updateStats();}).catch(err=>alert('Save failed: '+err.message));}
    else {const d=load();d.content=d.content||{};d.content[group]=payload;save(d);card.querySelector('[data-status]').textContent='Saved locally. Preview the website to see the update.';updateStats();}
  });
  el.querySelectorAll('[data-reset-group]').forEach(btn=>btn.onclick=()=>{
    const group=btn.dataset.resetGroup;
    if(cloudReady()){window.PILARK_CMS.client.from('site_content').delete().eq('section',group).then(({error})=>{if(error)throw error;delete cloudState.content[group];renderContentEditor();updateStats();}).catch(err=>alert('Reset failed: '+err.message));}
    else {const d=load();if(d.content)delete d.content[group];save(d);renderContentEditor();updateStats();}
  });
}

function updateStats(){
  const d=activeData();
  document.getElementById('productCount').textContent=productDefaults.length+Object.values(cloudState.products||{}).filter(p=>p?.title&&!productDefaults.some(d=>d[0]===p.id)).length;
  document.getElementById('mediaCount').textContent=mediaDefaults.length;
  const contentCount=Object.values(d.content||{}).reduce((n,g)=>n+Object.keys(g||{}).length,0);
  document.getElementById('contentCount').textContent=contentCount;
}

async function loadAdminChats(){
  if(!cloudReady())return;
  const c=window.PILARK_CMS.client;
  const {data,error}=await c.from('chat_conversations').select('id,visitor_name,visitor_email,current_page,status,created_at,updated_at').order('updated_at',{ascending:false}).limit(100);
  if(error){console.warn('Live chat load failed:',error.message);return;}
  adminChatState.conversations=data||[];

  // Load the newest message in each conversation, regardless of whether it
  // was sent by the visitor or by the admin.
  const conversationIds=(data||[]).map(x=>x.id);
  const lastMessageByConversation={};
  if(conversationIds.length){
    const {data:messages,error:messagesError}=await c
      .from('chat_messages')
      .select('conversation_id,message,created_at')
      .in('conversation_id',conversationIds)
      .order('created_at',{ascending:false});
    if(messagesError){
      console.warn('Live chat preview load failed:',messagesError.message);
    }else{
      (messages||[]).forEach(message=>{
        // Results are newest first, so keep only the first message per conversation.
        if(!lastMessageByConversation[message.conversation_id]){
          lastMessageByConversation[message.conversation_id]=message.message||'';
        }
      });
    }
  }

  const list=document.getElementById('adminChatList');
  if(list){list.innerHTML=(data||[]).map(x=>{
    const preview=lastMessageByConversation[x.id]||'No messages yet';
    return '<div class="admin-chat-row-wrap '+(adminChatState.selected?.id===x.id?'active':'')+'"><button class="admin-chat-row" data-chat-id="'+x.id+'"><span class="admin-chat-row-top"><b>'+escapeHtml(x.visitor_name||'Website visitor')+'</b><small>'+escapeHtml(x.status)+'</small></span><span>'+escapeHtml(x.visitor_email||'No email provided')+'</span><span class="admin-chat-preview" title="'+escapeHtml(preview)+'">'+escapeHtml(preview)+'</span><small>'+new Date(x.updated_at).toLocaleString()+'</small></button><button type="button" class="admin-chat-delete" data-delete-chat="'+x.id+'" aria-label="Delete conversation" title="Delete conversation">×</button></div>';
  }).join('')||'<div class="admin-chat-empty small"><b>No conversations yet</b><span>New visitor messages will appear here.</span></div>';list.querySelectorAll('[data-chat-id]').forEach(b=>b.onclick=()=>selectAdminChat(b.dataset.chatId));list.querySelectorAll('[data-delete-chat]').forEach(b=>b.onclick=async e=>{e.preventDefault();e.stopPropagation();const id=b.dataset.deleteChat;if(!confirm('Delete this entire conversation and all of its messages permanently?'))return;try{b.disabled=true;await deleteAdminChatConversation(id);}catch(err){b.disabled=false;alert('Delete failed: '+err.message);}});}
  const badge=document.getElementById('chatUnreadBadge');
  const openCount=(data||[]).filter(x=>x.status==='open').length;
  if(badge){badge.textContent=openCount;badge.hidden=!openCount;}
}
function escapeHtml(v){return String(v||'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));}
function isMobileChatViewport(){return window.matchMedia('(max-width:900px)').matches}
function setMobileChatOpen(open){
  const main=document.querySelector('.admin-main');
  const chatView=document.getElementById('view-chat');
  const shouldOpen=!!open&&isMobileChatViewport();
  // Keep chat layout state in sync when the chat view is restored directly.
  main?.classList.toggle('chat-mode',!!chatView?.classList.contains('active')||shouldOpen);
  main?.classList.toggle('mobile-chat-open',shouldOpen);
  document.body.classList.toggle('mobile-chat-open',shouldOpen);
}
async function selectAdminChat(id){
  const convo=adminChatState.conversations.find(x=>x.id===id);if(!convo)return;
  adminChatState.selected=convo;
  await loadAdminChats();
  document.getElementById('adminChatEmpty').hidden=true;document.getElementById('adminChatThread').hidden=false;
  document.getElementById('adminChatName').textContent=convo.visitor_name||'Website visitor';
  document.getElementById('adminChatMeta').textContent=(convo.visitor_email||'No email provided')+(convo.current_page?' · '+convo.current_page:'');
  document.getElementById('adminChatStatus').value=convo.status;
  // Reveal the mobile thread before measuring its message viewport so long
  // conversations scroll inside the message pane instead of expanding the page.
  setMobileChatOpen(true);
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  await loadAdminChatMessages();
}
async function loadAdminChatMessages(){
  const convo=adminChatState.selected;if(!convo||!cloudReady())return;
  const {data,error}=await window.PILARK_CMS.client.from('chat_messages').select('id,sender_type,message,created_at').eq('conversation_id',convo.id).order('created_at',{ascending:true});
  if(error){console.warn('Chat messages load failed:',error.message);return;}
  const box=document.getElementById('adminChatMessages');if(!box)return;

  // This function is also called by the 5-second inbox refresh. Do not force
  // the operator back to the bottom while they are reading older messages.
  const previousScrollHeight=box.scrollHeight;
  const previousScrollTop=box.scrollTop;
  const hadMessages=box.children.length>0;
  const wasNearBottom=!hadMessages || (previousScrollHeight-previousScrollTop-box.clientHeight<56);

  box.innerHTML=(data||[]).map(m=>'<div class="admin-msg '+(m.sender_type==='admin'?'admin':'visitor')+'" data-message-id="'+m.id+'"><div class="admin-msg-text">'+escapeHtml(m.message)+'</div><div class="admin-msg-foot"><small>'+new Date(m.created_at).toLocaleString()+'</small><button type="button" class="admin-msg-delete" data-delete-message="'+m.id+'" aria-label="Delete message" title="Delete message">Delete</button></div></div>').join('');
  box.querySelectorAll('[data-delete-message]').forEach(btn=>btn.onclick=async()=>{const id=btn.dataset.deleteMessage;if(!confirm('Delete this message permanently?'))return;try{await deleteAdminChatMessage(id);}catch(err){alert('Delete failed: '+err.message);}});

  if(wasNearBottom){
    box.scrollTop=box.scrollHeight;
  }else{
    // Preserve the reader's exact viewport position during background refresh.
    box.scrollTop=previousScrollTop+(box.scrollHeight-previousScrollHeight);
  }
}
async function deleteAdminChatConversation(conversationId){
  if(!cloudReady())return;
  const c=window.PILARK_CMS.client;
  // Remove child messages first so this also works when the database does not
  // have ON DELETE CASCADE configured for chat_messages.
  const {error:messagesError}=await c.from('chat_messages').delete().eq('conversation_id',conversationId);
  if(messagesError)throw messagesError;
  const {error:conversationError}=await c.from('chat_conversations').delete().eq('id',conversationId);
  if(conversationError)throw conversationError;
  if(adminChatState.selected?.id===conversationId){
    adminChatState.selected=null;
    const thread=document.getElementById('adminChatThread');
    const empty=document.getElementById('adminChatEmpty');
    if(thread)thread.hidden=true;
    if(empty)empty.hidden=false;
    setMobileChatOpen(false);
  }
  await loadAdminChats();
}
async function deleteAdminChatMessage(messageId){
  const convo=adminChatState.selected;if(!convo)return;
  const {error}=await window.PILARK_CMS.client.from('chat_messages').delete().eq('id',messageId).eq('conversation_id',convo.id);
  if(error)throw error;
  await window.PILARK_CMS.client.from('chat_conversations').update({updated_at:new Date().toISOString()}).eq('id',convo.id);
  convo.updated_at=new Date().toISOString();
  await loadAdminChatMessages();
  await loadAdminChats();
}
async function sendAdminChatMessage(message){
  const convo=adminChatState.selected;if(!convo)return;
  const {error}=await window.PILARK_CMS.client.from('chat_messages').insert({conversation_id:convo.id,sender_type:'admin',message});if(error)throw error;
  await window.PILARK_CMS.client.from('chat_conversations').update({status:'pending',updated_at:new Date().toISOString()}).eq('id',convo.id);
  convo.status='pending';
  await loadAdminChatMessages();
  // Sending a reply is an explicit operator action: always reveal the newest message.
  const box=document.getElementById('adminChatMessages');
  if(box){
    box.scrollTop=box.scrollHeight;
    requestAnimationFrame(()=>{ box.scrollTop=box.scrollHeight; });
    setTimeout(()=>{ box.scrollTop=box.scrollHeight; },0);
  }
  await loadAdminChats();
}

const SIDEBAR_MENU_KEY='pilarkSidebarMenusV1';
function setSidebarMenu(group,open){
  const parent=document.querySelector('[data-menu-toggle="'+group+'"]');
  const children=document.querySelector('[data-menu-children="'+group+'"]');
  if(!parent||!children)return;
  parent.setAttribute('aria-expanded',String(open));
  parent.classList.toggle('open',open);
  children.hidden=!open;
  children.classList.toggle('open',open);
}
function initSidebarMenus(){
  document.querySelectorAll('[data-menu-toggle]').forEach(btn=>{
    btn.onclick=()=>{
      const group=btn.dataset.menuToggle;
      const open=btn.getAttribute('aria-expanded')!=='true';
      setSidebarMenu(group,open);
      try{
        const saved=JSON.parse(localStorage.getItem(SIDEBAR_MENU_KEY)||'{}');
        saved[group]=open;
        localStorage.setItem(SIDEBAR_MENU_KEY,JSON.stringify(saved));
      }catch(_){}
    };
  });
  let saved={};
  try{saved=JSON.parse(localStorage.getItem(SIDEBAR_MENU_KEY)||'{}')||{};}catch(_){}
  document.querySelectorAll('[data-menu-toggle]').forEach(btn=>{
    const group=btn.dataset.menuToggle;
    setSidebarMenu(group,group==='virtual-office'?saved[group]!==false:saved[group]===true);
  });
}
function openSidebarForView(view){
  const parent=document.querySelector('.side-link[data-view="'+view+'"]')?.closest('[data-menu-group]');
  if(parent){
    const group=parent.dataset.menuGroup;
    setSidebarMenu(group,true);
    try{
      const saved=JSON.parse(localStorage.getItem(SIDEBAR_MENU_KEY)||'{}')||{};
      saved[group]=true;
      localStorage.setItem(SIDEBAR_MENU_KEY,JSON.stringify(saved));
    }catch(_){}
  }
}


const RESEARCH_MONTH_LABELS=['Agt 2026','Sept 2026','Okt 2026','Nov 2026','Des 2026','Jan 2027','Feb 2027','Mar 2027','Apr 2027','Mei 2027','Jun 2027','Jul 2027','Agt 2027','Sept 2027','Nov 2027','Des 2027','Jan 2028','Feb 2028','Mar 2028'];
const RESEARCH_MONTHS=RESEARCH_MONTH_LABELS.map((label,i)=>({label,start:i*4+1,end:i*4+4}));
let researchScheduleState={items:[],filtered:[],loaded:false};
let researchScheduleInteraction={moveId:null};

function researchStatusLabel(status){
  return ({planned:'Planned',in_progress:'In progress',completed:'Completed',on_hold:'On hold'})[status]||status||'Planned';
}
function researchEscape(v){return escapeHtml(v==null?'':v)}
function researchRenderHeader(){
  const head=document.getElementById('researchGanttHead'); if(!head)return;
  head.innerHTML='<tr><th class="research-fixed-code">Code</th><th class="research-fixed-name">Activity / Work Breakdown</th><th class="research-fixed-meta">Status</th><th class="research-fixed-meta">Progress</th><th class="research-fixed-meta">PIC</th>'+RESEARCH_MONTHS.map(m=>'<th class="research-month" colspan="4">'+researchEscape(m.label)+'</th>').join('')+'</tr><tr><th></th><th></th><th></th><th></th><th></th>'+Array.from({length:76},(_,i)=>'<th class="research-week">'+(i+1)+'</th>').join('')+'</tr>';
}
function researchApplyFilters(){
  const q=(document.getElementById('researchSearch')?.value||'').trim().toLowerCase();
  const status=document.getElementById('researchStatusFilter')?.value||'';
  const level=document.getElementById('researchLevelFilter')?.value||'';
  researchScheduleState.filtered=researchScheduleState.items.filter(x=>{
    const hay=(x.code+' '+x.name+' '+(x.assignee||'')).toLowerCase();
    return (!q||hay.includes(q))&&(!status||(x.calculated_status||researchStatusFromSchedule(x))===status)&&(!level||x.item_type===level);
  }).sort((a,b)=>{
    // Render the WBS in true hierarchy order: 1 → 1.1 → 1.1.1 → 1.1.2 → 1.2 …
    // rather than relying on database insertion/sort_order, which can put a
    // newly inserted work package after its child tasks.
    const parseCode=value=>String(value||'').split('.').map(part=>{
      const n=Number(part);
      return Number.isFinite(n)?n:part.toLowerCase();
    });
    const aa=parseCode(a.code),bb=parseCode(b.code);
    const length=Math.max(aa.length,bb.length);
    for(let i=0;i<length;i++){
      if(i>=aa.length)return -1;
      if(i>=bb.length)return 1;
      if(aa[i]===bb[i])continue;
      if(typeof aa[i]==='number'&&typeof bb[i]==='number')return aa[i]-bb[i];
      return String(aa[i]).localeCompare(String(bb[i]));
    }
    return 0;
  });
  researchRenderRows();
}
function researchRenderRows(){
  const body=document.getElementById('researchGanttBody'); if(!body)return;
  const items=researchScheduleState.filtered;
  body.innerHTML=items.map(x=>{
    const isGroup=Number(x.level||3)===1||x.item_type==='group';
    const bar=isGroup
      ? Array.from({length:76},(_,i)=>{
          const selected=researchScheduleInteraction.moveId===x.id;
          return '<td class="research-week-cell research-parent-fill'+(selected?' move-selected':'')+'" data-research-week="'+(i+1)+'" data-research-id="'+x.id+'" title="Parent task — schedule is represented by child tasks."></td>';
        }).join('')
      : (x.start_week&&x.end_week)?Array.from({length:76},(_,i)=>{
          const w=i+1, active=w>=x.start_week&&w<=x.end_week;
          const selected=researchScheduleInteraction.moveId===x.id;
          return '<td class="research-week-cell '+(active?'active '+(x.item_type==='work_package'?'package-bar':'task-bar'):'')+(selected?' move-selected':'')+'" data-research-week="'+w+'" data-research-id="'+x.id+'" title="'+(active?'Click to select this activity for moving.':'Click to move selected activity here.')+'"></td>';
        }).join('')
      : Array.from({length:76},(_,i)=>'<td class="research-week-cell" data-research-week="'+(i+1)+'" data-research-id="'+x.id+'" title="Click to place this activity here."></td>').join('');
    const indent=Math.max(0,(Number(x.level||3)-1)*16);
    return '<tr class="research-row research-'+researchEscape(x.item_type)+'" data-research-id="'+x.id+'">'+
      '<td class="research-code">'+researchEscape(x.code)+'</td>'+
      '<td class="research-name"><button type="button" class="research-edit-link" data-research-edit="'+x.id+'"><span style="padding-left:'+indent+'px">'+researchEscape(x.name)+'</span></button></td>'+
      '<td class="research-status"><span class="research-status-pill '+researchEscape(x.calculated_status||researchStatusFromSchedule(x))+'">'+researchStatusLabel(x.calculated_status||researchStatusFromSchedule(x))+'</span></td>'+
      '<td class="research-progress"><div class="research-progress-editor '+(Number(x.level||3)<3?'auto-progress':'')+'"><span class="research-progress-value">'+Number(x.calculated_progress??researchDateProgress(x)).toFixed(0)+'%</span></div></td>'+
      '<td class="research-pic"><input class="research-pic-input" data-research-pic="'+x.id+'" value="'+researchEscape(x.assignee||'')+'" placeholder="PIC" aria-label="PIC for '+researchEscape(x.code)+'"></td>'+bar+'</tr>';
  }).join('')||'<tr><td colspan="81" class="research-empty">No research activities match the current filters.</td></tr>';
  document.querySelectorAll('[data-research-edit]').forEach(b=>b.onclick=()=>researchOpenModal(b.dataset.researchEdit));
  const scheduled=researchScheduleState.items.filter(x=>x.start_week&&x.end_week).length;
  const completed=researchScheduleState.items.length?Math.round(researchScheduleState.items.reduce((a,x)=>a+Number(x.calculated_progress??researchDateProgress(x)),0)/researchScheduleState.items.length):0;
  document.getElementById('researchMetricTotal').textContent=researchScheduleState.items.length;
  document.getElementById('researchMetricScheduled').textContent=scheduled;
  document.getElementById('researchMetricCompleted').textContent=completed+'%';
}
async function researchPersistRow(id,payload){
  const result=await window.PILARK_CMS.client.from('research_schedule_items')
    .update({...payload,updated_at:new Date().toISOString()})
    .eq('id',id)
    .select('id,code,name,item_type,level,start_week,end_week,duration_weeks,status,progress,assignee,notes,priority,deliverable,dependency,document_url,budget,result_summary,risk')
    .single();
  if(result.error)throw result.error;
  const idx=researchScheduleState.items.findIndex(x=>x.id===id);
  if(idx>=0)researchScheduleState.items[idx]=result.data;
  researchScheduleState.filtered=researchScheduleState.filtered.map(x=>x.id===id?result.data:x);
  return result.data;
}
const RESEARCH_PLAN_START_YEAR=2026;
const RESEARCH_PLAN_START_MONTH=7; // August, zero-based
function researchCurrentPlanWeek(date=new Date()){
  const y=date.getFullYear(),m=date.getMonth(),d=date.getDate();
  const monthOffset=(y-RESEARCH_PLAN_START_YEAR)*12+(m-RESEARCH_PLAN_START_MONTH);
  if(monthOffset<0)return 0;
  return Math.max(1,monthOffset*4+Math.min(4,Math.ceil(d/7)));
}
function researchDateProgress(item,date=new Date()){
  const start=Number(item.start_week),end=Number(item.end_week);
  if(!start||!end||end<start)return 0;
  const currentWeek=researchCurrentPlanWeek(date);
  if(currentWeek<start)return 0;
  if(currentWeek>=end)return 100;
  const duration=end-start+1;
  const elapsed=currentWeek-start+1;
  return Math.round(Math.max(0,Math.min(100,(elapsed/duration)*100)));
}
function researchStatusFromSchedule(item,date=new Date()){
  const progress=researchDateProgress(item,date);
  const start=Number(item.start_week);
  const currentWeek=researchCurrentPlanWeek(date);
  if(progress>=100)return 'completed';
  if(start&&currentWeek>=start)return 'in_progress';
  return 'planned';
}
function researchApplyCalculatedProgress(){
  const now=new Date();
  researchScheduleState.items.forEach(item=>{
    item.calculated_progress=researchDateProgress(item,now);
    item.calculated_status=researchStatusFromSchedule(item,now);
  });
}
function researchRecalculateParents(){
  const items=researchScheduleState.items;
  const byCode=new Map(items.map(x=>[String(x.code||''),x]));
  // Three-level hierarchy:
  // Level 3 task -> calculated directly from its schedule.
  // Level 2 sub-child -> average of its level 3 child tasks.
  // Level 1 parent -> average of its level 2 sub-child tasks.
  const updateLevel=(level)=>{
    items.filter(x=>Number(x.level||3)===level).forEach(parent=>{
      const prefix=String(parent.code||'')+'.';
      const children=items.filter(x=>{
        const childCode=String(x.code||'');
        return Number(x.level||3)===level+1 && childCode.startsWith(prefix);
      });
      if(children.length){
        const total=children.reduce((sum,x)=>sum+Number(x.calculated_progress??researchDateProgress(x)),0);
        parent.calculated_progress=Math.round(total/children.length);
        parent.calculated_status=parent.calculated_progress>=100?'completed':parent.calculated_progress>0?'in_progress':'planned';
      }else{
        // A work package can legitimately have no level-3 children.
        // In that case its own planned schedule remains the source of truth
        // instead of being reset to 0%.
        parent.calculated_progress=researchDateProgress(parent);
        parent.calculated_status=researchStatusFromSchedule(parent);
      }
    });
  };
  updateLevel(2);
  updateLevel(1);
}
async function researchSyncScheduleBounds(){
  const items=researchScheduleState.items;
  const syncLevel=level=>{
    const parents=items.filter(x=>Number(x.level||3)===level);
    return parents.reduce((changed,parent)=>{
      const prefix=String(parent.code||'')+'.';
      const children=items.filter(x=>{
        const childCode=String(x.code||'');
        return Number(x.level||3)===level+1 &&
          childCode.startsWith(prefix) &&
          Number(x.start_week)>0 &&
          Number(x.end_week)>=Number(x.start_week);
      });
      if(!children.length)return changed;
      const start=Math.min(...children.map(x=>Number(x.start_week)));
      const end=Math.max(...children.map(x=>Number(x.end_week)));
      const duration=end-start+1;
      if(Number(parent.start_week)===start && Number(parent.end_week)===end && Number(parent.duration_weeks)===duration)return changed;
      parent.start_week=start;
      parent.end_week=end;
      parent.duration_weeks=duration;
      changed.push(parent);
      return changed;
    },[]);
  };

  const changedParents=[...syncLevel(2),...syncLevel(1)];
  for(const parent of changedParents){
    const result=await window.PILARK_CMS.client
      .from('research_schedule_items')
      .update({
        start_week:parent.start_week,
        end_week:parent.end_week,
        duration_weeks:parent.duration_weeks,
        updated_at:new Date().toISOString()
      })
      .eq('id',parent.id)
      .select('id,code,name,item_type,level,start_week,end_week,duration_weeks,status,progress,assignee,notes,priority,deliverable,dependency,document_url,budget,result_summary,risk')
      .single();
    if(result.error)throw result.error;
    const idx=items.findIndex(x=>x.id===parent.id);
    if(idx>=0)items[idx]=result.data;
  }
  return changedParents.length;
}
async function researchQuickUpdate(id,payload){
  const item=researchScheduleState.items.find(x=>x.id===id);
  if(!item)return false;
  const statusEl=document.getElementById('researchScheduleStatus');
  if(statusEl)statusEl.textContent='Saving…';
  try{
    const next={...payload};
    if(Object.prototype.hasOwnProperty.call(next,'progress') && Number(item.level||3)>=3){
      next.progress=Math.max(0,Math.min(100,Number(next.progress)||0));
      next.status=researchStatusFromProgress(next.progress);
    }
    await researchPersistRow(id,next);
    if(Object.prototype.hasOwnProperty.call(next,'start_week') ||
       Object.prototype.hasOwnProperty.call(next,'end_week') ||
       Object.prototype.hasOwnProperty.call(next,'duration_weeks')){
      await researchSyncScheduleBounds();
    }
    researchApplyCalculatedProgress();
    researchRecalculateParents();
    researchRenderRows();
    if(statusEl)statusEl.textContent='';
    return true;
  }catch(err){
    if(statusEl)statusEl.textContent='Save failed: '+err.message;
    return false;
  }
}
function researchHandleWeekClick(cell){
  const id=cell.dataset.researchId, week=Number(cell.dataset.researchWeek);
  if(!week)return;
  if(researchScheduleInteraction.moveId){
    const selected=researchScheduleState.items.find(x=>x.id===researchScheduleInteraction.moveId);
    if(selected){
      const duration=Math.max(1,Number(selected.duration_weeks)||((selected.end_week&&selected.start_week)?selected.end_week-selected.start_week+1:1));
      const end=Math.min(76,week+duration-1);
      const start=Math.max(1,end-duration+1);
      researchScheduleInteraction.moveId=null;
      researchQuickUpdate(selected.id,{start_week:start,end_week:end,duration_weeks:end-start+1});
    }
    return;
  }
  const item=researchScheduleState.items.find(x=>x.id===id);
  if(!item)return;
  if(item.start_week&&item.end_week&&week>=item.start_week&&week<=item.end_week){
    researchScheduleInteraction.moveId=id;
    researchRenderRows();
    const status=document.getElementById('researchScheduleStatus');
    if(status)status.textContent='Move selected: click the new start week anywhere on this activity row.';
  }
}
async function researchSavePicInput(input){
  const id=input.dataset.researchPic;
  const item=researchScheduleState.items.find(x=>x.id===id);
  if(!item)return;
  const value=input.value.trim();
  if(value===(item.assignee||''))return;
  await researchQuickUpdate(id,{assignee:value||null});
}
async function loadResearchSchedule(){
  if(!cloudReady()||!hasAdminPermission('research.manage'))return;
  const status=document.getElementById('researchScheduleStatus');
  if(status)status.textContent='Loading research schedule…';
  const {data,error}=await window.PILARK_CMS.client.from('research_schedule_items').select('id,code,name,item_type,level,start_week,end_week,duration_weeks,status,progress,assignee,notes,priority,deliverable,dependency,document_url,budget,result_summary,risk').order('sort_order',{ascending:true});
  if(error){if(status)status.textContent='Unable to load research schedule: '+error.message;return;}
  researchScheduleState.items=data||[]; researchScheduleState.loaded=true;
  await researchSyncScheduleBounds();
  researchApplyCalculatedProgress();
  researchRecalculateParents();
  researchApplyFilters();
  if(status)status.textContent='';
}
function researchOpenModal(id){
  const modal=document.getElementById('researchActivityModal'); if(!modal)return;
  const item=researchScheduleState.items.find(x=>x.id===id);
  const title=document.getElementById('researchActivityTitle');
  if(item){
    title.textContent='Edit Activity';
    document.getElementById('researchActivityId').value=item.id;
    document.getElementById('researchActivityCode').value=item.code||'';
    document.getElementById('researchActivityName').value=item.name||'';
    document.getElementById('researchActivityLevel').value=String(item.level||3);
    document.getElementById('researchActivityStart').value=item.start_week||'';
    document.getElementById('researchActivityEnd').value=item.end_week||'';
    document.getElementById('researchActivityStatus').value=item.calculated_status||researchStatusFromSchedule(item);
    document.getElementById('researchActivityProgress').value=Number(item.calculated_progress??researchDateProgress(item));
    document.getElementById('researchActivityAssignee').value=item.assignee||'';
    document.getElementById('researchActivityPriority').value=item.priority||'normal';
    document.getElementById('researchActivityDeliverable').value=item.deliverable||'';
    document.getElementById('researchActivityDependency').value=item.dependency||'';
    document.getElementById('researchActivityDocumentUrl').value=item.document_url||'';
    document.getElementById('researchActivityBudget').value=item.budget??'';
    document.getElementById('researchActivityRisk').value=item.risk||'';
    document.getElementById('researchActivityResult').value=item.result_summary||'';
    document.getElementById('researchActivityNotes').value=item.notes||'';
  }else{
    title.textContent='Add Activity';
    document.getElementById('researchActivityForm').reset();
    document.getElementById('researchActivityId').value='';
    document.getElementById('researchActivityLevel').value='3';
    document.getElementById('researchActivityStatus').value='planned';
    document.getElementById('researchActivityProgress').value='0';
  }
  const progressInput=document.getElementById('researchActivityProgress');
  if(progressInput){
    progressInput.disabled=true;
    progressInput.title='Calculated automatically from the planned schedule and current week.';
  }
  const statusInput=document.getElementById('researchActivityStatus');
  if(statusInput){
    statusInput.disabled=true;
    statusInput.title='Calculated automatically from the planned schedule and current week.';
  }
  modal.hidden=false;
}
function researchCloseModal(){const m=document.getElementById('researchActivityModal');if(m)m.hidden=true}
async function researchSaveActivity(e){
  e.preventDefault();
  const id=document.getElementById('researchActivityId').value||null;
  const start=Number(document.getElementById('researchActivityStart').value)||null;
  const end=Number(document.getElementById('researchActivityEnd').value)||null;
  if(start&&end&&end<start){alert('End week cannot be earlier than start week.');return;}
  const payload={
    code:document.getElementById('researchActivityCode').value.trim(),
    name:document.getElementById('researchActivityName').value.trim(),
    level:Number(document.getElementById('researchActivityLevel').value)||3,
    item_type:Number(document.getElementById('researchActivityLevel').value)===1?'group':Number(document.getElementById('researchActivityLevel').value)===2?'work_package':'task',
    start_week:start,end_week:end,duration_weeks:start&&end?end-start+1:null,
    status:'planned',
    priority:document.getElementById('researchActivityPriority').value,
    deliverable:document.getElementById('researchActivityDeliverable').value.trim()||null,
    dependency:document.getElementById('researchActivityDependency').value.trim()||null,
    document_url:document.getElementById('researchActivityDocumentUrl').value.trim()||null,
    budget:Number(document.getElementById('researchActivityBudget').value)||null,
    result_summary:document.getElementById('researchActivityResult').value.trim()||null,
    risk:document.getElementById('researchActivityRisk').value.trim()||null,
    assignee:document.getElementById('researchActivityAssignee').value.trim()||null,
    notes:document.getElementById('researchActivityNotes').value.trim()||null,
    updated_at:new Date().toISOString()
  };
  if(!payload.code||!payload.name){alert('Code and activity name are required.');return;}
  const status=document.getElementById('researchScheduleStatus');
  try{
    if(status)status.textContent='Saving…';
    const c=window.PILARK_CMS.client;
    const result=id?await c.from('research_schedule_items').update(payload).eq('id',id):await c.from('research_schedule_items').insert(payload);
    if(result.error)throw result.error;
    researchCloseModal();
    await loadResearchSchedule();
    await researchRecalculateParents();
    researchRenderRows();
  }catch(err){if(status)status.textContent='Save failed: '+err.message;}
}
function researchStartProgressClock(){
  if(window.__researchProgressClock)clearInterval(window.__researchProgressClock);
  window.__researchProgressClock=setInterval(()=>{
    if(researchScheduleState.loaded){
      researchApplyCalculatedProgress();
      researchRecalculateParents();
      researchRenderRows();
    }
  },60000);
}
function initResearchSchedule(){
  researchRenderHeader();
  document.getElementById('researchSearch')?.addEventListener('input',researchApplyFilters);
  document.getElementById('researchStatusFilter')?.addEventListener('change',researchApplyFilters);
  document.getElementById('researchLevelFilter')?.addEventListener('change',researchApplyFilters);
  document.getElementById('researchAddBtn')?.addEventListener('click',()=>researchOpenModal(null));
  researchStartProgressClock();
  document.getElementById('researchGanttBody')?.addEventListener('click',e=>{
    const pic=e.target.closest('[data-research-pic]');
    if(pic)return;
    const cell=e.target.closest('[data-research-week]');
    if(cell)researchHandleWeekClick(cell);
  });
  document.getElementById('researchGanttBody')?.addEventListener('keydown',e=>{
    const pic=e.target.closest('[data-research-pic]');
    if(pic&&e.key==='Enter'){e.preventDefault();pic.blur();}
  });
  document.getElementById('researchGanttBody')?.addEventListener('blur',e=>{
    const pic=e.target.closest('[data-research-pic]');
    if(pic)researchSavePicInput(pic);
  },true);
  document.getElementById('researchActivityForm')?.addEventListener('submit',researchSaveActivity);
  document.getElementById('researchActivityClose')?.addEventListener('click',researchCloseModal);
  document.getElementById('researchActivityCancel')?.addEventListener('click',researchCloseModal);
  document.querySelectorAll('[data-research-close]').forEach(x=>x.addEventListener('click',researchCloseModal));
}

function showView(name){
  if(!hasViewAccess(name))return;
  const host=document.getElementById('adminViewHost')||document.querySelector('.admin-main');
  const views=[...document.querySelectorAll('.view')];
  views.forEach(v=>{
    const isActive=v.id==='view-'+name;
    if(host && v.parentElement!==host)host.appendChild(v);
    v.classList.toggle('active',isActive);
    v.hidden=!isActive;
    // Let the view's layout CSS control display (Chat/WhatsApp need grid/flex, not forced block).
    v.style.removeProperty('display');
  });
  // The desktop workspace uses .admin-main as the scroll container.
  // Reset that container to the top when switching modules so every child page
  // always opens from its own top, rather than inheriting the previous module's
  // scroll position.
  const resetWorkspaceScroll=()=>{
    const mainScroll=document.querySelector('.admin-main');
    if(mainScroll){
      mainScroll.scrollTop=0;
      mainScroll.scrollTo({top:0,left:0,behavior:'auto'});
    }
    if(host){
      host.scrollTop=0;
      host.scrollTo?.({top:0,left:0,behavior:'auto'});
    }
    window.scrollTo({top:0,left:0,behavior:'auto'});
  };
  // Reset after the new view has been inserted/rendered as well as immediately.
  // This prevents the browser from restoring the previous scroll position when
  // a tall view replaces a shorter one.
  resetWorkspaceScroll();
  requestAnimationFrame(()=>requestAnimationFrame(resetWorkspaceScroll));
  document.querySelectorAll('.side-link').forEach(b=>b.classList.toggle('active',b.dataset.view===name));
  openSidebarForView(name);
  const main=document.querySelector('.admin-main');
  main?.classList.toggle('chat-mode',name==='chat');
  main?.classList.toggle('whatsapp-mode',name==='whatsapp');
  if(name!=='chat')setMobileChatOpen(false);
  if(name==='general-ledger')window.initGeneralLedger?.(); if(name==='transaction-input')window.initTransactionInput?.();
  if(name==='virtual-office')window.initVirtualOffice?.();
  document.getElementById('pageTitle').textContent={'virtual-office':'AI Virtual Office',dashboard:'Website overview',media:'Media Library',products:'Product thumbnails',sections:'Website Content',chat:'Live Chat',whatsapp:'WhatsApp Center',sales:'Sales',purchase:'Purchase',inventory:'Inventory',accounting:'Accounting', 'erp-overview':'ERP Overview', settings:'User Access', 'research-schedule':'Schedule', 'company-letters':'Company Letters', 'document-register':'Document Register', 'odoo-director-dashboard':'Director Dashboard', 'general-ledger':'General Ledger', 'transaction-input':'Expense Center'}[name]||'PILARK Admin';
  // Finance modules use the top-right action slot for data refresh instead of
  // the Preview Website button position. Non-finance pages keep Preview Website.
  const topbarAction=document.getElementById('topbarAction');
  const financeRefreshMap={
    'virtual-office':'virtualOfficeRefresh',
    chat:'__liveChatRefresh',
    whatsapp:'__whatsappCenterRefresh',
    'company-letters':'salesRefresh',
    'document-register':'documentRegisterRefresh',
    'erp-overview':'erpDashboardRefresh',
    'odoo-director-dashboard':'odooDirectorRefresh',
    'general-ledger':'generalLedgerRefresh', 'transaction-input':'transactionInputRefresh',
    sales:'salesRefresh',
    purchase:'purchaseRefresh',
    inventory:'inventoryRefresh',
    accounting:'accountingRefresh',
    'research-schedule':'researchScheduleRefresh'
  };
  if(topbarAction){
    const refreshId=financeRefreshMap[name];
    topbarAction.textContent=refreshId?'Refresh Data ↻':'Preview website ↗';
    topbarAction.classList.toggle('finance-refresh-btn',!!refreshId);
    topbarAction.onclick=null;
    if(refreshId){
      topbarAction.onclick=async()=>{
        topbarAction.disabled=true;
        const originalLabel=topbarAction.textContent;
        topbarAction.textContent='Refreshing…';
        try{
          if(name==='chat'){
            await loadAdminChats();
            if(adminChatState.selected) await loadAdminChatMessages();
          }else if(name==='whatsapp'){
            await new Promise((resolve,reject)=>{
              let settled=false;
              const done=(error)=>{if(settled)return;settled=true;error?reject(error):resolve();};
              window.dispatchEvent(new CustomEvent('pilark:refresh-view',{detail:{view:name,done}}));
              window.setTimeout(()=>done(new Error('WhatsApp refresh handler did not respond.')),10000);
            });
          }else if(name==='research-schedule'){
            await loadResearchSchedule();
          }else{
            await new Promise((resolve,reject)=>{
              let settled=false;
              const done=(error)=>{
                if(settled)return;
                settled=true;
                error?reject(error):resolve();
              };
              window.dispatchEvent(new CustomEvent('pilark:refresh-view',{detail:{view:name,done}}));
              window.setTimeout(()=>done(new Error('Refresh handler did not respond.')),10000);
            });
          }
        }catch(err){
          console.warn('Refresh failed:',err);
        }finally{
          topbarAction.disabled=false;
          topbarAction.textContent=originalLabel;
        }
        return false;
      };
    }else{
      topbarAction.onclick=()=>window.open('index.html','_blank','noopener');
    }
  }
  // Sidebar navigation should always open Sales/Purchase at their Overview tab.
  // The module tab state is local to the current DOM, so without resetting it here,
  // returning from Quotations/RFQs could leave the panel hidden while Overview
  // still appears visually active.
  if(name==='sales'){
    const salesView=document.getElementById('view-sales');
    salesView?.querySelector('.section-intro')?.removeAttribute('hidden');
    salesView?.querySelector('.sales-tabs')?.removeAttribute('hidden');
    document.querySelectorAll('[data-sales-tab]').forEach(b=>b.classList.toggle('active',b.dataset.salesTab==='overview'));
    document.querySelectorAll('[data-sales-panel]').forEach(p=>{
      const active=p.dataset.salesPanel==='overview';
      if(active){p.hidden=false;p.removeAttribute('hidden');p.style.setProperty('display','block','important');}
      else{p.hidden=true;p.setAttribute('hidden','');p.style.setProperty('display','none','important');}
    });
  }
  if(name==='purchase'){
    document.querySelectorAll('[data-purchase-tab]').forEach(b=>b.classList.toggle('active',b.dataset.purchaseTab==='overview'));
    document.querySelectorAll('[data-purchase-panel]').forEach(p=>{
      const active=p.dataset.purchasePanel==='overview';
      if(active){p.hidden=false;p.removeAttribute('hidden');p.style.setProperty('display','block','important');}
      else{p.hidden=true;p.setAttribute('hidden','');p.style.setProperty('display','none','important');}
    });
  }
  if(name==='chat') loadAdminChats();
  if(name==='settings') renderSettingsAccess();
  if(name==='research-schedule') loadResearchSchedule();
  if(name==='odoo-director-dashboard') window.initOdooDirectorDashboard?.();
  if(name!=='settings' && !hasViewAccess(name)) showView('settings');
}

function showFirstAllowedView(){
  if(hasViewAccess('virtual-office')){
    showView('virtual-office');
    return;
  }
  const active=document.querySelector('.view.active');
  const activeName=active?.id?.replace(/^view-/,'');
  if(activeName&&hasViewAccess(activeName)){
    showView(activeName);
    return;
  }
  const preferred=['virtual-office','dashboard','research-schedule','odoo-director-dashboard','general-ledger','transaction-input','sales','purchase','inventory','media','products','sections','chat','settings'];
  const next=preferred.find(view=>hasViewAccess(view));
  if(next)showView(next);
}

function enterDashboard(){
  document.getElementById('loginView').hidden=true;
  document.getElementById('adminApp').hidden=false;
  sessionStorage.setItem(SESSION_KEY,'1');
}

function showLogin(message=''){
  document.getElementById('adminApp').hidden=true;
  document.getElementById('loginView').hidden=false;
  const status=document.getElementById('loginStatus');
  if(status) status.textContent=message;
}

document.addEventListener('DOMContentLoaded',async()=>{
  const adminMain=document.querySelector('.admin-main');
  const firstView=adminMain?.querySelector('.view');
  if(adminMain && firstView && !document.getElementById('adminViewHost')){
    const host=document.createElement('div');
    host.id='adminViewHost';
    host.className='admin-view-host';
    adminMain.insertBefore(host,firstView);
    adminMain.querySelectorAll('.view').forEach(v=>host.appendChild(v));
  }
  // The dashboard is protected by Supabase Auth. Never open the CMS unless
  // Supabase is configured and the browser has a valid authenticated session.
  const loginForm=document.getElementById('loginForm');
  const loginStatus=document.getElementById('loginStatus');

  if(!cloudReady()){
    showLogin('Secure admin login is not available because Supabase is not configured.');
    return;
  }

  await loadCloudState().catch(err=>console.warn('CMS data will load after sign-in:',err));

  const LOGIN_TARGET_KEY = 'pilark_login_target_v1';
  const PORTAL_CMS_KEY = 'pilark_cms_entered_v1';
  const PORTAL_OFFICE_KEY = 'pilark_office_entered_v1';
  const urlParams = new URLSearchParams(window.location.search);
  const fromOfficeSwitch = urlParams.get('from') === 'office';
  const requestedTarget = urlParams.get('target');
  let activeDeviceSession = null;

  function setLoginTarget(target){
    const chosen = target === 'cms' ? 'cms' : 'office';
    const hiddenInput = document.getElementById('loginTargetInput');
    if(hiddenInput) hiddenInput.value = chosen;
    try{ localStorage.setItem(LOGIN_TARGET_KEY, chosen); }catch(_){}
    document.querySelectorAll('[data-login-target]').forEach(btn=>{
      const isSelected = btn.dataset.loginTarget === chosen;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
    });
    const loginBtn = document.getElementById('loginBtn');
    if(loginBtn){
      loginBtn.textContent = chosen === 'office'
        ? 'Masuk ke AI Digital Office →'
        : 'Masuk ke PILARK CMS & ERP →';
    }
  }

  document.querySelectorAll('[data-login-target]').forEach(btn=>{
    btn.addEventListener('click',()=>setLoginTarget(btn.dataset.loginTarget));
  });
  const savedTarget = (()=>{ try{ return localStorage.getItem(LOGIN_TARGET_KEY); }catch(_){ return null; } })();
  setLoginTarget(requestedTarget === 'cms' || requestedTarget === 'office' ? requestedTarget : (savedTarget || 'office'));

  async function enterCmsWorkspace(){
    await loadCloudState();
    renderProducts(document.getElementById('productSearch')?.value||'');
    updateStats();
    enterDashboard();
    sessionStorage.setItem(PORTAL_CMS_KEY, '1');
    try{
      await loadAdminAccess();
      checkZohoConnectionOnCmsLogin();
      showFirstAllowedView();
    }catch(err){
      console.error('Role access load failed; hiding protected modules:',err.message);
      adminAccessState={roles:[],permissions:[],userId:null,loaded:true};
      applyAdminAccess();
      showView('settings');
    }
    loadAdminChats();
    if(adminChatState.timer)clearInterval(adminChatState.timer);
    adminChatState.timer=setInterval(()=>{loadAdminChats();if(adminChatState.selected)loadAdminChatMessages();},5000);
  }

  function syncLoginCardSessionUI(session){
    const pill=document.getElementById('loginSessionPill');
    const pillEmail=document.getElementById('loginSessionEmail');
    const creds=document.getElementById('loginCredsFields');
    const emailInput=document.getElementById('adminEmail');
    const passInput=document.getElementById('adminPassword');
    const hasSession=Boolean(session?.user?.email);
    if(pill) pill.hidden=!hasSession;
    if(pillEmail && hasSession) pillEmail.textContent=`✓ ${session.user.email}`;
    if(creds) creds.hidden=hasSession;
    if(emailInput){
      emailInput.required=!hasSession;
      if(hasSession) emailInput.value=session.user.email;
    }
    if(passInput){
      passInput.required=!hasSession;
      if(hasSession) passInput.value='';
    }
  }

  document.getElementById('loginSwitchAccountBtn')?.addEventListener('click',async()=>{
    try{ await window.PILARK_CMS.client.auth.signOut(); }catch(_){}
    activeDeviceSession=null;
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(PORTAL_CMS_KEY);
    sessionStorage.removeItem(PORTAL_OFFICE_KEY);
    document.getElementById('loginForm')?.reset();
    setLoginTarget(document.getElementById('loginTargetInput')?.value||'office');
    syncLoginCardSessionUI(null);
    if(loginStatus) loginStatus.textContent='';
    document.getElementById('adminEmail')?.focus();
  });

  if(loginForm){
    loginForm.addEventListener('submit',async e=>{
      e.preventDefault();
      const email=document.getElementById('adminEmail')?.value.trim()||'';
      const password=document.getElementById('adminPassword')?.value||'';
      const target=document.getElementById('loginTargetInput')?.value==='cms'?'cms':'office';
      const credsHidden=Boolean(document.getElementById('loginCredsFields')?.hidden);
      const reuseExistingSession=Boolean(activeDeviceSession && credsHidden);

      if(!reuseExistingSession && (!email||!password)){
        if(loginStatus) loginStatus.textContent='Silakan masukkan email dan password Anda.';
        return;
      }

      try{
        // Clear the previous account's permissions before authenticating another user.
        adminAccessState={roles:[],permissions:[],userId:null,loaded:false};
        applyAdminAccess();
        if(loginStatus) loginStatus.textContent='Memverifikasi akses…';
        if(!reuseExistingSession){
          const {data:authData,error}=await window.PILARK_CMS.client.auth.signInWithPassword({email,password});
          if(error) throw error;
          activeDeviceSession=authData?.session||activeDeviceSession;
        }
        try{
          await loadAdminAccess();
        }catch(accessError){
          adminAccessState={roles:[],permissions:[],userId:null,loaded:true};
          applyAdminAccess();
          await window.PILARK_CMS.client.auth.signOut().catch(()=>{});
          activeDeviceSession=null;
          syncLoginCardSessionUI(null);
          throw new Error('Gagal memuat izin role akun Anda. Silakan coba lagi. '+(accessError?.message||''));
        }
        if(loginStatus) loginStatus.textContent='';
        if(target==='office'){
          sessionStorage.setItem(PORTAL_OFFICE_KEY,'1');
          sessionStorage.removeItem(PORTAL_CMS_KEY);
          window.location.href='/office/';
          return;
        }
        await enterCmsWorkspace();
      }catch(err){
        if(loginStatus) loginStatus.textContent=err?.message||'Unable to sign in.';
      }
    });
  }

  try{
    renderMedia();
    renderProducts();
    initProductManagement();
    renderContentEditor();
    updateStats();

    document.getElementById('bootstrapAdminBtn')?.addEventListener('click',bootstrapAdmin);
    document.getElementById('roleAssignForm')?.addEventListener('submit',async e=>{
      e.preventDefault();
      const email=document.getElementById('roleUserEmail')?.value.trim()||'';
      const role=document.getElementById('roleUserRole')?.value||'';
      const status=document.getElementById('roleAssignStatus');
      if(!email||!role)return;
      try{
        const {error}=await window.PILARK_CMS.client.rpc('cms_assign_role',{p_email:email,p_role_key:role});
        if(error)throw error;
        if(status)status.textContent='Role assigned successfully.';
        e.target.reset();
        await loadSettingsUsers();
      }catch(err){if(status)status.textContent=err.message||'Role assignment failed.';}
    });

    initSidebarMenus();
    initResearchSchedule();
        const mobileNavToggle=document.getElementById('mobileNavToggle');
    const sidebar=document.querySelector('.sidebar');
    if(mobileNavToggle&&sidebar){
      mobileNavToggle.onclick=()=>{
        const open=sidebar.classList.toggle('mobile-open');
        mobileNavToggle.setAttribute('aria-expanded',String(open));
        mobileNavToggle.setAttribute('aria-label',open?'Close admin navigation':'Open admin navigation');
      };
    }
    document.querySelectorAll('.side-link').forEach(b=>b.onclick=()=>{
      showView(b.dataset.view);
      if(b.dataset.view==='company-letters') setSidebarMenu('correspondence',true);
      if(sidebar?.classList.contains('mobile-open')){
        sidebar.classList.remove('mobile-open');
        mobileNavToggle?.setAttribute('aria-expanded','false');
        mobileNavToggle?.setAttribute('aria-label','Open admin navigation');
      }
    });
    document.getElementById('adminChatCloseMobile')?.addEventListener('click',()=>setMobileChatOpen(false));
    window.addEventListener('resize',()=>{if(!isMobileChatViewport())setMobileChatOpen(false);});
    // Sales module tabs are delegated here so they remain functional even if the module script is delayed.
    document.addEventListener('click',e=>{
      const tab=e.target.closest('[data-sales-tab]');
      if(!tab)return;
      const name=tab.dataset.salesTab;
      document.querySelectorAll('[data-sales-tab]').forEach(b=>b.classList.toggle('active',b.dataset.salesTab===name));
      document.querySelectorAll('[data-sales-panel]').forEach(p=>{
        const active=p.dataset.salesPanel===name;
        p.hidden=!active;
        p.toggleAttribute('hidden',!active);
        p.style.setProperty('display',active?'block':'none','important');
      });
      e.preventDefault();
    });
    document.querySelectorAll('[data-goto]').forEach(b=>b.onclick=()=>showView(b.dataset.goto));
    document.getElementById('productSearch')?.addEventListener('input',e=>renderProducts(e.target.value));
    document.getElementById('chatRefreshBtn')?.addEventListener('click',()=>{loadAdminChats();loadAdminChatMessages();});
    document.getElementById('adminChatComposer')?.addEventListener('submit',async e=>{e.preventDefault();const input=document.getElementById('adminChatReply');const message=input.value.trim();if(!message)return;try{await sendAdminChatMessage(message);input.value='';}catch(err){alert('Reply failed: '+err.message);}});
    document.getElementById('adminChatStatus')?.addEventListener('change',async e=>{const convo=adminChatState.selected;if(!convo)return;try{const {error}=await window.PILARK_CMS.client.from('chat_conversations').update({status:e.target.value,updated_at:new Date().toISOString()}).eq('id',convo.id);if(error)throw error;convo.status=e.target.value;await loadAdminChats();}catch(err){alert('Status update failed: '+err.message);}});

    const logoutBtn=document.getElementById('logoutBtn');
    if(logoutBtn) logoutBtn.onclick=async()=>{
      try{await window.PILARK_CMS.client.auth.signOut();}catch(err){console.warn('Sign out failed:',err);}
      activeDeviceSession=null;
      sessionStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(PORTAL_CMS_KEY);
      sessionStorage.removeItem(PORTAL_OFFICE_KEY);
      adminAccessState={roles:[],permissions:[],userId:null,loaded:false};
      applyAdminAccess();
      document.getElementById('loginForm').reset();
      setLoginTarget(document.getElementById('loginTargetInput')?.value||'office');
      syncLoginCardSessionUI(null);
      showLogin('');
    };

  }catch(err){
    console.error('Admin editor initialization failed:',err);
    if(loginStatus) loginStatus.textContent='Editor initialization issue detected. You can still log in to open the dashboard.';
  }

  try{
    const {data:{session}}=await window.PILARK_CMS.client.auth.getSession();
    activeDeviceSession=session||null;
    const alreadyInCms=sessionStorage.getItem(PORTAL_CMS_KEY)==='1';
    if(session && (fromOfficeSwitch || alreadyInCms)){
      if(fromOfficeSwitch && window.history?.replaceState){
        window.history.replaceState({},'',window.location.pathname);
      }
      await enterCmsWorkspace();
    }else{
      showLogin('');
      syncLoginCardSessionUI(activeDeviceSession);
    }
  }catch(err){
    syncLoginCardSessionUI(null);
    showLogin('Unable to verify your login session. Please sign in again.');
  }

  // Automatic Mobile Card-Table Engine (all CMS views except AI Virtual Office, Expense Center custom cards & Research Gantt)
  (function initMobileResponsiveTables(){
    const enhanceTable=(table)=>{
      if(!table||table.closest('#view-virtual-office')||table.closest('#view-transaction-input'))return;
      if(table.classList.contains('research-gantt-table')||table.classList.contains('purchase-doc-table')||table.dataset.noMobileCards==='1')return;
      const thead=table.tHead;
      const headerRow=thead?.rows?.[thead.rows.length-1];
      if(!headerRow||headerRow.cells.length<3)return;
      const labels=Array.from(headerRow.cells).map(th=>(th.textContent||'').replace(/\s+/g,' ').trim());
      if(!labels.some(Boolean))return;
      table.classList.add('mobile-card-table');
      const wideTable=labels.length>=8;
      Array.from(table.tBodies||[]).forEach(tbody=>{
        Array.from(tbody.rows||[]).forEach(tr=>{
          const cells=Array.from(tr.cells||[]);
          if(cells.length===1&&cells[0].colSpan>1){
            tr.classList.add('mobile-empty-row');
            return;
          }
          tr.classList.remove('mobile-empty-row');
          cells.forEach((td,idx)=>{
            const label=labels[idx]||'';
            if(label&&td.getAttribute('data-label')!==label){
              td.setAttribute('data-label',label);
            }
            const rawText=(td.textContent||'').trim();
            const isTrivialDash=wideTable&&idx>0&&(rawText==='—'||rawText==='-'||rawText==='')&&!td.querySelector('button,a,input,select');
            td.classList.toggle('mobile-dash-cell',isTrivialDash);
          });
        });
      });
    };
    const enhanceAll=()=>{
      document.querySelectorAll('#adminApp table').forEach(enhanceTable);
    };
    let rafId=0;
    const schedule=()=>{
      if(rafId)return;
      rafId=requestAnimationFrame(()=>{rafId=0;enhanceAll();});
    };
    enhanceAll();
    const root=document.getElementById('adminApp');
    if(root&&typeof MutationObserver!=='undefined'){
      const obs=new MutationObserver(schedule);
      obs.observe(root,{childList:true,subtree:true});
    }
  })();
});