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

const UA_OWNER_EMAILS=new Set(['admin@pilarkomposit.com','bsneverend@gmail.com']);
const UA_ROLE_META={
  administrator:{label:'Administrator',desc:'Full governance across CMS, ERP, AI Office, and User Access control.',scope:'All Modules · Full Control'},
  finance:{label:'Finance',desc:'Odoo Accounting, General Ledger, Expense Center, and Bank reconciliation.',scope:'Finance · Accounting'},
  sales:{label:'Sales',desc:'B2B CRM pipeline, prospects, quotations, and commercial follow-ups.',scope:'Sales & Commercial'},
  purchase:{label:'Purchase',desc:'Vendor management, RFQ creation, and Purchase Order approvals.',scope:'Procurement'},
  inventory:{label:'Inventory',desc:'Warehouse stock balance, receipts, deliveries, and adjustments.',scope:'Supply Chain'},
  research:{label:'Research',desc:'76-Week R&D Gantt schedule, progress tracking, and team notes.',scope:'R&D Schedule'},
  content_manager:{label:'Content Manager',desc:'Website overview, copy sections, product catalog, and media library.',scope:'CMS & Catalog'},
  support:{label:'Support',desc:'Customer live chat, WhatsApp Center, and visitor inquiry triage.',scope:'Customer Care'}
};
const uaState={users:[],search:'',roleFilter:'all',currentEmail:'',eventsBound:false};

function uaInitials(email){
  const local=String(email||'U').split('@')[0].replace(/[^a-zA-Z0-9]+/g,' ').trim();
  const parts=local.split(/\s+/).filter(Boolean);
  return (parts.length>=2?parts[0][0]+parts[1][0]:local.slice(0,2)||'U').toUpperCase();
}
function uaAvatarTone(email){
  const tones=['','tone-amber','tone-emerald','tone-violet','tone-slate'];
  let h=0; for(const ch of String(email||'')) h=(h*31+ch.charCodeAt(0))>>>0;
  return tones[h%tones.length];
}
function uaGroupPermissions(perms){
  const groups={
    'AI & Governance':[],
    'CMS & Brand':[],
    'Finance & ERP':[],
    'Operations & Sales':[],
    'Research & Care':[]
  };
  (perms||[]).forEach(p=>{
    if(/^(ai_office|settings)\./.test(p)) groups['AI & Governance'].push(p);
    else if(/^cms\./.test(p)) groups['CMS & Brand'].push(p);
    else if(/^(accounting|erp)\./.test(p)) groups['Finance & ERP'].push(p);
    else if(/^(sales|purchase|inventory)\./.test(p)) groups['Operations & Sales'].push(p);
    else groups['Research & Care'].push(p);
  });
  return Object.entries(groups).filter(([,list])=>list.length>0);
}
function renderUaRoleMatrix(){
  const host=document.getElementById('uaRoleMatrix');
  if(!host)return;
  host.innerHTML=Object.entries(UA_ROLE_META).map(([key,meta])=>
    '<div class="ua-matrix-item">'+
      '<span class="ua-role-pill role-'+escapeHtml(key)+'">'+escapeHtml(meta.label)+'</span>'+
      '<h4>'+escapeHtml(meta.label)+'</h4>'+
      '<p>'+escapeHtml(meta.desc)+'</p>'+
      '<div class="ua-matrix-scope">'+escapeHtml(meta.scope)+'</div>'+
    '</div>'
  ).join('');
}
function bindUaEventsOnce(){
  if(uaState.eventsBound)return;
  uaState.eventsBound=true;
  const searchEl=document.getElementById('uaSearchInput');
  if(searchEl){
    searchEl.addEventListener('input',()=>{
      uaState.search=searchEl.value.trim().toLowerCase();
      renderUaUsersTable();
    });
  }
  const refreshBtn=document.getElementById('uaRefreshBtn');
  if(refreshBtn){
    refreshBtn.addEventListener('click',()=>loadSettingsUsers());
  }
  document.querySelectorAll('[data-pw-toggle]').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const input=document.getElementById(btn.dataset.pwToggle);
      if(!input)return;
      const show=input.type==='password';
      input.type=show?'text':'password';
      btn.textContent=show?'Hide':'Show';
    });
  });
  const pwForm=document.getElementById('uaChangePasswordForm');
  if(pwForm){
    pwForm.addEventListener('submit',async e=>{
      e.preventDefault();
      const newPwEl=document.getElementById('uaNewPassword');
      const confirmEl=document.getElementById('uaConfirmPassword');
      const btn=document.getElementById('uaChangePasswordBtn');
      const status=document.getElementById('uaChangePasswordStatus');
      const setStatus=(msg,cls)=>{if(!status)return;status.textContent=msg;status.className='ua-pw-status'+(cls?' '+cls:'');};
      const newPw=String(newPwEl?.value||'');
      const confirmPw=String(confirmEl?.value||'');
      if(newPw.length<8){setStatus('Password minimal 8 karakter.','is-err');return;}
      if(newPw!==confirmPw){setStatus('Konfirmasi password tidak cocok.','is-err');return;}
      try{
        if(btn)btn.disabled=true;
        setStatus('Memperbarui password…','');
        const {error}=await window.PILARK_CMS.client.auth.updateUser({password:newPw});
        if(error)throw error;
        pwForm.reset();
        setStatus('Password berhasil diperbarui.','is-ok');
      }catch(err){
        setStatus('Gagal memperbarui password: '+(err?.message||err),'is-err');
      }finally{
        if(btn)btn.disabled=false;
      }
    });
  }
}
function renderUaFilterPills(){
  const host=document.getElementById('uaRoleFilters');
  if(!host)return;
  const counts={all:uaState.users.length,unassigned:uaState.users.filter(u=>!(u.roles||[]).length).length};
  Object.keys(UA_ROLE_META).forEach(k=>{counts[k]=uaState.users.filter(u=>(u.roles||[]).includes(k)).length;});
  const items=[['all','All'],...Object.entries(UA_ROLE_META).map(([k,m])=>[k,m.label]),['unassigned','Unassigned']];
  host.innerHTML=items.filter(([k])=>k==='all'||k==='unassigned'||counts[k]>0).map(([k,label])=>
    '<button type="button" class="ua-filter-pill'+(uaState.roleFilter===k?' active':'')+'" data-ua-filter="'+escapeHtml(k)+'">'+
      escapeHtml(label)+' · '+counts[k]+
    '</button>'
  ).join('');
  host.querySelectorAll('[data-ua-filter]').forEach(btn=>{
    btn.onclick=()=>{uaState.roleFilter=btn.dataset.uaFilter||'all';renderUaFilterPills();renderUaUsersTable();};
  });
}
function renderUaUsersTable(){
  const body=document.getElementById('settingsUsersBody');
  if(!body)return;
  const q=uaState.search;
  const f=uaState.roleFilter;
  const rows=uaState.users.filter(u=>{
    const email=String(u.email||'').toLowerCase();
    const roles=(u.roles||[]);
    if(f==='unassigned'&&roles.length>0)return false;
    if(f!=='all'&&f!=='unassigned'&&!roles.includes(f))return false;
    if(q&&!email.includes(q)&&!roles.some(r=>r.toLowerCase().includes(q)))return false;
    return true;
  });
  if(!rows.length){
    body.innerHTML='<tr><td colspan="5" style="text-align:center;color:#64748b;padding:22px">No matching accounts found.</td></tr>';
    return;
  }
  body.innerHTML=rows.map(user=>{
    const email=String(user.email||'Unknown user');
    const emailLo=email.toLowerCase();
    const roles=Array.isArray(user.roles)?user.roles:[];
    const isYou=uaState.currentEmail&&emailLo===uaState.currentEmail;
    const isOwner=UA_OWNER_EMAILS.has(emailLo);
    const joined=user.created_at?new Date(user.created_at).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'—';
    const tags=(isYou?'<span class="ua-mini-tag is-you">You</span>':'')+(isOwner?'<span class="ua-mini-tag is-owner">Owner</span>':'');
    const statusBadge=roles.length
      ?'<span class="ua-state-badge is-active">● Active</span>'
      :'<span class="ua-state-badge is-empty">○ No Role</span>';
    const rolePills=roles.length
      ?'<div class="ua-role-pills">'+roles.map(role=>{
          const lbl=UA_ROLE_META[role]?.label||role;
          return '<span class="ua-role-pill role-'+escapeHtml(role)+'">'+
            escapeHtml(lbl)+
            '<button type="button" class="ua-role-x" title="Revoke '+escapeHtml(lbl)+'" data-remove-email="'+escapeHtml(email)+'" data-remove-role="'+escapeHtml(role)+'">×</button>'+
          '</span>';
        }).join('')+'</div>'
      :'<span style="color:#94a3b8;font-size:12px">No roles assigned</span>';
    return '<tr>'+
      '<td><div class="ua-user-cell"><div class="ua-avatar is-sm '+uaAvatarTone(email)+'">'+escapeHtml(uaInitials(email))+'</div><div><b>'+escapeHtml(email)+'</b>'+(tags?'<div class="ua-user-tags">'+tags+'</div>':'')+'</div></div></td>'+
      '<td>'+statusBadge+'</td>'+
      '<td style="color:#475569;white-space:nowrap">'+escapeHtml(joined)+'</td>'+
      '<td>'+rolePills+'</td>'+
      '<td style="text-align:right"><button type="button" class="ua-quick-add-btn" data-quick-email="'+escapeHtml(email)+'">+ Role</button></td>'+
    '</tr>';
  }).join('');

  body.querySelectorAll('[data-remove-email]').forEach(button=>button.onclick=async()=>{
    if(!confirm('Revoke the '+(UA_ROLE_META[button.dataset.removeRole]?.label||button.dataset.removeRole)+' role from '+button.dataset.removeEmail+'?'))return;
    try{
      button.disabled=true;
      const {error}=await window.PILARK_CMS.client.rpc('cms_remove_role',{p_email:button.dataset.removeEmail,p_role_key:button.dataset.removeRole});
      if(error)throw error;
      await loadAdminAccess();
    }catch(err){button.disabled=false;alert('Role removal failed: '+err.message);}
  });
  body.querySelectorAll('[data-quick-email]').forEach(button=>button.onclick=()=>{
    const input=document.getElementById('roleUserEmail');
    const select=document.getElementById('roleUserRole');
    if(input){input.value=button.dataset.quickEmail||'';}
    if(select){select.focus();}
  });
}

async function renderSettingsAccess(){
  bindUaEventsOnce();
  renderUaRoleMatrix();
  const summary=document.getElementById('myAccessSummary');
  if(!summary)return;
  try{
    const {data}=await window.PILARK_CMS.client.auth.getUser();
    uaState.currentEmail=String(data?.user?.email||'').trim().toLowerCase();
  }catch{uaState.currentEmail='';}

  const emailDisplay=uaState.currentEmail||'Signed-in Account';
  const isOwner=UA_OWNER_EMAILS.has(uaState.currentEmail);
  if(!adminAccessState.roles.length){
    summary.innerHTML='<div class="ua-profile-identity"><div class="ua-avatar">'+escapeHtml(uaInitials(emailDisplay))+'</div><div class="ua-identity-meta"><b>'+escapeHtml(emailDisplay)+'</b><small>No application role assigned</small></div></div><div class="settings-access-item"><b>Setup Required</b><span>Use the first-time Administrator activation above if this is the initial setup.</span></div>';
  }else{
    const rolePills=adminAccessState.roles.map(r=>'<span class="ua-role-pill role-'+escapeHtml(r.key)+'">'+escapeHtml(r.name||roleLabels[r.key]||r.key)+'</span>').join('');
    const grouped=uaGroupPermissions(adminAccessState.permissions).map(([title,list])=>
      '<div class="ua-perm-group"><div class="ua-perm-group-title"><span>'+escapeHtml(title)+'</span><span>'+list.length+'</span></div><div class="ua-perm-chips">'+list.map(p=>'<span class="ua-perm-chip">'+escapeHtml(p)+'</span>').join('')+'</div></div>'
    ).join('');
    summary.innerHTML=
      '<div class="ua-profile-identity">'+
        '<div class="ua-avatar '+uaAvatarTone(emailDisplay)+'">'+escapeHtml(uaInitials(emailDisplay))+'</div>'+
        '<div class="ua-identity-meta">'+
          '<b>'+escapeHtml(emailDisplay)+'</b>'+
          '<small>'+adminAccessState.roles.length+' Role(s) · '+adminAccessState.permissions.length+' Permissions</small>'+
          (isOwner?'<span class="ua-owner-badge">★ Executive Owner</span>':'')+
        '</div>'+
      '</div>'+
      '<div class="ua-perm-group" style="margin-bottom:12px"><div class="ua-perm-group-title"><span>Assigned Roles</span></div><div class="ua-role-pills">'+rolePills+'</div></div>'+
      '<div class="ua-perm-groups">'+grouped+'</div>';
  }
  if(hasAdminPermission('settings.manage')) loadSettingsUsers();
}

async function loadSettingsUsers(){
  const body=document.getElementById('settingsUsersBody');
  if(!body||!hasAdminPermission('settings.manage'))return;
  body.innerHTML='<tr><td colspan="5" style="text-align:center;color:#64748b;padding:22px">Loading directory…</td></tr>';
  const {data,error}=await window.PILARK_CMS.client.rpc('cms_list_users');
  if(error){body.innerHTML='<tr><td colspan="5" style="text-align:center;color:#b91c1c;padding:22px">Unable to load users.</td></tr>';console.warn('Role user list failed:',error.message);return;}
  uaState.users=Array.isArray(data)?data:[];

  // Update Hero KPIs
  const totalUsers=uaState.users.length;
  const admins=uaState.users.filter(u=>(u.roles||[]).includes('administrator')).length;
  const assignments=uaState.users.reduce((s,u)=>s+((u.roles||[]).length),0);
  const unassigned=uaState.users.filter(u=>!(u.roles||[]).length).length;
  const setText=(id,val)=>{const el=document.getElementById(id);if(el)el.textContent=String(val);};
  setText('uaKpiUsers',totalUsers);
  setText('uaKpiAdmins',admins);
  setText('uaKpiAssignments',assignments);
  setText('uaKpiUnassigned',unassigned);

  // Populate autocomplete datalist
  const dl=document.getElementById('uaEmailSuggestions');
  if(dl)dl.innerHTML=uaState.users.map(u=>'<option value="'+escapeHtml(u.email||'')+'"></option>').join('');

  renderUaFilterPills();
  renderUaUsersTable();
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


const RESEARCH_MONTH_LABELS=[
  'Agt 2026','Sept 2026','Okt 2026','Nov 2026','Des 2026',
  'Jan 2027','Feb 2027','Mar 2027','Apr 2027','Mei 2027','Jun 2027',
  'Jul 2027','Agt 2027','Sept 2027','Okt 2027','Nov 2027','Des 2027',
  'Jan 2028','Feb 2028'
];
const RESEARCH_MONTHS=RESEARCH_MONTH_LABELS.map((label,i)=>({label,start:i*4+1,end:i*4+4}));
const RESEARCH_SELECT_COLS='id,code,name,item_type,level,start_week,end_week,duration_weeks,baseline_start_week,baseline_end_week,actual_start_date,actual_end_date,is_milestone,status,progress,assignee,notes,priority,deliverable,dependency,document_url,budget,result_summary,risk,last_updated_by_name,last_update_source,updated_at';
let researchScheduleState={
  items:[],
  filtered:[],
  loaded:false,
  activeTab:'gantt',
  quickFilter:'all',
  collapsedGroups:new Set(),
  noteCountByItem:new Map(),
  teamMembers:[],
  waLogs:[],
  globalNotes:[],
  globalHistory:[]
};
let researchScheduleInteraction={moveId:null};

function researchStatusLabel(status){
  return ({planned:'Planned',in_progress:'In progress',completed:'Completed',delayed:'Delayed',on_hold:'On hold'})[status]||status||'Planned';
}
function researchNoteTypeLabel(t){
  return ({update:'Update Progres',finding:'Temuan Lab',blocker:'Hambatan / Blocker',schedule_change:'Perubahan Jadwal',milestone:'Milestone'})[t]||t||'Update';
}
function researchEscape(v){return escapeHtml(v==null?'':v)}
function researchCurrentActorName(){
  const u=window.PILARK_CMS?.user;
  return (u?.user_metadata?.full_name||u?.user_metadata?.name||u?.email||'Admin CMS').trim();
}
function researchWbsCompare(aCode,bCode){
  const parseCode=value=>String(value||'').split('.').map(part=>{
    const n=Number(part);
    return Number.isFinite(n)?n:part.toLowerCase();
  });
  const aa=parseCode(aCode),bb=parseCode(bCode);
  const length=Math.max(aa.length,bb.length);
  for(let i=0;i<length;i++){
    if(i>=aa.length)return -1;
    if(i>=bb.length)return 1;
    if(aa[i]===bb[i])continue;
    if(typeof aa[i]==='number'&&typeof bb[i]==='number')return aa[i]-bb[i];
    return String(aa[i]).localeCompare(String(bb[i]));
  }
  return 0;
}
function researchFormatDateTime(iso){
  if(!iso)return '-';
  try{return new Date(iso).toLocaleString('id-ID',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});}
  catch(_){return String(iso);}
}
function researchWeekToMonthLabel(week){
  const w=Number(week);
  if(!w||w<1)return '-';
  const idx=Math.min(RESEARCH_MONTH_LABELS.length-1,Math.floor((w-1)/4));
  return 'W'+w+' ('+RESEARCH_MONTH_LABELS[idx]+')';
}
const RESEARCH_PLAN_START_YEAR=2026;
const RESEARCH_PLAN_START_MONTH=7; // August, zero-based
function researchCurrentPlanWeek(date=new Date()){
  const y=date.getFullYear(),m=date.getMonth(),d=date.getDate();
  const monthOffset=(y-RESEARCH_PLAN_START_YEAR)*12+(m-RESEARCH_PLAN_START_MONTH);
  if(monthOffset<0)return 0;
  return Math.max(1,Math.min(76,monthOffset*4+Math.min(4,Math.ceil(d/7))));
}
function researchStatusFromProgress(progress,prevStatus='planned'){
  const p=Math.max(0,Math.min(100,Number(progress)||0));
  if(p>=100)return 'completed';
  if(p>0)return prevStatus==='delayed'?'delayed':prevStatus==='on_hold'?'on_hold':'in_progress';
  return prevStatus==='on_hold'?'on_hold':prevStatus==='delayed'?'delayed':'planned';
}
function researchItemVariance(item){
  const baseEnd=item.baseline_end_week??item.end_week;
  if(baseEnd==null||item.end_week==null)return 0;
  return Number(item.end_week)-Number(baseEnd);
}
function researchItemIsOverdue(item,curWeek=researchCurrentPlanWeek()){
  if(!item||!item.end_week)return false;
  const effStatus=item.calculated_status||item.status||'planned';
  const effProg=Number(item.calculated_progress??item.progress??0);
  return Number(item.end_week)<curWeek && effProg<100 && effStatus!=='completed';
}
function researchHasChildren(item){
  const prefix=String(item.code||'')+'.';
  const lvl=Number(item.level||3);
  return researchScheduleState.items.some(x=>Number(x.level||3)===lvl+1 && String(x.code||'').startsWith(prefix));
}

function researchRenderHeader(){
  const head=document.getElementById('researchGanttHead'); if(!head)return;
  const curW=researchCurrentPlanWeek();
  head.innerHTML=
    '<tr><th class="research-fixed-code">Code</th><th class="research-fixed-name">Activity / Work Breakdown</th><th class="research-fixed-meta">Status</th><th class="research-fixed-meta">Progress</th><th class="research-fixed-meta">PIC</th>'+
    RESEARCH_MONTHS.map(m=>'<th class="research-month" colspan="4">'+researchEscape(m.label)+'</th>').join('')+
    '</tr><tr><th></th><th></th><th></th><th></th><th></th>'+
    Array.from({length:76},(_,i)=>{
      const w=i+1;
      const isToday=w===curW;
      return '<th class="research-week'+(isToday?' is-today-week':'')+'" data-header-week="'+w+'" title="'+(isToday?'Minggu berjalan saat ini (W'+w+')':'Minggu '+w)+'">'+w+'</th>';
    }).join('')+'</tr>';
}

function researchApplyCalculatedProgress(){
  researchScheduleState.items.forEach(item=>{
    const p=Math.max(0,Math.min(100,Number(item.progress||0)));
    item.calculated_progress=Math.round(p);
    item.calculated_status=item.status||researchStatusFromProgress(p);
  });
}
function researchRecalculateParents(){
  const items=researchScheduleState.items;
  const updateLevel=level=>{
    items.filter(x=>Number(x.level||3)===level).forEach(parent=>{
      const prefix=String(parent.code||'')+'.';
      const children=items.filter(x=>Number(x.level||3)===level+1 && String(x.code||'').startsWith(prefix));
      if(children.length){
        const total=children.reduce((sum,x)=>sum+Number(x.calculated_progress??x.progress??0),0);
        const avg=Math.round(total/children.length);
        parent.calculated_progress=avg;
        if(avg>=100)parent.calculated_status='completed';
        else if(children.some(c=>(c.calculated_status||c.status)==='delayed'))parent.calculated_status='delayed';
        else if(avg>0||children.some(c=>(c.calculated_status||c.status)==='in_progress'))parent.calculated_status='in_progress';
        else if(children.every(c=>(c.calculated_status||c.status)==='on_hold'))parent.calculated_status='on_hold';
        else parent.calculated_status='planned';
      }else{
        parent.calculated_progress=Math.round(Number(parent.progress||0));
        parent.calculated_status=parent.status||researchStatusFromProgress(parent.progress||0);
      }
    });
  };
  updateLevel(2);
  updateLevel(1);
}

async function researchSyncScheduleBounds(persistProgress=false){
  const items=researchScheduleState.items;
  const syncLevel=level=>{
    const parents=items.filter(x=>Number(x.level||3)===level);
    return parents.reduce((changed,parent)=>{
      const prefix=String(parent.code||'')+'.';
      const children=items.filter(x=>Number(x.level||3)===level+1 && String(x.code||'').startsWith(prefix));
      if(!children.length)return changed;
      const validKids=children.filter(x=>Number(x.start_week)>0 && Number(x.end_week)>=Number(x.start_week));
      const nextPatch={};
      if(validKids.length){
        const start=Math.min(...validKids.map(x=>Number(x.start_week)));
        const end=Math.max(...validKids.map(x=>Number(x.end_week)));
        const duration=end-start+1;
        if(Number(parent.start_week)!==start||Number(parent.end_week)!==end||Number(parent.duration_weeks)!==duration){
          parent.start_week=start;parent.end_week=end;parent.duration_weeks=duration;
          nextPatch.start_week=start;nextPatch.end_week=end;nextPatch.duration_weeks=duration;
        }
      }
      if(persistProgress){
        const avg=Math.round(children.reduce((s,c)=>s+Number(c.calculated_progress??c.progress??0),0)/children.length);
        const st=avg>=100?'completed':children.some(c=>(c.calculated_status||c.status)==='delayed')?'delayed':(avg>0||children.some(c=>(c.calculated_status||c.status)==='in_progress'))?'in_progress':'planned';
        if(Number(parent.progress||0)!==avg||parent.status!==st){
          parent.progress=avg;parent.status=st;
          nextPatch.progress=avg;nextPatch.status=st;
        }
      }
      if(Object.keys(nextPatch).length)changed.push({parent,patch:nextPatch});
      return changed;
    },[]);
  };

  const changedParents=[...syncLevel(2),...syncLevel(1)];
  for(const entry of changedParents){
    const result=await window.PILARK_CMS.client
      .from('research_schedule_items')
      .update({...entry.patch,updated_at:new Date().toISOString()})
      .eq('id',entry.parent.id)
      .select(RESEARCH_SELECT_COLS)
      .single();
    if(result.error)throw result.error;
    const idx=items.findIndex(x=>x.id===entry.parent.id);
    if(idx>=0)items[idx]=result.data;
  }
  return changedParents.length;
}

function researchPopulateGroupDropdown(){
  const sel=document.getElementById('researchGroupFilter');
  const bulkSel=document.getElementById('researchBulkCodeSelect');
  const groups=researchScheduleState.items.filter(x=>Number(x.level||3)===1).sort((a,b)=>researchWbsCompare(a.code,b.code));
  const wps=researchScheduleState.items.filter(x=>Number(x.level||3)<=2).sort((a,b)=>researchWbsCompare(a.code,b.code));
  if(sel){
    const prev=sel.value;
    sel.innerHTML='<option value="">Semua Group ('+groups.length+')</option>'+groups.map(g=>'<option value="'+researchEscape(g.code)+'">'+researchEscape(g.code)+' — '+researchEscape(g.name)+'</option>').join('');
    if(prev)sel.value=prev;
  }
  if(bulkSel){
    const prevB=bulkSel.value;
    bulkSel.innerHTML=wps.map(w=>'<option value="'+researchEscape(w.code)+'">'+(Number(w.level)===2?'↳ ':'')+researchEscape(w.code)+' — '+researchEscape(w.name)+' (W'+(w.start_week||'?')+'–W'+(w.end_week||'?')+')</option>').join('');
    if(prevB)bulkSel.value=prevB;
  }
}

function researchApplyFilters(){
  const q=(document.getElementById('researchSearch')?.value||'').trim().toLowerCase();
  const groupCode=document.getElementById('researchGroupFilter')?.value||'';
  const status=document.getElementById('researchStatusFilter')?.value||'';
  const level=document.getElementById('researchLevelFilter')?.value||'';
  const qf=researchScheduleState.quickFilter||'all';
  const curW=researchCurrentPlanWeek();
  const isFiltering=Boolean(q||groupCode||status||level||qf!=='all');

  researchScheduleState.filtered=researchScheduleState.items.filter(x=>{
    const topGroup=String(x.code||'').split('.')[0];
    if(!isFiltering && Number(x.level||3)>1 && researchScheduleState.collapsedGroups.has(topGroup))return false;
    const hay=(x.code+' '+x.name+' '+(x.assignee||'')+' '+(x.notes||'')+' '+(x.result_summary||'')+' '+(x.deliverable||'')).toLowerCase();
    const effStatus=x.calculated_status||x.status||'planned';
    if(q && !hay.includes(q))return false;
    if(groupCode && String(x.code)!==groupCode && !String(x.code).startsWith(groupCode+'.'))return false;
    if(status && effStatus!==status)return false;
    if(level && x.item_type!==level)return false;
    if(qf==='this_week' && !(Number(x.start_week||0)<=curW && Number(x.end_week||0)>=curW))return false;
    if(qf==='overdue' && !(effStatus==='delayed' || researchItemIsOverdue(x,curW)))return false;
    if(qf==='in_progress' && effStatus!=='in_progress')return false;
    if(qf==='completed' && effStatus!=='completed')return false;
    if(qf==='shifted' && researchItemVariance(x)===0)return false;
    if(qf==='notes' && !((researchScheduleState.noteCountByItem.get(x.id)||0)>0 || (x.notes&&x.notes.trim()) || (x.result_summary&&x.result_summary.trim())))return false;
    return true;
  }).sort((a,b)=>researchWbsCompare(a.code,b.code));
  researchRenderRows();
}

function researchUpdateMetrics(){
  const items=researchScheduleState.items;
  const curW=researchCurrentPlanWeek();
  const leaves=items.filter(x=>!researchHasChildren(x));
  const doneCount=leaves.filter(x=>(x.calculated_status||x.status)==='completed'||Number(x.calculated_progress??x.progress??0)>=100).length;
  const avgProg=leaves.length?Math.round(leaves.reduce((s,x)=>s+Number(x.calculated_progress??x.progress??0),0)/leaves.length):0;
  const activeThisWeek=leaves.filter(x=>Number(x.start_week||0)<=curW && Number(x.end_week||0)>=curW).length;
  const delayedCount=leaves.filter(x=>(x.calculated_status||x.status)==='delayed'||researchItemIsOverdue(x,curW)).length;
  const shiftedCount=items.filter(x=>researchItemVariance(x)!==0).length;
  const riskCount=items.filter(x=>(x.calculated_status||x.status)==='on_hold'||x.priority==='critical'||(x.risk&&x.risk.trim())).length;
  const scheduled=items.filter(x=>x.start_week&&x.end_week).length;

  const set=(id,val)=>{const el=document.getElementById(id);if(el)el.textContent=val;};
  set('researchMetricCompleted',avgProg+'%');
  set('researchMetricDoneSub',doneCount+' / '+leaves.length+' tasks selesai');
  set('researchMetricThisWeek',String(activeThisWeek));
  set('researchMetricWeekLabel',researchWeekToMonthLabel(curW));
  set('researchMetricDelayed',String(delayedCount));
  const delEl=document.getElementById('researchMetricDelayed');
  if(delEl)delEl.classList.toggle('has-delay',delayedCount>0);
  set('researchMetricShifted',String(shiftedCount));
  set('researchMetricScheduledSub',scheduled+' scheduled');
  set('researchMetricRisk',String(riskCount));
  set('researchMetricTotalSub',items.length+' total WBS');
}

function researchRenderRows(){
  const body=document.getElementById('researchGanttBody'); if(!body)return;
  const items=researchScheduleState.filtered;
  const curW=researchCurrentPlanWeek();

  body.innerHTML=items.map(x=>{
    const lvl=Number(x.level||3);
    const isGroup=lvl===1||x.item_type==='group';
    const hasKids=researchHasChildren(x);
    const effProg=Number(x.calculated_progress??x.progress??0);
    const effStatus=x.calculated_status||x.status||'planned';
    const isOverdue=researchItemIsOverdue(x,curW);
    const barStatus=(effStatus==='delayed'||(isOverdue&&effStatus!=='completed'&&effStatus!=='on_hold'))?'delayed':effStatus;
    const variance=researchItemVariance(x);
    const noteCount=researchScheduleState.noteCountByItem.get(x.id)||0;
    const isCollapsed=isGroup && researchScheduleState.collapsedGroups.has(String(x.code));
    const baseS=Number(x.baseline_start_week||0),baseE=Number(x.baseline_end_week||0);
    const selected=researchScheduleInteraction.moveId===x.id;

    const bar=Array.from({length:76},(_,i)=>{
      const w=i+1;
      const active=Boolean(x.start_week&&x.end_week&&w>=Number(x.start_week)&&w<=Number(x.end_week));
      const inBase=Boolean(baseS&&baseE&&w>=baseS&&w<=baseE);
      const baseOnly=!active && inBase && variance!==0;
      const isToday=w===curW;
      let cls='research-week-cell';
      if(isGroup)cls+=' research-parent-fill';
      if(active)cls+=' active status-'+barStatus+(isGroup?' group-bar':x.item_type==='work_package'?' package-bar':' task-bar');
      if(baseOnly)cls+=' baseline-only';
      if(isToday)cls+=' is-today-week';
      if(selected)cls+=' move-selected';
      const title=isGroup
        ? 'Group '+x.code+' (W'+(x.start_week||'?')+'–W'+(x.end_week||'?')+') · '+effProg+'%'
        : active
          ? x.code+' · W'+w+' ('+effProg+'% · '+researchStatusLabel(effStatus)+') — Klik untuk pilih & geser jadwal'
          : baseOnly
            ? 'Baseline awal: W'+baseS+'–W'+baseE
            : 'Klik untuk memindahkan jadwal terpilih ke W'+w;
      return '<td class="'+cls+'" data-research-week="'+w+'" data-research-id="'+x.id+'" title="'+researchEscape(title)+'"></td>';
    }).join('');

    const indent=Math.max(0,(lvl-1)*14);
    const varBadge=variance!==0
      ? '<span class="research-var-tag '+(variance>0?'late':'early')+'" title="Varians vs Baseline Awal (W'+baseS+'–W'+baseE+')">'+(variance>0?'+'+variance+'w':variance+'w')+'</span>'
      : '';
    const noteBadge=noteCount>0
      ? '<button type="button" class="research-note-badge" data-research-edit="'+x.id+'" title="'+noteCount+' catatan lab/aktivitas">💬 '+noteCount+'</button>'
      : '';
    const quickShiftBtns=!isGroup && x.start_week && x.end_week
      ? '<span class="research-inline-shift"><button type="button" class="research-shift-arrow" data-quick-shift="'+x.id+'" data-delta="-1" title="Majukan 1 minggu">←</button><button type="button" class="research-shift-arrow" data-quick-shift="'+x.id+'" data-delta="1" title="Mundurkan 1 minggu">→</button></span>'
      : '';
    const codeHtml=isGroup
      ? '<div class="research-code-wrap"><button type="button" class="research-collapse-btn" data-toggle-group="'+researchEscape(x.code)+'" title="'+(isCollapsed?'Buka':'Ringkas')+' group">'+(isCollapsed?'▸':'▾')+'</button><span>'+researchEscape(x.code)+'</span></div>'
      : researchEscape(x.code);
    const doneChk=!hasKids
      ? '<input type="checkbox" class="research-done-chk" data-quick-done="'+x.id+'" '+(effStatus==='completed'||effProg>=100?'checked':'')+' title="Tandai selesai (100%) / belum selesai">'
      : '';

    const statusHtml=hasKids
      ? '<span class="research-status-pill '+researchEscape(barStatus)+'">'+researchStatusLabel(effStatus)+'</span>'
      : '<select class="research-status-select '+researchEscape(effStatus)+'" data-quick-status="'+x.id+'" aria-label="Status '+researchEscape(x.code)+'">'+
          ['planned','in_progress','completed','delayed','on_hold'].map(st=>'<option value="'+st+'"'+(effStatus===st?' selected':'')+'>'+researchStatusLabel(st)+'</option>').join('')+
        '</select>';

    const progTone=effProg>=100?'completed':barStatus==='delayed'?'delayed':effStatus==='on_hold'?'on_hold':effProg>0?'in_progress':'planned';
    const progHtml=hasKids
      ? '<div class="research-prog-display is-rollup" title="Rata-rata progres aktual dari sub-aktivitas"><span class="research-prog-track"><i class="research-prog-fill '+progTone+'" style="width:'+effProg+'%"></i></span><span class="research-prog-num">'+effProg+'%</span></div>'
      : '<button type="button" class="research-prog-pill" data-prog-popover="'+x.id+'" title="Klik untuk ubah progres '+researchEscape(x.code)+'"><span class="research-prog-track"><i class="research-prog-fill '+progTone+'" style="width:'+effProg+'%"></i></span><span class="research-prog-num">'+effProg+'%</span></button>';

    const curPic=String(x.assignee||'').trim();
    const activeTeamNames=(researchScheduleState.teamMembers||[])
      .filter(m=>m&&m.is_active!==false&&m.member_name)
      .map(m=>String(m.member_name).trim());
    const uniqueTeamNames=[...new Set(activeTeamNames)];
    const hasCustomPic=Boolean(curPic && !uniqueTeamNames.includes(curPic));
    const picOpts=['<option value=""'+(curPic===''?' selected':'')+'>—</option>']
      .concat(uniqueTeamNames.map(nm=>'<option value="'+researchEscape(nm)+'"'+(curPic===nm?' selected':'')+'>'+researchEscape(nm)+'</option>'))
      .concat(hasCustomPic?['<option value="'+researchEscape(curPic)+'" selected>'+researchEscape(curPic)+'</option>']:[])
      .concat(['<option value="__custom__">✎ Nama lain…</option>'])
      .join('');
    const picHtml='<select class="research-pic-select'+(curPic?'':' is-empty')+'" data-research-pic="'+x.id+'" title="'+(curPic?'PIC: '+researchEscape(curPic):'Belum ada PIC — klik untuk pilih dari Tim R&amp;D')+'" aria-label="PIC for '+researchEscape(x.code)+'">'+picOpts+'</select>';

    return '<tr class="research-row research-'+researchEscape(x.item_type)+(effStatus==='completed'?' is-completed-row':'')+'" data-research-id="'+x.id+'">'+
      '<td class="research-code">'+codeHtml+'</td>'+
      '<td class="research-name"><div class="research-name-cell-inner" style="padding-left:'+indent+'px">'+doneChk+
        '<button type="button" class="research-edit-link" data-research-edit="'+x.id+'" title="'+researchEscape(x.code+' — '+x.name)+'">'+researchEscape(x.name)+'</button>'+
        '<span class="research-row-badges">'+varBadge+noteBadge+'</span>'+quickShiftBtns+
      '</div></td>'+
      '<td class="research-status">'+statusHtml+'</td>'+
      '<td class="research-progress">'+progHtml+'</td>'+
      '<td class="research-pic">'+picHtml+'</td>'+
      bar+'</tr>';
  }).join('')||'<tr><td colspan="81" class="research-empty">Tidak ada aktivitas riset yang cocok dengan filter saat ini.</td></tr>';

  researchUpdateMetrics();
}

async function researchLogHistoryRow(item,nextVals,changeType,noteText){
  try{
    await window.PILARK_CMS.client.from('research_progress_history').insert({
      research_item_id:item.id,
      old_progress:Number(item.progress||0),
      new_progress:nextVals.progress!==undefined?Number(nextVals.progress):Number(item.progress||0),
      old_status:item.status||'planned',
      new_status:nextVals.status!==undefined?nextVals.status:(item.status||'planned'),
      old_start_week:item.start_week??null,
      new_start_week:nextVals.start_week!==undefined?nextVals.start_week:(item.start_week??null),
      old_end_week:item.end_week??null,
      new_end_week:nextVals.end_week!==undefined?nextVals.end_week:(item.end_week??null),
      change_type:changeType||'progress',
      note:noteText||null,
      changed_by_name:researchCurrentActorName(),
      changed_by:window.PILARK_CMS?.user?.id||null,
      source:'cms'
    });
  }catch(e){console.warn('Research history log skipped:',e);}
}

async function researchPersistRow(id,payload){
  const actor=researchCurrentActorName();
  const result=await window.PILARK_CMS.client.from('research_schedule_items')
    .update({...payload,last_updated_by_name:actor,last_update_source:'cms',updated_at:new Date().toISOString()})
    .eq('id',id)
    .select(RESEARCH_SELECT_COLS)
    .single();
  if(result.error)throw result.error;
  const idx=researchScheduleState.items.findIndex(x=>x.id===id);
  if(idx>=0)researchScheduleState.items[idx]=result.data;
  researchScheduleState.filtered=researchScheduleState.filtered.map(x=>x.id===id?result.data:x);
  return result.data;
}

async function researchQuickUpdate(id,payload,historyMeta=null){
  const item=researchScheduleState.items.find(x=>x.id===id);
  if(!item)return false;
  const statusEl=document.getElementById('researchScheduleStatus');
  if(statusEl)statusEl.textContent='Menyimpan perubahan…';
  try{
    const prevCopy={...item};
    const next={...payload};
    const todayIso=new Date().toISOString().slice(0,10);
    if(Object.prototype.hasOwnProperty.call(next,'progress')){
      next.progress=Math.max(0,Math.min(100,Math.round(Number(next.progress)||0)));
      if(!Object.prototype.hasOwnProperty.call(next,'status')){
        next.status=researchStatusFromProgress(next.progress,item.status||'planned');
      }
    }
    if(next.status==='completed' && !Object.prototype.hasOwnProperty.call(next,'progress')){
      next.progress=100;
    }
    if(next.status==='in_progress' && !item.actual_start_date)next.actual_start_date=todayIso;
    if(next.status==='completed'){
      if(!item.actual_start_date)next.actual_start_date=todayIso;
      next.actual_end_date=todayIso;
    }
    if((Object.prototype.hasOwnProperty.call(next,'start_week')||Object.prototype.hasOwnProperty.call(next,'end_week'))&&item.baseline_start_week==null){
      next.baseline_start_week=item.start_week;
      next.baseline_end_week=item.end_week;
    }
    await researchPersistRow(id,next);
    const scheduleChanged=Object.prototype.hasOwnProperty.call(next,'start_week')||Object.prototype.hasOwnProperty.call(next,'end_week');
    const progOrStatusChanged=Object.prototype.hasOwnProperty.call(next,'progress')||Object.prototype.hasOwnProperty.call(next,'status');
    if(scheduleChanged||progOrStatusChanged){
      await researchLogHistoryRow(prevCopy,next,historyMeta?.type||(scheduleChanged?'schedule_shift':'progress'),historyMeta?.note||null);
    }
    researchApplyCalculatedProgress();
    researchRecalculateParents();
    if(scheduleChanged||progOrStatusChanged){
      await researchSyncScheduleBounds(true);
      researchApplyCalculatedProgress();
      researchRecalculateParents();
    }
    researchApplyFilters();
    if(statusEl)statusEl.textContent='';
    return true;
  }catch(err){
    if(statusEl)statusEl.textContent='Gagal menyimpan: '+err.message;
    return false;
  }
}

async function researchQuickShiftItem(id,deltaWeeks){
  const item=researchScheduleState.items.find(x=>x.id===id);
  if(!item||!item.start_week||!item.end_week||!deltaWeeks)return;
  const dur=Math.max(1,Number(item.end_week)-Number(item.start_week)+1);
  let start=Number(item.start_week)+deltaWeeks;
  let end=start+dur-1;
  if(start<1){start=1;end=Math.min(76,start+dur-1);}
  if(end>76){end=76;start=Math.max(1,end-dur+1);}
  const label=deltaWeeks>0?('Dimundurkan +'+deltaWeeks+'w via tombol cepat'):('Dimajukan '+deltaWeeks+'w via tombol cepat');
  await researchQuickUpdate(id,{start_week:start,end_week:end,duration_weeks:end-start+1},{type:'schedule_shift',note:label});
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
      researchQuickUpdate(selected.id,{start_week:start,end_week:end,duration_weeks:end-start+1},{type:'schedule_shift',note:'Dipindahkan ke W'+start+'–W'+end+' via Gantt'});
    }
    return;
  }
  const item=researchScheduleState.items.find(x=>x.id===id);
  if(!item||Number(item.level||3)===1)return;
  if(item.start_week&&item.end_week&&week>=item.start_week&&week<=item.end_week){
    researchScheduleInteraction.moveId=id;
    researchRenderRows();
    const status=document.getElementById('researchScheduleStatus');
    if(status)status.textContent='Aktivitas '+item.code+' dipilih: klik minggu tujuan baru di baris ini untuk memindahkan jadwal (atau klik di luar untuk batal).';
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

function researchJumpToToday(){
  const wrap=document.getElementById('researchGanttWrap');
  const curW=researchCurrentPlanWeek();
  const th=document.querySelector('#researchGanttHead th[data-header-week="'+curW+'"]');
  if(wrap&&th){
    const fixedW=window.innerWidth<=760?240:770;
    wrap.scrollTo({left:Math.max(0,th.offsetLeft-fixedW-60),behavior:'smooth'});
  }
}

function researchExportCsv(){
  const headers=['Code','Name','Level','Start Week','End Week','Baseline Start','Baseline End','Variance (w)','Status','Progress %','PIC','Priority','Deliverable','Risk','Result Summary','Notes','Last Updated By'];
  const esc=v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"';
  const rows=researchScheduleState.filtered.map(x=>[
    x.code,x.name,x.item_type,x.start_week||'',x.end_week||'',x.baseline_start_week||'',x.baseline_end_week||'',
    researchItemVariance(x),x.calculated_status||x.status,x.calculated_progress??x.progress??0,
    x.assignee||'',x.priority||'normal',x.deliverable||'',x.risk||'',x.result_summary||'',x.notes||'',x.last_updated_by_name||''
  ].map(esc).join(','));
  const blob=new Blob([[headers.join(','),...rows].join('\n')],{type:'text/csv;charset=utf-8;'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download='PILARK-Research-Schedule-'+new Date().toISOString().slice(0,10)+'.csv';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}

async function loadResearchNoteCounts(){
  try{
    const {data}=await window.PILARK_CMS.client.from('research_activity_notes').select('research_item_id');
    const map=new Map();
    (data||[]).forEach(r=>map.set(r.research_item_id,(map.get(r.research_item_id)||0)+1));
    researchScheduleState.noteCountByItem=map;
  }catch(_){}
}

async function loadResearchTeamMembersQuick(){
  try{
    const {data}=await window.PILARK_CMS.client
      .from('research_team_whatsapp_directory')
      .select('id,member_name,role_title,specialty,wa_phone,can_edit_schedule,receive_alerts,is_active')
      .order('member_name',{ascending:true});
    if(Array.isArray(data)){
      researchScheduleState.teamMembers=data;
      const b=document.getElementById('researchTeamCountBadge');
      if(b)b.textContent=String(data.filter(m=>m.is_active!==false).length);
      researchSyncTeamPicDatalist();
    }
  }catch(_){}
}

function researchSyncTeamPicDatalist(){
  const dl=document.getElementById('researchTeamPicDatalist');
  if(!dl)return;
  const names=[...new Set((researchScheduleState.teamMembers||[])
    .filter(m=>m&&m.is_active!==false&&m.member_name)
    .map(m=>String(m.member_name).trim()))];
  dl.innerHTML=names.map(nm=>'<option value="'+researchEscape(nm)+'"></option>').join('');
}

async function loadResearchSchedule(){
  if(!cloudReady()||!hasAdminPermission('research.manage'))return;
  const status=document.getElementById('researchScheduleStatus');
  if(status)status.textContent='Memuat jadwal riset…';
  const [schedRes]=await Promise.all([
    window.PILARK_CMS.client.from('research_schedule_items').select(RESEARCH_SELECT_COLS).order('sort_order',{ascending:true}),
    loadResearchTeamMembersQuick(),
    loadResearchNoteCounts()
  ]);
  const {data,error}=schedRes;
  if(error){if(status)status.textContent='Gagal memuat jadwal riset: '+error.message;return;}
  researchScheduleState.items=data||[]; researchScheduleState.loaded=true;
  researchRenderHeader();
  researchApplyCalculatedProgress();
  researchRecalculateParents();
  researchPopulateGroupDropdown();
  researchApplyFilters();
  if(status)status.textContent='';
  if(researchScheduleState.activeTab==='logs')loadResearchGlobalLogs();
  if(researchScheduleState.activeTab==='team')loadResearchTeamAndWaLogs();
}

/* ---------- SUB-TAB SWITCHING ---------- */
function researchSwitchTab(tab){
  researchScheduleState.activeTab=tab;
  document.querySelectorAll('.research-subtab').forEach(b=>b.classList.toggle('active',b.dataset.researchTab===tab));
  ['gantt','logs','team'].forEach(t=>{
    const pane=document.getElementById('researchTab-'+t);
    if(pane){pane.hidden=t!==tab;pane.classList.toggle('active',t===tab);}
  });
  if(tab==='logs')loadResearchGlobalLogs();
  if(tab==='team')loadResearchTeamAndWaLogs();
}

/* ---------- SUB-TAB 2: GLOBAL LAB NOTES & AUDIT HISTORY ---------- */
async function loadResearchGlobalLogs(){
  if(!cloudReady())return;
  const notesEl=document.getElementById('researchGlobalNotesList');
  const histEl=document.getElementById('researchGlobalHistoryList');
  const typeFilter=document.getElementById('researchLogTypeFilter')?.value||'';
  const c=window.PILARK_CMS.client;
  const [nRes,hRes]=await Promise.all([
    c.from('research_activity_notes').select('id,research_item_id,author_name,author_role,source,note_type,content,created_at,research_schedule_items(code,name)').order('created_at',{ascending:false}).limit(80),
    c.from('research_progress_history').select('id,research_item_id,old_progress,new_progress,old_status,new_status,old_start_week,new_start_week,old_end_week,new_end_week,change_type,note,changed_by_name,source,changed_at,research_schedule_items(code,name)').order('changed_at',{ascending:false}).limit(80)
  ]);
  const notes=(nRes.data||[]).filter(n=>!typeFilter||n.note_type===typeFilter);
  if(notesEl){
    notesEl.innerHTML=notes.length?notes.map(n=>{
      const it=n.research_schedule_items||{};
      return '<div class="research-feed-card">'+
        '<div class="research-feed-meta"><div><span class="research-type-tag '+researchEscape(n.note_type)+'">'+researchEscape(researchNoteTypeLabel(n.note_type))+'</span> '+
        '<strong>'+researchEscape(it.code||'?')+' — '+researchEscape(it.name||'')+'</strong></div>'+
        '<div>'+(n.source==='whatsapp_kai'?'<span class="research-source-tag">WA Kai</span> ':'')+researchEscape(n.author_name)+' · '+researchEscape(researchFormatDateTime(n.created_at))+'</div></div>'+
        '<div>'+researchEscape(n.content)+'</div></div>';
    }).join(''):'<div class="research-empty">Belum ada catatan riset. Klik aktivitas mana saja di Gantt atau kirim update ke Kai via WhatsApp.</div>';
  }
  const hist=hRes.data||[];
  if(histEl){
    histEl.innerHTML=hist.length?hist.map(h=>{
      const it=h.research_schedule_items||{};
      const parts=[];
      if(Number(h.old_progress)!==Number(h.new_progress))parts.push('Progres '+Math.round(h.old_progress)+'% → '+Math.round(h.new_progress)+'%');
      if(h.old_status!==h.new_status)parts.push('Status '+researchStatusLabel(h.old_status)+' → '+researchStatusLabel(h.new_status));
      if(h.old_start_week!==h.new_start_week||h.old_end_week!==h.new_end_week)parts.push('Jadwal W'+(h.old_start_week||'?')+'–W'+(h.old_end_week||'?')+' → W'+(h.new_start_week||'?')+'–W'+(h.new_end_week||'?'));
      return '<div class="research-feed-card">'+
        '<div class="research-feed-meta"><strong>'+researchEscape(it.code||'?')+' — '+researchEscape(it.name||'')+'</strong>'+
        '<div>'+(h.source==='whatsapp_kai'?'<span class="research-source-tag">WA Kai</span> ':'')+researchEscape(h.changed_by_name||'Admin CMS')+' · '+researchEscape(researchFormatDateTime(h.changed_at))+'</div></div>'+
        '<div>'+researchEscape(parts.join(' · ')||'Update aktivitas')+(h.note?' — <em>'+researchEscape(h.note)+'</em>':'')+'</div></div>';
    }).join(''):'<div class="research-empty">Belum ada riwayat perubahan jadwal/progres.</div>';
  }
}

/* ---------- SUB-TAB 3: R&D TEAM DIRECTORY & KAI WA COORDINATION ---------- */
async function loadResearchTeamCountBadge(){
  try{
    const {count}=await window.PILARK_CMS.client.from('research_team_whatsapp_directory').select('id',{count:'exact',head:true}).eq('is_active',true);
    const b=document.getElementById('researchTeamCountBadge');
    if(b)b.textContent=String(count||0);
  }catch(_){}
}
async function loadResearchTeamAndWaLogs(){
  if(!cloudReady())return;
  const tbody=document.getElementById('researchTeamBody');
  const logEl=document.getElementById('researchWaCoordList');
  const c=window.PILARK_CMS.client;
  const [tRes,wRes]=await Promise.all([
    c.from('research_team_whatsapp_directory').select('*').order('member_name',{ascending:true}),
    c.from('research_wa_messages').select('*').order('created_at',{ascending:false}).limit(60)
  ]);
  const team=tRes.data||[];
  researchScheduleState.teamMembers=team;
  const badge=document.getElementById('researchTeamCountBadge');
  if(badge)badge.textContent=String(team.filter(m=>m.is_active).length);
  researchSyncTeamPicDatalist();
  if(researchScheduleState.loaded)researchApplyFilters();

  if(tbody){
    tbody.innerHTML=team.length?team.map(m=>'<tr>'+
      '<td><strong>'+researchEscape(m.member_name)+'</strong></td>'+
      '<td>'+researchEscape(m.role_title)+'</td>'+
      '<td>'+researchEscape(m.specialty||'—')+'</td>'+
      '<td><code>+'+researchEscape(m.wa_phone)+'</code></td>'+
      '<td>'+(m.can_edit_schedule?'<span class="research-status-pill completed">Boleh Edit</span>':'<span class="research-status-pill planned">Read-only</span>')+'</td>'+
      '<td>'+(m.is_active?'<span class="research-status-pill in_progress">Aktif</span>':'<span class="research-status-pill on_hold">Nonaktif</span>')+'</td>'+
      '<td><div style="display:flex;gap:6px"><button type="button" class="accounting-small-btn" data-rd-member-edit="'+m.id+'">Edit</button><button type="button" class="accounting-small-btn danger-btn" data-rd-member-del="'+m.id+'">Hapus</button></div></td>'+
    '</tr>').join(''):'<tr><td colspan="7" class="research-empty">Belum ada engineer/researcher yang didaftarkan. Klik "+ Tambah Engineer / Researcher" kapan saja saat nomor sudah siap.</td></tr>';
  }
  const wa=wRes.data||[];
  if(logEl){
    logEl.innerHTML=wa.length?wa.map(w=>{
      const isOut=w.direction==='outbound';
      const codes=(w.related_codes||[]).length?' · WBS: '+(w.related_codes||[]).join(', '):'';
      return '<div class="research-wa-bubble '+(isOut?'outbound':'inbound')+'">'+
        '<div class="research-feed-meta"><strong>'+(isOut?'Kai (R&D AI) → '+researchEscape(w.member_name):researchEscape(w.member_name)+' ('+researchEscape(w.member_role||'R&D')+') → Kai')+'</strong>'+
        '<span>'+researchEscape(researchFormatDateTime(w.created_at))+researchEscape(codes)+'</span></div>'+
        '<div style="white-space:pre-wrap">'+researchEscape(w.message_text||'')+'</div></div>';
    }).join(''):'<div class="research-empty">Belum ada percakapan koordinasi WA antara tim R&D dan Kai.</div>';
  }
}

function researchOpenMemberModal(id){
  const modal=document.getElementById('researchTeamMemberModal'); if(!modal)return;
  const m=researchScheduleState.teamMembers.find(x=>x.id===id);
  document.getElementById('researchTeamMemberTitle').textContent=m?'Edit Engineer / Researcher':'Tambah Engineer / Researcher';
  document.getElementById('researchMemberId').value=m?.id||'';
  document.getElementById('researchMemberName').value=m?.member_name||'';
  document.getElementById('researchMemberRole').value=m?.role_title||'Researcher';
  document.getElementById('researchMemberSpecialty').value=m?.specialty||'';
  document.getElementById('researchMemberPhone').value=m?.wa_phone||'';
  document.getElementById('researchMemberCanEdit').checked=m?Boolean(m.can_edit_schedule):true;
  document.getElementById('researchMemberAlerts').checked=m?Boolean(m.receive_alerts):true;
  document.getElementById('researchMemberActive').checked=m?Boolean(m.is_active):true;
  modal.hidden=false;
}
function researchCloseMemberModal(){const m=document.getElementById('researchTeamMemberModal');if(m)m.hidden=true;}
async function researchSaveMember(e){
  e.preventDefault();
  const id=document.getElementById('researchMemberId').value||null;
  let digits=document.getElementById('researchMemberPhone').value.replace(/\D+/g,'');
  if(digits.startsWith('0'))digits='62'+digits.slice(1);
  if(digits.length<9||digits.length>15){alert('Masukkan nomor WhatsApp yang valid (mis. 0812... atau 62812...).');return;}
  const payload={
    member_name:document.getElementById('researchMemberName').value.trim(),
    role_title:document.getElementById('researchMemberRole').value.trim()||'Researcher',
    specialty:document.getElementById('researchMemberSpecialty').value.trim()||null,
    wa_phone:digits,
    can_edit_schedule:document.getElementById('researchMemberCanEdit').checked,
    receive_alerts:document.getElementById('researchMemberAlerts').checked,
    is_active:document.getElementById('researchMemberActive').checked,
    updated_at:new Date().toISOString()
  };
  const st=document.getElementById('researchTeamStatus');
  try{
    if(st)st.textContent='Menyimpan anggota R&D…';
    const c=window.PILARK_CMS.client;
    const res=id
      ? await c.from('research_team_whatsapp_directory').update(payload).eq('id',id)
      : await c.from('research_team_whatsapp_directory').insert(payload);
    if(res.error)throw res.error;
    researchCloseMemberModal();
    await loadResearchTeamAndWaLogs();
    if(st)st.textContent='';
  }catch(err){if(st)st.textContent='Gagal menyimpan: '+err.message;}
}

/* ---------- ACTIVITY INSPECTOR MODAL (UNLOCKED PROGRESS, STATUS, SHIFT, LAB NOTES & HISTORY) ---------- */
function researchUpdateModalBaselineBadge(){
  const id=document.getElementById('researchActivityId').value;
  const item=researchScheduleState.items.find(x=>x.id===id);
  const badge=document.getElementById('researchBaselineBadge');
  if(!badge)return;
  const s=Number(document.getElementById('researchActivityStart').value)||0;
  const e=Number(document.getElementById('researchActivityEnd').value)||0;
  const bs=item?.baseline_start_week??item?.start_week??s;
  const be=item?.baseline_end_week??item?.end_week??e;
  if(!bs||!be){badge.textContent='Baseline: Belum dijadwalkan';badge.className='research-variance-pill neutral';return;}
  const diff=(e&&be)?(e-be):0;
  badge.textContent='Baseline: W'+bs+'–W'+be+(diff===0?' · On Track':diff>0?' · Mundur +'+diff+'w':' · Maju '+diff+'w');
  badge.className='research-variance-pill '+(diff===0?'neutral':diff>0?'late':'early');
}

async function researchLoadItemInspectorFeeds(itemId){
  const notesEl=document.getElementById('researchItemNotesList');
  const histEl=document.getElementById('researchItemHistoryList');
  const histCount=document.getElementById('researchItemHistoryCount');
  if(!itemId||!notesEl||!histEl)return;
  notesEl.innerHTML='<div class="research-empty" style="padding:10px">Memuat catatan…</div>';
  const c=window.PILARK_CMS.client;
  const [nRes,hRes]=await Promise.all([
    c.from('research_activity_notes').select('*').eq('research_item_id',itemId).order('created_at',{ascending:false}).limit(25),
    c.from('research_progress_history').select('*').eq('research_item_id',itemId).order('changed_at',{ascending:false}).limit(25)
  ]);
  const notes=nRes.data||[];
  notesEl.innerHTML=notes.length?notes.map(n=>'<div class="research-feed-card">'+
    '<div class="research-feed-meta"><div><span class="research-type-tag '+researchEscape(n.note_type)+'">'+researchEscape(researchNoteTypeLabel(n.note_type))+'</span> '+(n.source==='whatsapp_kai'?'<span class="research-source-tag">WA Kai</span> ':'')+'<strong>'+researchEscape(n.author_name)+'</strong></div><span>'+researchEscape(researchFormatDateTime(n.created_at))+'</span></div>'+
    '<div>'+researchEscape(n.content)+'</div></div>').join(''):'<div class="research-empty" style="padding:10px">Belum ada catatan kronologis pada aktivitas ini.</div>';

  const hist=hRes.data||[];
  if(histCount)histCount.textContent=String(hist.length);
  histEl.innerHTML=hist.length?hist.map(h=>{
    const parts=[];
    if(Number(h.old_progress)!==Number(h.new_progress))parts.push('Progres '+Math.round(h.old_progress)+'% → '+Math.round(h.new_progress)+'%');
    if(h.old_status!==h.new_status)parts.push('Status '+researchStatusLabel(h.old_status)+' → '+researchStatusLabel(h.new_status));
    if(h.old_start_week!==h.new_start_week||h.old_end_week!==h.new_end_week)parts.push('Jadwal W'+(h.old_start_week||'?')+'–W'+(h.old_end_week||'?')+' → W'+(h.new_start_week||'?')+'–W'+(h.new_end_week||'?'));
    return '<div class="research-feed-card"><div class="research-feed-meta"><strong>'+researchEscape(h.changed_by_name||'Admin CMS')+'</strong><span>'+researchEscape(researchFormatDateTime(h.changed_at))+'</span></div><div>'+researchEscape(parts.join(' · ')||'Update')+(h.note?' — <em>'+researchEscape(h.note)+'</em>':'')+'</div></div>';
  }).join(''):'<div class="research-empty" style="padding:10px">Belum ada riwayat perubahan.</div>';
}

function researchOpenModal(id){
  const modal=document.getElementById('researchActivityModal'); if(!modal)return;
  const item=researchScheduleState.items.find(x=>x.id===id);
  const title=document.getElementById('researchActivityTitle');
  const delBtn=document.getElementById('researchActivityDelete');
  const notesBlock=document.getElementById('researchModalNotesBlock');
  const cascadeWrap=document.getElementById('researchCascadeWrap');
  const rollupHint=document.getElementById('researchProgressRollupHint');
  const progInput=document.getElementById('researchActivityProgress');
  const progRange=document.getElementById('researchActivityProgressRange');
  const statusInput=document.getElementById('researchActivityStatus');

  if(item){
    const hasKids=researchHasChildren(item);
    title.textContent='Edit Activity · '+item.code;
    document.getElementById('researchActivityId').value=item.id;
    document.getElementById('researchActivityCode').value=item.code||'';
    document.getElementById('researchActivityName').value=item.name||'';
    document.getElementById('researchActivityLevel').value=String(item.level||3);
    document.getElementById('researchActivityStart').value=item.start_week||'';
    document.getElementById('researchActivityEnd').value=item.end_week||'';
    statusInput.value=item.calculated_status||item.status||'planned';
    const pVal=Math.round(Number(item.calculated_progress??item.progress??0));
    progInput.value=pVal;
    if(progRange)progRange.value=pVal;
    document.getElementById('researchActivityAssignee').value=item.assignee||'';
    document.getElementById('researchActivityPriority').value=item.priority||'normal';
    document.getElementById('researchActivityDeliverable').value=item.deliverable||'';
    document.getElementById('researchActivityDependency').value=item.dependency||'';
    document.getElementById('researchActivityDocumentUrl').value=item.document_url||'';
    document.getElementById('researchActivityBudget').value=item.budget??'';
    document.getElementById('researchActivityRisk').value=item.risk||'';
    document.getElementById('researchActivityResult').value=item.result_summary||'';
    document.getElementById('researchActivityNotes').value=item.notes||'';
    progInput.disabled=hasKids;
    if(progRange)progRange.disabled=hasKids;
    statusInput.disabled=hasKids;
    if(rollupHint)rollupHint.textContent=hasKids?'Otomatis dihitung dari rata-rata sub-aktivitas di bawahnya.':'Bisa diubah manual (0–100%) atau lewat chat Kai.';
    if(cascadeWrap){cascadeWrap.hidden=!hasKids;document.getElementById('researchActivityCascade').checked=hasKids;}
    if(delBtn)delBtn.hidden=false;
    if(notesBlock){notesBlock.hidden=false;researchLoadItemInspectorFeeds(item.id);}
  }else{
    title.textContent='Add Activity';
    document.getElementById('researchActivityForm').reset();
    document.getElementById('researchActivityId').value='';
    document.getElementById('researchActivityLevel').value='3';
    statusInput.value='planned';
    progInput.value='0';
    if(progRange)progRange.value='0';
    progInput.disabled=false;
    if(progRange)progRange.disabled=false;
    statusInput.disabled=false;
    if(rollupHint)rollupHint.textContent='';
    if(cascadeWrap)cascadeWrap.hidden=true;
    if(delBtn)delBtn.hidden=true;
    if(notesBlock)notesBlock.hidden=true;
  }
  researchUpdateModalBaselineBadge();
  modal.hidden=false;
}
function researchCloseModal(){const m=document.getElementById('researchActivityModal');if(m)m.hidden=true;}

async function researchAddInlineNote(){
  const id=document.getElementById('researchActivityId').value;
  const textEl=document.getElementById('researchNewNoteText');
  const typeEl=document.getElementById('researchNewNoteType');
  const content=(textEl?.value||'').trim();
  if(!id||!content)return;
  const btn=document.getElementById('researchAddNoteBtn');
  if(btn)btn.disabled=true;
  try{
    const c=window.PILARK_CMS.client;
    const actor=researchCurrentActorName();
    const {error}=await c.from('research_activity_notes').insert({
      research_item_id:id,
      author_name:actor,
      author_role:'CMS User',
      source:'cms',
      note_type:typeEl?.value||'update',
      content
    });
    if(error)throw error;
    await c.from('research_schedule_items').update({last_updated_by_name:actor,last_update_source:'cms',updated_at:new Date().toISOString()}).eq('id',id);
    if(textEl)textEl.value='';
    await loadResearchNoteCounts();
    await researchLoadItemInspectorFeeds(id);
    researchRenderRows();
  }catch(err){alert('Gagal menyimpan catatan: '+err.message);}
  finally{if(btn)btn.disabled=false;}
}

async function researchDeleteActivity(){
  const id=document.getElementById('researchActivityId').value;
  const item=researchScheduleState.items.find(x=>x.id===id);
  if(!id||!item)return;
  if(!confirm('Hapus aktivitas "'+item.code+' — '+item.name+'" secara permanen?'))return;
  try{
    const {error}=await window.PILARK_CMS.client.from('research_schedule_items').delete().eq('id',id);
    if(error)throw error;
    researchCloseModal();
    await loadResearchSchedule();
  }catch(err){alert('Gagal menghapus: '+err.message);}
}

async function researchSaveActivity(e){
  e.preventDefault();
  const id=document.getElementById('researchActivityId').value||null;
  const existing=id?researchScheduleState.items.find(x=>x.id===id):null;
  const start=Number(document.getElementById('researchActivityStart').value)||null;
  const end=Number(document.getElementById('researchActivityEnd').value)||null;
  if(start&&end&&end<start){alert('End week tidak boleh lebih kecil dari Start week.');return;}
  const lvl=Number(document.getElementById('researchActivityLevel').value)||3;
  const prog=Math.max(0,Math.min(100,Math.round(Number(document.getElementById('researchActivityProgress').value)||0)));
  const statusVal=document.getElementById('researchActivityStatus').value||'planned';
  const todayIso=new Date().toISOString().slice(0,10);
  const actor=researchCurrentActorName();

  const payload={
    code:document.getElementById('researchActivityCode').value.trim(),
    name:document.getElementById('researchActivityName').value.trim(),
    level:lvl,
    item_type:lvl===1?'group':lvl===2?'work_package':'task',
    start_week:start,end_week:end,duration_weeks:start&&end?end-start+1:null,
    status:statusVal,
    progress:prog,
    priority:document.getElementById('researchActivityPriority').value,
    deliverable:document.getElementById('researchActivityDeliverable').value.trim()||null,
    dependency:document.getElementById('researchActivityDependency').value.trim()||null,
    document_url:document.getElementById('researchActivityDocumentUrl').value.trim()||null,
    budget:Number(document.getElementById('researchActivityBudget').value)||null,
    result_summary:document.getElementById('researchActivityResult').value.trim()||null,
    risk:document.getElementById('researchActivityRisk').value.trim()||null,
    assignee:document.getElementById('researchActivityAssignee').value.trim()||null,
    notes:document.getElementById('researchActivityNotes').value.trim()||null,
    last_updated_by_name:actor,
    last_update_source:'cms',
    updated_at:new Date().toISOString()
  };
  if(!existing){
    payload.sort_order=999;
    payload.baseline_start_week=start;
    payload.baseline_end_week=end;
  }else if(existing.baseline_start_week==null&&start){
    payload.baseline_start_week=existing.start_week||start;
    payload.baseline_end_week=existing.end_week||end;
  }
  if(statusVal==='in_progress'&&!existing?.actual_start_date)payload.actual_start_date=todayIso;
  if(statusVal==='completed'){
    if(!existing?.actual_start_date)payload.actual_start_date=todayIso;
    payload.actual_end_date=todayIso;
    payload.progress=100;
  }
  if(!payload.code||!payload.name){alert('Code dan nama aktivitas wajib diisi.');return;}
  const statusEl=document.getElementById('researchScheduleStatus');
  try{
    if(statusEl)statusEl.textContent='Menyimpan…';
    const c=window.PILARK_CMS.client;
    const result=id
      ? await c.from('research_schedule_items').update(payload).eq('id',id)
      : await c.from('research_schedule_items').insert(payload);
    if(result.error)throw result.error;

    if(existing){
      const delta=(start&&existing.start_week)?(start-Number(existing.start_week)):0;
      const doCascade=Boolean(document.getElementById('researchActivityCascade')?.checked) && !document.getElementById('researchCascadeWrap')?.hidden && delta!==0;
      if(doCascade){
        const prefix=String(existing.code)+'.';
        const kids=researchScheduleState.items.filter(k=>String(k.code||'').startsWith(prefix)&&k.start_week&&k.end_week);
        for(const k of kids){
          const dur=Math.max(1,Number(k.end_week)-Number(k.start_week)+1);
          let ns=Number(k.start_week)+delta,ne=ns+dur-1;
          if(ns<1){ns=1;ne=Math.min(76,ns+dur-1);}
          if(ne>76){ne=76;ns=Math.max(1,ne-dur+1);}
          await c.from('research_schedule_items').update({start_week:ns,end_week:ne,duration_weeks:ne-ns+1,last_updated_by_name:actor,last_update_source:'cms',updated_at:new Date().toISOString()}).eq('id',k.id);
          await researchLogHistoryRow(k,{start_week:ns,end_week:ne},'schedule_shift','Cascade dari '+existing.code+' ('+(delta>0?'+':'')+delta+'w)');
        }
      }
      const changed=Number(existing.progress||0)!==payload.progress||existing.status!==payload.status||existing.start_week!==start||existing.end_week!==end;
      if(changed){
        await researchLogHistoryRow(existing,payload,(existing.start_week!==start||existing.end_week!==end)?'schedule_shift':'progress','Diubah via Inspector CMS');
      }
    }

    researchCloseModal();
    await loadResearchSchedule();
    await researchSyncScheduleBounds(true);
    researchApplyCalculatedProgress();
    researchRecalculateParents();
    researchApplyFilters();
  }catch(err){if(statusEl)statusEl.textContent='Gagal menyimpan: '+err.message;}
}

/* ---------- BULK SCHEDULE SHIFT MODAL ---------- */
function researchComputeBulkTargets(){
  const scope=document.getElementById('researchBulkScope')?.value||'code';
  if(scope==='code'){
    const code=document.getElementById('researchBulkCodeSelect')?.value||'';
    return researchScheduleState.items.filter(x=>(String(x.code)===code||String(x.code).startsWith(code+'.'))&&x.start_week&&x.end_week);
  }
  const afterW=Number(document.getElementById('researchBulkAfterWeek')?.value)||1;
  return researchScheduleState.items.filter(x=>Number(x.start_week||0)>=afterW && x.end_week);
}
function researchUpdateBulkPreview(){
  const prev=document.getElementById('researchBulkPreview'); if(!prev)return;
  const targets=researchComputeBulkTargets();
  const dir=Number(document.getElementById('researchBulkDirection')?.value||1);
  const weeks=Math.max(1,Number(document.getElementById('researchBulkWeeks')?.value)||1);
  const label=dir>0?('dimundurkan +'+weeks+' minggu'):('dimajukan −'+weeks+' minggu');
  prev.textContent='Pratinjau: '+targets.length+' aktivitas akan '+label+' (baseline awal tetap tersimpan).';
}
function researchOpenBulkShiftModal(){
  const m=document.getElementById('researchBulkShiftModal'); if(!m)return;
  researchPopulateGroupDropdown();
  researchUpdateBulkPreview();
  m.hidden=false;
}
function researchCloseBulkShiftModal(){const m=document.getElementById('researchBulkShiftModal');if(m)m.hidden=true;}
async function researchApplyBulkShift(e){
  e.preventDefault();
  const targets=researchComputeBulkTargets();
  if(!targets.length){alert('Tidak ada aktivitas yang cocok dengan cakupan.');return;}
  const dir=Number(document.getElementById('researchBulkDirection').value||1);
  const weeks=Math.max(1,Number(document.getElementById('researchBulkWeeks').value)||1);
  const delta=dir*weeks;
  const markDelayed=Boolean(document.getElementById('researchBulkMarkDelayed').checked)&&delta>0;
  const reason=document.getElementById('researchBulkReason').value.trim();
  const statusEl=document.getElementById('researchScheduleStatus');
  const actor=researchCurrentActorName();
  const c=window.PILARK_CMS.client;
  const nowIso=new Date().toISOString();
  try{
    if(statusEl)statusEl.textContent='Menggeser '+targets.length+' aktivitas…';
    for(const item of targets){
      const dur=Math.max(1,Number(item.end_week)-Number(item.start_week)+1);
      let ns=Number(item.start_week)+delta,ne=ns+dur-1;
      if(ns<1){ns=1;ne=Math.min(76,ns+dur-1);}
      if(ne>76){ne=76;ns=Math.max(1,ne-dur+1);}
      const nextStatus=(markDelayed&&item.status!=='completed')?'delayed':item.status;
      await c.from('research_schedule_items').update({
        start_week:ns,end_week:ne,duration_weeks:ne-ns+1,
        baseline_start_week:item.baseline_start_week??item.start_week,
        baseline_end_week:item.baseline_end_week??item.end_week,
        status:nextStatus,
        last_updated_by_name:actor,last_update_source:'cms',updated_at:nowIso
      }).eq('id',item.id);
      await researchLogHistoryRow(item,{start_week:ns,end_week:ne,status:nextStatus},'schedule_shift',reason);
    }
    const root=targets[0];
    if(root){
      await c.from('research_activity_notes').insert({
        research_item_id:root.id,author_name:actor,author_role:'CMS User',source:'cms',
        note_type:'schedule_change',
        content:(delta>0?'Geser massal mundur +'+weeks+' minggu':'Geser massal maju −'+weeks+' minggu')+' ('+targets.length+' aktivitas): '+reason
      });
    }
    researchCloseBulkShiftModal();
    await loadResearchSchedule();
    await researchSyncScheduleBounds(true);
    researchApplyCalculatedProgress();
    researchRecalculateParents();
    researchApplyFilters();
    if(statusEl)statusEl.textContent='Berhasil menggeser '+targets.length+' aktivitas.';
    setTimeout(()=>{if(statusEl)statusEl.textContent='';},3500);
  }catch(err){if(statusEl)statusEl.textContent='Gagal geser jadwal: '+err.message;}
}

/* ---------- BULK PIC MANAGER & KAI WHATSAPP CONFIRMATION ---------- */
function researchOpenBulkPicModal(){
  const modal=document.getElementById('researchBulkPicModal');
  if(!modal)return;
  const scopeSel=document.getElementById('researchBulkPicScope');
  const picSel=document.getElementById('researchBulkPicAssignee');
  const customWrap=document.getElementById('researchBulkPicCustomWrap');
  const customInput=document.getElementById('researchBulkPicCustomInput');
  const statusEl=document.getElementById('researchBulkPicStatus');
  if(statusEl)statusEl.textContent='';
  if(customWrap)customWrap.hidden=true;
  if(customInput)customInput.value='';

  if(scopeSel){
    const groupsAndWps=researchScheduleState.items.filter(x=>Number(x.level||3)<=2);
    scopeSel.innerHTML='<option value="__ALL__">Seluruh Jadwal Riset ('+researchScheduleState.items.length+' item WBS)</option>'+
      groupsAndWps.map(x=>{
        const prefix=Number(x.level)===1?'Group ':'  ↳ WP ';
        return '<option value="'+researchEscape(x.code)+'">'+prefix+researchEscape(x.code)+' — '+researchEscape(x.name)+'</option>';
      }).join('');
  }
  if(picSel){
    const members=(researchScheduleState.teamMembers||[]).filter(m=>m&&m.is_active!==false&&m.member_name);
    picSel.innerHTML='<option value="">— Kosongkan PIC (Belum ditugaskan)</option>'+
      members.map(m=>'<option value="'+researchEscape(m.member_name)+'">'+researchEscape(m.member_name)+(m.role_title?' ('+researchEscape(m.role_title)+')':'')+'</option>').join('')+
      '<option value="__custom__">✎ Ketik nama lain…</option>';
  }
  modal.hidden=false;
}
function researchCloseBulkPicModal(){
  const modal=document.getElementById('researchBulkPicModal');
  if(modal)modal.hidden=true;
}
async function researchApplyBulkPic(e){
  e.preventDefault();
  const scope=document.getElementById('researchBulkPicScope')?.value||'';
  const rawPic=document.getElementById('researchBulkPicAssignee')?.value??'';
  const customPic=document.getElementById('researchBulkPicCustomInput')?.value.trim()||'';
  const statusEl=document.getElementById('researchBulkPicStatus');
  const finalPic=rawPic==='__custom__'?customPic:rawPic.trim();
  if(rawPic==='__custom__'&&!finalPic){
    if(statusEl)statusEl.textContent='Silakan ketik nama PIC terlebih dahulu.';
    return;
  }
  const targets=scope==='__ALL__'
    ? researchScheduleState.items
    : researchScheduleState.items.filter(x=>String(x.code)===scope||String(x.code).startsWith(scope+'.'));
  if(!targets.length){
    if(statusEl)statusEl.textContent='Tidak ada item WBS pada cakupan ini.';
    return;
  }
  if(statusEl)statusEl.textContent='Menyimpan PIC untuk '+targets.length+' aktivitas…';
  try{
    const c=window.PILARK_CMS.client;
    const actor=researchCurrentActorName();
    const nowIso=new Date().toISOString();
    const ids=targets.map(x=>x.id);
    const {error}=await c.from('research_schedule_items')
      .update({assignee:finalPic||null,last_updated_by_name:actor,last_update_source:'cms',updated_at:nowIso})
      .in('id',ids);
    if(error)throw error;
    await loadResearchSchedule();
    researchCloseBulkPicModal();
    const topStatus=document.getElementById('researchScheduleStatus');
    if(topStatus){
      topStatus.textContent=finalPic
        ? 'PIC "'+finalPic+'" diterapkan ke '+targets.length+' aktivitas.'
        : 'PIC berhasil dikosongkan pada '+targets.length+' aktivitas.';
      setTimeout(()=>{if(topStatus)topStatus.textContent='';},3500);
    }
  }catch(err){
    if(statusEl)statusEl.textContent='Gagal menyimpan PIC: '+(err?.message||err);
  }
}
async function researchClearAllPics(){
  const filledCount=researchScheduleState.items.filter(x=>x.assignee&&String(x.assignee).trim()).length;
  if(!filledCount){
    const s=document.getElementById('researchBulkPicStatus');
    if(s)s.textContent='Semua kolom PIC saat ini sudah kosong.';
    return;
  }
  if(!confirm('Kosongkan kolom PIC pada '+filledCount+' aktivitas riset?'))return;
  const statusEl=document.getElementById('researchBulkPicStatus');
  if(statusEl)statusEl.textContent='Mengosongkan seluruh PIC…';
  try{
    const c=window.PILARK_CMS.client;
    const actor=researchCurrentActorName();
    const ids=researchScheduleState.items.filter(x=>x.assignee&&String(x.assignee).trim()).map(x=>x.id);
    const {error}=await c.from('research_schedule_items')
      .update({assignee:null,last_updated_by_name:actor,last_update_source:'cms',updated_at:new Date().toISOString()})
      .in('id',ids);
    if(error)throw error;
    await loadResearchSchedule();
    if(statusEl)statusEl.textContent='✓ Seluruh PIC ('+ids.length+' item) berhasil dikosongkan.';
  }catch(err){
    if(statusEl)statusEl.textContent='Gagal mengosongkan PIC: '+(err?.message||err);
  }
}
async function researchAskKaiPicViaWa(){
  const btn=document.getElementById('researchAskKaiPicWaBtn');
  const statusEl=document.getElementById('researchBulkPicStatus');
  const activeCount=(researchScheduleState.teamMembers||[]).filter(m=>m&&m.is_active!==false&&m.receive_alerts!==false).length;
  if(!activeCount){
    if(statusEl)statusEl.textContent='Belum ada anggota aktif di tab Tim R&D & WA Kai.';
    return;
  }
  if(!confirm('Kirim pesan WhatsApp dari Kai ke '+activeCount+' anggota Tim R&D aktif untuk konfirmasi pembagian PIC Group 1–11?'))return;
  if(btn)btn.disabled=true;
  if(statusEl)statusEl.textContent='Mengirim pesan konfirmasi PIC lewat WhatsApp Kai…';
  try{
    const {data:{session}}=await window.PILARK_CMS.client.auth.getSession();
    const token=session?.access_token;
    if(!token)throw new Error('Sesi login tidak ditemukan.');
    const fnUrl=(window.PILARK_SUPABASE_URL||'https://seelqcgjfuuwurslwtgf.supabase.co')+'/functions/v1/ai-office-agent';
    const res=await fetch(fnUrl,{
      method:'POST',
      headers:{'Authorization':'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({action:'research_ask_pic_wa'})
    });
    const out=await res.json().catch(()=>({}));
    if(!res.ok||!out.ok)throw new Error(out.error||'Gagal mengirim WA konfirmasi.');
    if(statusEl)statusEl.textContent='✓ Kai mengirim konfirmasi PIC ke '+out.sent_count+'/'+out.total+' anggota Tim R&D via WA! Begitu mereka balas, Kai langsung update kolom PIC.';
    if(researchScheduleState.activeTab==='team')loadResearchTeamAndWaLogs();
  }catch(err){
    if(statusEl)statusEl.textContent='Gagal mengirim WA Kai: '+(err?.message||err);
  }finally{
    if(btn)btn.disabled=false;
  }
}

function initResearchSchedule(){
  researchRenderHeader();
  document.querySelectorAll('.research-subtab').forEach(btn=>btn.addEventListener('click',()=>researchSwitchTab(btn.dataset.researchTab)));
  document.getElementById('researchSearch')?.addEventListener('input',researchApplyFilters);
  document.getElementById('researchGroupFilter')?.addEventListener('change',researchApplyFilters);
  document.getElementById('researchStatusFilter')?.addEventListener('change',researchApplyFilters);
  document.getElementById('researchLevelFilter')?.addEventListener('change',researchApplyFilters);
  document.getElementById('researchLogTypeFilter')?.addEventListener('change',loadResearchGlobalLogs);
  document.getElementById('researchAddBtn')?.addEventListener('click',()=>researchOpenModal(null));
  document.getElementById('researchRefreshBtn')?.addEventListener('click',loadResearchSchedule);
  document.getElementById('researchJumpTodayBtn')?.addEventListener('click',researchJumpToToday);
  document.getElementById('researchBulkPicBtn')?.addEventListener('click',researchOpenBulkPicModal);
  document.getElementById('researchExportCsvBtn')?.addEventListener('click',researchExportCsv);
  document.getElementById('researchBulkShiftBtn')?.addEventListener('click',researchOpenBulkShiftModal);
  document.getElementById('researchAddMemberBtn')?.addEventListener('click',()=>researchOpenMemberModal(null));
  document.getElementById('researchRefreshWaLogBtn')?.addEventListener('click',loadResearchTeamAndWaLogs);

  document.getElementById('researchCollapseToggleBtn')?.addEventListener('click',e=>{
    const allGroups=researchScheduleState.items.filter(x=>Number(x.level||3)===1).map(x=>String(x.code));
    if(researchScheduleState.collapsedGroups.size<allGroups.length){
      allGroups.forEach(c=>researchScheduleState.collapsedGroups.add(c));
      e.target.textContent='▸ Buka Semua Group';
    }else{
      researchScheduleState.collapsedGroups.clear();
      e.target.textContent='▾ Ringkas Group';
    }
    researchApplyFilters();
  });

  document.getElementById('researchQuickPills')?.addEventListener('click',e=>{
    const pill=e.target.closest('[data-qfilter]'); if(!pill)return;
    researchScheduleState.quickFilter=pill.dataset.qfilter||'all';
    document.querySelectorAll('#researchQuickPills .research-qpill').forEach(p=>p.classList.toggle('active',p===pill));
    researchApplyFilters();
  });

  // Floating Quick-Progress Popover (single clean instance for all leaf rows)
  let activeProgPopoverId=null;
  function researchGetProgPopover(){
    let pop=document.getElementById('researchProgPopover');
    if(!pop){
      pop=document.createElement('div');
      pop.id='researchProgPopover';
      pop.className='research-prog-popover';
      pop.setAttribute('role','dialog');
      pop.setAttribute('aria-label','Update Progres Aktivitas');
      pop.hidden=true;
      document.body.appendChild(pop);
    }
    return pop;
  }
  function researchCloseProgPopover(){
    const pop=document.getElementById('researchProgPopover');
    if(pop)pop.hidden=true;
    activeProgPopoverId=null;
  }
  function researchOpenProgPopover(id,anchorEl){
    const item=researchScheduleState.items.find(x=>x.id===id);
    if(!item||!anchorEl)return;
    const pop=researchGetProgPopover();
    if(!pop.hidden && activeProgPopoverId===id){researchCloseProgPopover();return;}
    activeProgPopoverId=id;
    const cur=Math.max(0,Math.min(100,Math.round(Number(item.progress||0))));
    const presets=[0,25,50,75,100];
    pop.innerHTML=
      '<div class="research-prog-pop-head">'+
        '<strong title="'+researchEscape((item.code?item.code+' — ':'')+item.name)+'">'+researchEscape((item.code?item.code+' · ':'')+item.name)+'</strong>'+
        '<button type="button" class="research-prog-pop-close" data-prog-pop-close aria-label="Tutup">×</button>'+
      '</div>'+
      '<div class="research-prog-pop-presets">'+
        presets.map(v=>'<button type="button" class="research-prog-pop-preset'+(v===100?' is-done':'')+(cur===v?' active':'')+'" data-prog-preset="'+v+'">'+(v===100?'✓ 100%':v+'%')+'</button>').join('')+
      '</div>'+
      '<div class="research-prog-pop-custom">'+
        '<input type="range" min="0" max="100" step="5" value="'+cur+'" data-prog-pop-range aria-label="Progres presisi">'+
        '<input type="number" min="0" max="100" value="'+cur+'" data-prog-pop-num aria-label="Angka progres %">'+
        '<button type="button" class="research-prog-pop-save" data-prog-pop-save>Simpan</button>'+
      '</div>';
    pop.hidden=false;
    const rect=anchorEl.getBoundingClientRect();
    const popW=pop.offsetWidth||258;
    const popH=pop.offsetHeight||126;
    let left=rect.left+(rect.width/2)-(popW/2);
    left=Math.max(10,Math.min(window.innerWidth-popW-10,left));
    let top=rect.bottom+6;
    if(top+popH>window.innerHeight-10){top=Math.max(10,rect.top-popH-6);}
    pop.style.left=Math.round(left)+'px';
    pop.style.top=Math.round(top)+'px';

    const rangeEl=pop.querySelector('[data-prog-pop-range]');
    const numEl=pop.querySelector('[data-prog-pop-num]');
    const commitVal=(val)=>{
      const clamped=Math.max(0,Math.min(100,Math.round(Number(val)||0)));
      researchCloseProgPopover();
      researchQuickUpdate(id,{progress:clamped},{type:'progress'});
    };
    pop.querySelector('[data-prog-pop-close]')?.addEventListener('click',researchCloseProgPopover);
    pop.querySelectorAll('[data-prog-preset]').forEach(btn=>btn.addEventListener('click',()=>commitVal(btn.dataset.progPreset)));
    rangeEl?.addEventListener('input',()=>{if(numEl)numEl.value=rangeEl.value;});
    numEl?.addEventListener('input',()=>{
      const v=Math.max(0,Math.min(100,Number(numEl.value)||0));
      if(rangeEl)rangeEl.value=v;
    });
    numEl?.addEventListener('keydown',ev=>{
      if(ev.key==='Enter'){ev.preventDefault();commitVal(numEl.value);}
    });
    pop.querySelector('[data-prog-pop-save]')?.addEventListener('click',()=>commitVal(numEl?.value??rangeEl?.value??cur));
  }
  document.addEventListener('mousedown',e=>{
    if(!activeProgPopoverId)return;
    const pop=document.getElementById('researchProgPopover');
    if(pop && pop.contains(e.target))return;
    if(e.target.closest('[data-prog-popover]'))return;
    researchCloseProgPopover();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && activeProgPopoverId)researchCloseProgPopover();
  });
  document.getElementById('researchGanttWrap')?.addEventListener('scroll',()=>{
    if(activeProgPopoverId)researchCloseProgPopover();
  },{passive:true});
  window.addEventListener('resize',()=>{
    if(activeProgPopoverId)researchCloseProgPopover();
  },{passive:true});

  // Delegated interactive handlers on Gantt body
  const ganttBody=document.getElementById('researchGanttBody');
  ganttBody?.addEventListener('click',e=>{
    const toggleBtn=e.target.closest('[data-toggle-group]');
    if(toggleBtn){
      researchCloseProgPopover();
      const code=toggleBtn.dataset.toggleGroup;
      if(researchScheduleState.collapsedGroups.has(code))researchScheduleState.collapsedGroups.delete(code);
      else researchScheduleState.collapsedGroups.add(code);
      researchApplyFilters();
      return;
    }
    const shiftBtn=e.target.closest('[data-quick-shift]');
    if(shiftBtn){
      researchCloseProgPopover();
      researchQuickShiftItem(shiftBtn.dataset.quickShift,Number(shiftBtn.dataset.delta||0));
      return;
    }
    const progBtn=e.target.closest('[data-prog-popover]');
    if(progBtn){
      e.stopPropagation();
      researchOpenProgPopover(progBtn.dataset.progPopover,progBtn);
      return;
    }
    const editBtn=e.target.closest('[data-research-edit]');
    if(editBtn){researchCloseProgPopover();researchOpenModal(editBtn.dataset.researchEdit);return;}
    if(e.target.closest('[data-research-pic],[data-quick-status],[data-prog-popover],[data-quick-done]'))return;
    const cell=e.target.closest('[data-research-week]');
    if(cell)researchHandleWeekClick(cell);
  });
  ganttBody?.addEventListener('change',e=>{
    const doneChk=e.target.closest('[data-quick-done]');
    if(doneChk){
      const checked=doneChk.checked;
      researchQuickUpdate(doneChk.dataset.quickDone,{progress:checked?100:0,status:checked?'completed':'planned'},{type:'progress',note:checked?'Ditandai selesai via centang cepat':'Status selesai dibatalkan'});
      return;
    }
    const stSel=e.target.closest('[data-quick-status]');
    if(stSel){
      const val=stSel.value;
      const patch={status:val};
      if(val==='completed')patch.progress=100;
      else if(val==='planned')patch.progress=0;
      researchQuickUpdate(stSel.dataset.quickStatus,patch,{type:'status'});
      return;
    }
    const picSel=e.target.closest('select[data-research-pic]');
    if(picSel){
      const id=picSel.dataset.researchPic;
      const item=researchScheduleState.items.find(x=>x.id===id);
      if(!item)return;
      let val=picSel.value;
      if(val==='__custom__'){
        const entered=prompt('Ketik nama PIC untuk '+item.code+' — '+item.name+':',item.assignee||'');
        if(entered===null){
          picSel.value=item.assignee||'';
          return;
        }
        val=entered.trim();
      }
      picSel.classList.toggle('is-empty',!val);
      researchQuickUpdate(id,{assignee:val||null});
      return;
    }
  });
  ganttBody?.addEventListener('keydown',e=>{
    const pic=e.target.closest('input[data-research-pic]');
    if(pic&&e.key==='Enter'){e.preventDefault();pic.blur();}
  });
  ganttBody?.addEventListener('blur',e=>{
    const pic=e.target.closest('input[data-research-pic]');
    if(pic)researchSavePicInput(pic);
  },true);

  // Inspector modal bindings
  document.getElementById('researchActivityForm')?.addEventListener('submit',researchSaveActivity);
  document.getElementById('researchActivityClose')?.addEventListener('click',researchCloseModal);
  document.getElementById('researchActivityCancel')?.addEventListener('click',researchCloseModal);
  document.getElementById('researchActivityDelete')?.addEventListener('click',researchDeleteActivity);
  document.getElementById('researchAddNoteBtn')?.addEventListener('click',researchAddInlineNote);
  document.getElementById('researchNewNoteText')?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();researchAddInlineNote();}});
  document.querySelectorAll('[data-research-close]').forEach(x=>x.addEventListener('click',researchCloseModal));
  document.getElementById('researchActivityStart')?.addEventListener('input',researchUpdateModalBaselineBadge);
  document.getElementById('researchActivityEnd')?.addEventListener('input',researchUpdateModalBaselineBadge);
  document.getElementById('researchActivityProgressRange')?.addEventListener('input',e=>{
    const v=Number(e.target.value);
    document.getElementById('researchActivityProgress').value=v;
    document.getElementById('researchActivityStatus').value=researchStatusFromProgress(v,document.getElementById('researchActivityStatus').value);
  });
  document.getElementById('researchActivityProgress')?.addEventListener('input',e=>{
    const v=Math.max(0,Math.min(100,Number(e.target.value)||0));
    document.getElementById('researchActivityProgressRange').value=v;
    document.getElementById('researchActivityStatus').value=researchStatusFromProgress(v,document.getElementById('researchActivityStatus').value);
  });
  document.querySelectorAll('[data-modal-shift]').forEach(btn=>btn.addEventListener('click',()=>{
    const d=Number(btn.dataset.modalShift||0);
    const sEl=document.getElementById('researchActivityStart'),eEl=document.getElementById('researchActivityEnd');
    const s=Number(sEl.value)||1,en=Number(eEl.value)||s;
    const dur=Math.max(1,en-s+1);
    let ns=s+d,ne=ns+dur-1;
    if(ns<1){ns=1;ne=Math.min(76,ns+dur-1);}
    if(ne>76){ne=76;ns=Math.max(1,ne-dur+1);}
    sEl.value=ns;eEl.value=ne;
    researchUpdateModalBaselineBadge();
  }));
  document.querySelectorAll('[data-modal-prog]').forEach(btn=>btn.addEventListener('click',()=>{
    const v=Number(btn.dataset.modalProg||0);
    const pEl=document.getElementById('researchActivityProgress'),rEl=document.getElementById('researchActivityProgressRange'),stEl=document.getElementById('researchActivityStatus');
    if(pEl&&!pEl.disabled){
      pEl.value=v;if(rEl)rEl.value=v;
      if(stEl&&!stEl.disabled)stEl.value=researchStatusFromProgress(v,stEl.value);
    }
  }));

  // Bulk Shift modal bindings
  document.getElementById('researchBulkShiftClose')?.addEventListener('click',researchCloseBulkShiftModal);
  document.getElementById('researchBulkShiftCancel')?.addEventListener('click',researchCloseBulkShiftModal);
  document.querySelectorAll('[data-bulk-shift-close]').forEach(x=>x.addEventListener('click',researchCloseBulkShiftModal));
  document.getElementById('researchBulkScope')?.addEventListener('change',e=>{
    const isCode=e.target.value==='code';
    document.getElementById('researchBulkCodeWrap').hidden=!isCode;
    document.getElementById('researchBulkAfterWrap').hidden=isCode;
    researchUpdateBulkPreview();
  });
  ['researchBulkCodeSelect','researchBulkAfterWeek','researchBulkDirection','researchBulkWeeks'].forEach(id=>{
    document.getElementById(id)?.addEventListener('input',researchUpdateBulkPreview);
    document.getElementById(id)?.addEventListener('change',researchUpdateBulkPreview);
  });
  document.getElementById('researchBulkShiftForm')?.addEventListener('submit',researchApplyBulkShift);

  // Bulk PIC & Kai WA Confirmation modal bindings
  document.getElementById('researchBulkPicClose')?.addEventListener('click',researchCloseBulkPicModal);
  document.getElementById('researchBulkPicCancel')?.addEventListener('click',researchCloseBulkPicModal);
  document.querySelectorAll('[data-bulk-pic-close]').forEach(x=>x.addEventListener('click',researchCloseBulkPicModal));
  document.getElementById('researchBulkPicAssignee')?.addEventListener('change',e=>{
    const wrap=document.getElementById('researchBulkPicCustomWrap');
    if(wrap)wrap.hidden=e.target.value!=='__custom__';
  });
  document.getElementById('researchBulkPicForm')?.addEventListener('submit',researchApplyBulkPic);
  document.getElementById('researchClearAllPicsBtn')?.addEventListener('click',researchClearAllPics);
  document.getElementById('researchAskKaiPicWaBtn')?.addEventListener('click',researchAskKaiPicViaWa);

  // R&D Team member modal & table bindings
  document.getElementById('researchTeamMemberClose')?.addEventListener('click',researchCloseMemberModal);
  document.getElementById('researchTeamMemberCancel')?.addEventListener('click',researchCloseMemberModal);
  document.querySelectorAll('[data-rd-member-close]').forEach(x=>x.addEventListener('click',researchCloseMemberModal));
  document.getElementById('researchTeamMemberForm')?.addEventListener('submit',researchSaveMember);
  document.getElementById('researchTeamBody')?.addEventListener('click',async e=>{
    const editBtn=e.target.closest('[data-rd-member-edit]');
    if(editBtn){researchOpenMemberModal(editBtn.dataset.rdMemberEdit);return;}
    const delBtn=e.target.closest('[data-rd-member-del]');
    if(delBtn){
      const id=delBtn.dataset.rdMemberDel;
      const m=researchScheduleState.teamMembers.find(x=>x.id===id);
      if(!m||!confirm('Hapus "'+m.member_name+'" dari direktori WA Tim R&D?'))return;
      await window.PILARK_CMS.client.from('research_team_whatsapp_directory').delete().eq('id',id);
      await loadResearchTeamAndWaLogs();
    }
  });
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

  const LOGIN_TARGET_KEY = 'pilark_login_target_v1';
  const PORTAL_CMS_KEY = 'pilark_cms_entered_v1';
  const PORTAL_OFFICE_KEY = 'pilark_office_entered_v1';
  const urlParams = new URLSearchParams(window.location.search);
  const fromOfficeSwitch = urlParams.get('from') === 'office';
  const requestedTarget = urlParams.get('target');
  let activeDeviceSession = null;

  // Immediately hide email/password inputs if a Supabase auth token is cached on this device (avoids flicker while verifying session)
  try{
    const hasCachedAuthToken = Object.keys(localStorage).some(k => k.startsWith('sb-') && k.endsWith('-auth-token') && localStorage.getItem(k));
    if(hasCachedAuthToken){
      const credsEl = document.getElementById('loginCredsFields');
      if(credsEl) credsEl.hidden = true;
    }
  }catch(_){}

  await loadCloudState().catch(err=>console.warn('CMS data will load after sign-in:',err));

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
    // Clear any stale CMS session flag so refreshing always returns to the unified workspace selector
    sessionStorage.removeItem(PORTAL_CMS_KEY);
    if(session && fromOfficeSwitch){
      if(window.history?.replaceState){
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