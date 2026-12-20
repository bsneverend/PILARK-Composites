(function(){
const ODOO_FN='https://seelqcgjfuuwurslwtgf.supabase.co/functions/v1/odoo-transaction-input';
const EXPENSE_SYNC_FN='https://seelqcgjfuuwurslwtgf.supabase.co/functions/v1/odoo-expense-sync';
const SCAN_FN='https://seelqcgjfuuwurslwtgf.supabase.co/functions/v1/odoo-receipt-scan';
let initialized=false,masters={accounts:[],journals:[],partners:[],employees:[],expense_products:[],role_accounts:{}},currentReceipt=null,currentStoredReceipt=null,currentDraftId=null,editingTransaction=null,expenseSyncTimer=null,activeExpenseTab='input',waDirectoryRows=[],waHistoryRows=[];

const $=id=>document.getElementById(id);
const money=n=>new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(Number(n||0));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
const iso=d=>{const y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,'0'),day=String(d.getDate()).padStart(2,'0');return y+'-'+m+'-'+day};
const normWaPhone=v=>{const d=String(v||'').replace(/\D+/g,'');return d.startsWith('0')&&d.length>=9&&d.length<=14?'62'+d.slice(1):d};
function status(id,msg,ok=false){const el=$(id);if(!el)return;el.textContent=msg||'';el.classList.toggle('ok',!!ok);el.classList.toggle('bad',!!msg&&!ok)}
async function session(){const {data,error}=await window.PILARK_CMS.client.auth.getSession();if(error)throw error;if(!data?.session)throw new Error('Your CMS session has expired.');return data.session}
async function callOdoo(path,options={}){
 const s=await session();
 const res=await fetch(ODOO_FN+path,{...options,headers:{...(options.headers||{}),Authorization:'Bearer '+s.access_token,apikey:window.PILARK_SUPABASE_CONFIG?.anonKey||'','Content-Type':'application/json'}});
 const p=await res.json().catch(()=>({}));if(!res.ok||!p.ok)throw new Error(p.error||'Odoo transaction request failed.');return p
}
async function callExpenseSync(expenseIds){
 const s=await session();
 const res=await fetch(EXPENSE_SYNC_FN,{method:'POST',headers:{Authorization:'Bearer '+s.access_token,apikey:window.PILARK_SUPABASE_CONFIG?.anonKey||'','Content-Type':'application/json'},body:JSON.stringify({expense_ids:expenseIds})});
 const p=await res.json().catch(()=>({}));if(!res.ok||!p.ok)throw new Error(p.error||'Odoo expense status synchronization failed.');return p
}
function accountLabel(a){return (a.code||'')+' — '+(a.name||'')}
function chooseAutomaticJournal(){
 const type=$('transactionInputType')?.value||'reimbursement';
 const journals=masters.journals.filter(x=>x.active!==false);
 if(!journals.length)return null;
 const scored=journals.map(j=>{
  const text=((j.name||'')+' '+(j.code||'')).toLowerCase();
  let score=0;
  if(j.type==='general')score+=100;
  if(/misc|miscellaneous/.test(text))score+=40;
  if(/general|journal entry|journal entries|adjustment/.test(text))score+=30;
  if(type==='reimbursement'&&/expense|reimburse/.test(text))score+=5;
  if(type==='payment_request'&&/payable|payment|request/.test(text))score+=5;
  return {j,score};
 }).sort((a,b)=>b.score-a.score);
 return scored[0]?.j||null;
}
function fillPartners(){
 const p=$('transactionInputPartner'); if(p){
  const current=p.value;
  p.innerHTML='<option value="">Select beneficiary / partner…</option>'+masters.partners.map(x=>'<option value="'+x.id+'">'+esc(x.name||('Partner '+x.id))+'</option>').join('');
  if(current && masters.partners.some(x=>String(x.id)===String(current)))p.value=current;
 }
 const dp=$('waEmpDirOdooPartner'); if(dp){
  const cur=dp.value;
  dp.innerHTML='<option value="">Optional — select Odoo partner…</option>'+masters.partners.map(x=>'<option value="'+x.id+'">'+esc(x.name||('Partner '+x.id))+'</option>').join('');
  if(cur && masters.partners.some(x=>String(x.id)===String(cur)))dp.value=cur;
 }
}
function fillExpenseMasters(){
 const e=$('transactionInputEmployee'),p=$('transactionInputProduct'),de=$('waEmpDirOdooEmp');
 if(e){
  const current=e.value;
  e.innerHTML='<option value="">Select Odoo employee…</option>'+masters.employees.map(x=>'<option value="'+x.id+'">'+esc(x.name||('Employee '+x.id))+'</option>').join('');
  if(current && masters.employees.some(x=>String(x.id)===String(current)))e.value=current;
 }
 if(de){
  const cur=de.value;
  de.innerHTML='<option value="">Optional — select Odoo employee…</option>'+masters.employees.map(x=>'<option value="'+x.id+'">'+esc(x.name||('Employee '+x.id))+'</option>').join('');
  if(cur && masters.employees.some(x=>String(x.id)===String(cur)))de.value=cur;
 }
 if(p){
  const current=p.value;
  p.innerHTML='<option value="">Select Odoo expense category…</option>'+masters.expense_products.map(x=>'<option value="'+x.id+'">'+esc((x.default_code?x.default_code+' — ':'')+(x.name||('Expense '+x.id)))+'</option>').join('');
  if(current && masters.expense_products.some(x=>String(x.id)===String(current)))p.value=current;
 }
}
function applyBeneficiaryRule(){
 const type=$('transactionInputType')?.value||'reimbursement';
 const role=$('transactionInputBeneficiaryRole')?.value||'employee';
 const title=role==='director'?'Reimbursement — Director Expense':role==='vendor'?'Vendor / Supplier — Odoo Expenses requires an employee':'Reimbursement — Employee Expense';
 if($('transactionInputRuleTitle'))$('transactionInputRuleTitle').textContent=title;
 if($('transactionInputRuleText'))$('transactionInputRuleText').textContent=role==='vendor'
  ?'Odoo Expenses is employee-based. Vendor / supplier payments should use the Purchase / Vendor Bill workflow instead.'
  :'PILARK CMS sends the expense to Odoo Expenses. Approval, accounting posting and reimbursement remain under the Odoo workflow.';
 renderPreview();
}
function fillMasters(){
 const a=$('transactionInputDebitAccount'),cr=$('transactionInputCreditAccount'),j=$('transactionInputJournal');
 fillPartners();fillExpenseMasters();
 if(a&&cr&&j){
  const opts='<option value="">Select Odoo account…</option>'+masters.accounts.map(x=>'<option value="'+x.id+'">'+esc(accountLabel(x))+'</option>').join('');
  a.innerHTML=opts;cr.innerHTML=opts;
  j.innerHTML='<option value="">Selecting Odoo journal automatically…</option>';
  const selected=chooseAutomaticJournal();
  if(selected){j.value=String(selected.id);j.innerHTML='<option value="'+selected.id+'">'+esc((selected.code?selected.code+' — ':'')+selected.name)+'</option>';j.disabled=true;}
 }
 applyBeneficiaryRule();renderPreview();
}
function updateRule(){applyBeneficiaryRule()}
function renderPreview(){
 const amount=Number($('transactionInputAmount')?.value||0);
 const e=masters.employees.find(x=>String(x.id)===$('transactionInputEmployee')?.value);
 const p=masters.expense_products.find(x=>String(x.id)===$('transactionInputProduct')?.value);
 const box=$('transactionJournalPreview');if(!box)return;
 box.innerHTML='<div class="transaction-preview-head"><span>Odoo Expense</span><b>'+money(amount)+'</b></div>'+
 '<div class="transaction-preview-line"><span>Employee</span><b>'+esc(e?.name||'Select employee')+'</b></div>'+
 '<div class="transaction-preview-line"><span>Category</span><b>'+esc(p?((p.default_code?p.default_code+' — ':'')+p.name):'Select expense category')+'</b></div>'+
 '<div class="transaction-preview-meta">Status after send: Draft / To Submit in Odoo. Finance/Manager will submit, approve, post and reimburse in Odoo.</div>';
}
async function loadMasters(){
 let expenseLoaded=false;
 try{
  const em=await callOdoo('',{method:'POST',body:JSON.stringify({action:'expense_masters'})});
  masters.employees=Array.isArray(em.employees)?em.employees:[];
  masters.expense_products=Array.isArray(em.expense_products)?em.expense_products:[];
  fillExpenseMasters();
  renderPreview();
  const ec=Number(em.diagnostics?.employee_count ?? masters.employees.length);
  const pc=Number(em.diagnostics?.expense_product_count ?? masters.expense_products.length);
  if(!masters.employees.length){
   const msg=em.diagnostics?.employee_error||'Odoo returned no readable employees. The Odoo API user needs access to Employees and at least one active employee must exist.';
   const el=$('transactionInputEmployee'); if(el)el.innerHTML='<option value="">No Odoo employees available</option>';
   status('transactionInputStatus','Odoo Employees: 0 records. '+msg);
  }
  if(!masters.expense_products.length){
   const msg=em.diagnostics?.expense_product_error||em.diagnostics?.expense_template_error||'Odoo returned no expense categories. Configure at least one product under Expenses → Configuration → Expense Categories.';
   const el=$('transactionInputProduct'); if(el)el.innerHTML='<option value="">No Odoo expense categories available</option>';
   status('transactionInputStatus','Odoo Expense Categories: 0 records. '+msg);
  }
  if(masters.employees.length&&masters.expense_products.length){
   expenseLoaded=true;
   status('transactionInputStatus','Odoo Expenses loaded: '+ec+' employee(s), '+pc+' expense categor'+(pc===1?'y':'ies')+'.',true);
  }
 }catch(e){
  const msg=e?.message||String(e);
  const p=$('transactionInputProduct'),em=$('transactionInputEmployee');
  if(p)p.innerHTML='<option value="">Unable to load Odoo expense categories</option>';
  if(em)em.innerHTML='<option value="">Unable to load Odoo employees</option>';
  status('transactionInputStatus','Odoo Expenses API error: '+msg);
 }
 try{
  const p=await callOdoo('?detail=masters');
  masters.accounts=p.accounts||[];masters.journals=p.journals||[];masters.partners=p.partners||[];
  masters.role_accounts=p.role_accounts||{};
  fillPartners();
  if(expenseLoaded)fillExpenseMasters();
  applyBeneficiaryRule();renderPreview();
 }catch(e){
  if(expenseLoaded)status('transactionInputStatus','Odoo Expenses loaded. Legacy journal masters are unavailable; historical journal correction may be unavailable.',true);
 }
}
function expenseStatusLabel(state){
 const key=String(state||'').toLowerCase();
 const labels={
  draft:'Draft / Akan Diajukan',
  submitted:'Submitted / Menunggu Persetujuan',
  approved:'Approved / Disetujui',
  refused:'Refused / Ditolak',
  posted:'Posted / Diposting',
  in_payment:'In Payment / Dalam Pembayaran',
  paid:'Paid / Lunas',
  done:'Paid / Lunas'
 };
 return labels[key]||state||'Unknown';
}
function expenseStatusClass(state){
 const key=String(state||'').toLowerCase().replace(/[^a-z_]/g,'');
 return key||'draft';
}
async function syncExpenseStatuses(){
 try{
  const {data,error}=await window.PILARK_CMS.client.from('odoo_transaction_inputs')
   .select('id,odoo_expense_id,status,odoo_expense_state')
   .not('odoo_expense_id','is',null)
   .order('created_at',{ascending:false})
   .limit(100);
  if(error||!data?.length)return false;
  const ids=data.map(x=>Number(x.odoo_expense_id)).filter(Number.isFinite);
  if(!ids.length)return false;

  // Odoo is the source of truth. The Edge Function reads Odoo and persists
  // the result server-side. Do not depend on browser RLS UPDATE permission.
  const result=await callExpenseSync(ids);

  const expenses=Array.isArray(result.expenses)?result.expenses:[];
  if(!expenses.length)return false;

  // Optional browser-side update for immediate local state. This is only an
  // optimization; the server-side Edge Function persistence is authoritative.
  const byId=new Map(expenses.map(x=>[Number(x.id),x]));
  for(const row of data){
   const expense=byId.get(Number(row.odoo_expense_id));
   if(!expense)continue;
   const state=String(expense.state||expense.expense_state||'draft').toLowerCase();
   if(String(row.odoo_expense_state||'').toLowerCase()!==state||String(row.status||'').toLowerCase()!==state){
    await window.PILARK_CMS.client.from('odoo_transaction_inputs').update({
     status:state==='refused'?'rejected':state,
     odoo_expense_state:state,
     odoo_state:state,
     error_message:null,
     posted_at:['posted','paid','done'].includes(state)?new Date().toISOString():null
    }).eq('id',row.id);
   }
  }

  // Force the table to reread Supabase after every successful Odoo sync.
  // This makes the 10-second live polling independent of client UPDATE RLS.
  return true;
 }catch(e){
  console.warn('Live Odoo expense status sync failed:',e?.message||e);
  return false;
 }}
async function loadRecent(skipSync=false){
 const body=$('transactionInputBody');if(!body)return;
 if(!skipSync)await syncExpenseStatuses();
 const {data,error}=await window.PILARK_CMS.client.from('odoo_transaction_inputs').select('*').neq('status','cancelled').order('created_at',{ascending:false}).limit(30);
 if(error){body.innerHTML='<tr><td colspan="8">Unable to load transaction inputs.</td></tr>';return}
 body.innerHTML=(data||[]).map(x=>{
  const odooState=x.odoo_expense_state||x.status;
  const isWa=x.ai_extracted_data&&x.ai_extracted_data.source==='whatsapp_reimburse';
  const waPill=isWa?'<span class="wa-source-pill">Via WA</span>':'';
  const canEdit=String(x.status||'').toLowerCase()==='posted'&&Number(x.odoo_move_id)>0&&!Number(x.odoo_expense_id);
  const canReviewDraft=!Number(x.odoo_expense_id)&&!Number(x.odoo_move_id)&&['draft','error'].includes(String(x.status||'').toLowerCase());
  const action=canEdit
   ?'<button type="button" class="accounting-small-btn transaction-edit-btn" data-edit-transaction="'+esc(x.id)+'">Edit & Correct</button>'
   :canReviewDraft
    ?'<button type="button" class="accounting-small-btn transaction-edit-btn" data-review-draft="'+esc(x.id)+'">Review & Send →</button>'
    :Number(x.odoo_expense_id)?'<span class="field-help">Managed in Odoo</span>':'—';
  return '<tr class="tx-row">'+
   '<td class="tx-cell-date" data-label="Date">'+esc(x.transaction_date||'')+'</td>'+
   '<td class="tx-cell-type" data-label="Type">'+esc(x.input_type==='reimbursement'?'Reimbursement':'Payment Request')+waPill+'</td>'+
   '<td class="tx-cell-ref" data-label="Reference">'+esc(x.reference||'—')+'</td>'+
   '<td class="tx-cell-desc" data-label="Description">'+esc(x.description||'—')+'</td>'+
   '<td class="tx-cell-amount num" data-label="Amount">'+money(x.amount)+'</td>'+
   '<td class="tx-cell-status" data-label="Status"><span class="accounting-status-badge '+expenseStatusClass(odooState)+'">'+esc(Number(x.odoo_expense_id)?expenseStatusLabel(odooState):x.status)+'</span></td>'+
   '<td class="tx-cell-odoo" data-label="Odoo">'+(x.odoo_expense_id?'<span class="tx-odoo-pill">Expense #'+esc(String(x.odoo_expense_id))+'</span>':(x.odoo_move_id?'<span class="tx-odoo-pill">Journal #'+esc(String(x.odoo_move_id))+'</span>':'—'))+'</td>'+
   '<td class="tx-cell-action" data-label="Actions">'+action+'</td>'+
   '</tr>'
 }).join('')||'<tr><td colspan="8" class="tx-empty-cell">No transaction inputs yet.</td></tr>';
 body.querySelectorAll('[data-edit-transaction]').forEach(btn=>btn.addEventListener('click',()=>editTransaction(btn.dataset.editTransaction)));
 body.querySelectorAll('[data-review-draft]').forEach(btn=>btn.addEventListener('click',()=>loadDraftForReview(btn.dataset.reviewDraft)));
}
async function editTransaction(id){
 try{
  const {data,error}=await window.PILARK_CMS.client.from('odoo_transaction_inputs').select('*').eq('id',id).single();
  if(error)throw error;
  if(String(data.status).toLowerCase()!=='posted'||!Number(data.odoo_move_id))throw new Error('Only a posted transaction linked to an Odoo journal can be corrected here.');
  editingTransaction=data;currentDraftId=data.id;currentReceipt=null;
  $('transactionInputType').value=data.input_type||'reimbursement';
  $('transactionInputDate').value=data.transaction_date||iso(new Date());
  $('transactionInputAmount').value=Number(data.amount||0);
  $('transactionInputReference').value=data.reference||'';
  $('transactionInputDescription').value=data.description||'';
  $('transactionInputRequester').value=data.requester_name||'';
  $('transactionInputSubmitterRole').value=data.submitted_by_role||'employee';
  $('transactionInputBeneficiaryRole').value=data.beneficiary_role||'employee';
  fillMasters();
  const savedPartnerId=data.beneficiary_partner_id||data.partner_id||'';const savedPartnerName=data.beneficiary_name||data.partner_name||'';const matchedPartner=masters.partners.find(p=>savedPartnerId&&String(p.id)===String(savedPartnerId))||masters.partners.find(p=>norm(p.name)===norm(savedPartnerName))||masters.partners.find(p=>savedPartnerName&&(norm(p.name).includes(norm(savedPartnerName))||norm(savedPartnerName).includes(norm(p.name))));
  $('transactionInputPartner').value=matchedPartner?String(matchedPartner.id):'';
  $('transactionInputDebitAccount').value=String(data.debit_account_id||'');
  $('transactionInputCreditAccount').disabled=false;
  $('transactionInputCreditAccount').value=String(data.credit_account_id||'');
  applyBeneficiaryRule();
  // Keep the credit account selected by the beneficiary-role rule.
  $('transactionInputForm').scrollIntoView({behavior:'smooth',block:'start'});
  $('transactionInputForm').classList.add('transaction-edit-mode');
  $('transactionSaveDraft').textContent='Cancel Edit';
  $('transactionPost').textContent='Save Changes & Repost →';
  $('transactionScanBtn').disabled=true;
  status('transactionInputStatus','Editing posted Odoo journal '+(data.odoo_move_id||'')+'. Correct the beneficiary role and account, then save to update Odoo.',true);
  status('transactionScanStatus','Edit mode: receipt scanning is disabled to avoid replacing the original evidence.');
 }catch(e){status('transactionInputStatus',e?.message||String(e))}
}
async function savePostedCorrection(){
 if(!editingTransaction)throw new Error('No posted transaction is currently being edited.');
 const type=$('transactionInputType').value,date=$('transactionInputDate').value,journalId=Number($('transactionInputJournal').value),amount=Number($('transactionInputAmount').value||0),debitId=Number($('transactionInputDebitAccount').value),creditId=Number($('transactionInputCreditAccount').value),role=$('transactionInputBeneficiaryRole').value,partnerId=Number($('transactionInputPartner').value||0);
 if(!date||!journalId||amount<=0||!debitId||!creditId||!partnerId)throw new Error('Please complete date, journal, amount, both accounts and beneficiary.');
 if(!confirm('This will temporarily reset Odoo journal '+(editingTransaction.odoo_move_id||'')+' to Draft, replace its accounting lines, and repost it. Continue?'))return;
 status('transactionInputStatus','Correcting Odoo journal…',true);
 $('transactionPost').disabled=true;$('transactionSaveDraft').disabled=true;
 try{
  const partner=masters.partners.find(x=>String(x.id)===String(partnerId));
  const lines=[
   {name:$('transactionInputDescription').value||'Expense',account_id:debitId,debit:amount,credit:0,partner_id:partnerId},
   {name:$('transactionInputDescription').value||'Settlement',account_id:creditId,debit:0,credit:amount,partner_id:partnerId}
  ];
  const result=await callOdoo('',{method:'POST',body:JSON.stringify({action:'correct_posted',move_id:Number(editingTransaction.odoo_move_id),expected_ref:editingTransaction.reference||'',expected_journal_id:Number(editingTransaction.journal_id||0),date,journal_id:journalId,reference:$('transactionInputReference').value,description:$('transactionInputDescription').value,lines})});
  const payload={input_type:type,status:'posted',transaction_date:date,reference:$('transactionInputReference').value||null,description:$('transactionInputDescription').value||null,requester_name:$('transactionInputRequester').value||null,partner_name:partner?.name||null,partner_id:partnerId,beneficiary_role:role,beneficiary_name:partner?.name||null,beneficiary_partner_id:partnerId,amount,currency_code:'IDR',journal_id:journalId,debit_account_id:debitId,credit_account_id:creditId,beneficiary_account_id:creditId,rule_code:type==='reimbursement'?('REIMBURSEMENT_'+role.toUpperCase()):('PAYMENT_REQUEST_'+role.toUpperCase()),rule_explanation:$('transactionInputRuleText').textContent,odoo_state:result.move?.state||'posted',error_message:null,posted_at:new Date().toISOString()};
  const upd=await window.PILARK_CMS.client.from('odoo_transaction_inputs').update(payload).eq('id',editingTransaction.id);
  if(upd.error)throw new Error('Odoo journal was corrected, but the CMS record update failed: '+upd.error.message+'. Please refresh and reconcile the CMS record.');
  await window.PILARK_CMS.client.from('odoo_transaction_input_lines').delete().eq('transaction_id',editingTransaction.id);
  const l=await window.PILARK_CMS.client.from('odoo_transaction_input_lines').insert([{transaction_id:editingTransaction.id,line_no:1,description:$('transactionInputDescription').value||'Expense',account_id:debitId,debit:amount,credit:0,partner_id:partnerId},{transaction_id:editingTransaction.id,line_no:2,description:$('transactionInputDescription').value||'Settlement',account_id:creditId,debit:0,credit:amount,partner_id:partnerId}]);
  if(l.error)throw new Error('Odoo was corrected, but CMS transaction lines did not update: '+l.error.message);
  status('transactionInputStatus','Correction posted successfully. Odoo journal '+(result.move?.name||editingTransaction.odoo_move_id)+' now uses '+accountLabel(masters.accounts.find(a=>String(a.id)===String(creditId))||{})+'.',true);
  editingTransaction=null;await loadRecent();resetForm();
 }finally{$('transactionPost').disabled=false;$('transactionSaveDraft').disabled=false}
}
async function uploadReceipt(){
 if(!currentReceipt)return null;
 const s=await session(),safe=currentReceipt.name.replace(/[^a-zA-Z0-9._-]/g,'_');
 const path='transaction-input/'+s.user.id+'/'+Date.now()+'-'+safe;
 const {error}=await window.PILARK_CMS.client.storage.from('accounting-ai').upload(path,currentReceipt,{upsert:false,contentType:currentReceipt.type||'image/jpeg'});
 if(error)throw error;return path
}
function fileToBase64(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result||''));r.onerror=reject;r.readAsDataURL(file)})}
function norm(s){return String(s||'').toLowerCase().replace(/[^a-z0-9\\s_-]/g,' ')}
function scoreAccount(a,terms,preferredTypes=[]){
 const text=norm((a.code||'')+' '+(a.name||'')+' '+(a.account_type||''));
 let score=0;
 if(preferredTypes.includes(a.account_type))score+=35;
 for(const t of terms){if(text.includes(t))score+=10}
 return score;
}
function autoSelectAccountsFromReceipt(d){
 const category=norm(d?.expense_category),hint=norm(d?.accounting_hint),description=norm(d?.description),vendor=norm(d?.vendor_name);
 const hay=category+' '+hint+' '+description+' '+vendor;
 const terms=[
  ['meal','food','dining','restaurant','entertainment','catering','lounge','makan','minum','jamuan','konsumsi'],
  ['travel','transport','perjalanan','transportasi','taxi','taksi','grab','gojek'],
  ['hotel','accommodation','penginapan','akomodasi'],
  ['fuel','petrol','gasoline','bbm','bensin','solar'],
  ['office','supplies','stationery','atk','alat tulis','perlengkapan kantor'],
  ['utility','utilities','electricity','water','internet','telecom','listrik','air','telepon'],
  ['professional','service','consulting','consultant','jasa','konsultan']
 ];
 const hit=masters.expense_products.find(p=>terms.some(group=>group.some(t=>norm(p.name).includes(t))&&group.some(t=>hay.includes(t))));
 if(hit)$('transactionInputProduct').value=String(hit.id);
 const vendorName=d?.vendor_name||'';
 if(vendorName){
  const partner=masters.partners.find(p=>norm(p.name)===norm(vendorName)||norm(p.name).includes(norm(vendorName))||norm(vendorName).includes(norm(p.name)));
  if(partner)$('transactionInputPartner').value=String(partner.id);
 }
 syncEmployeeFromPartner();applyBeneficiaryRule();renderPreview();
}
function syncEmployeeFromPartner(){
 const partnerId=$('transactionInputPartner')?.value||'';
 const partner=masters.partners.find(p=>String(p.id)===String(partnerId));
 if(!partner)return;
 const hit=masters.employees.find(e=>norm(e.name)===norm(partner.name)||norm(e.name).includes(norm(partner.name))||norm(partner.name).includes(norm(e.name)));
 if(hit)$('transactionInputEmployee').value=String(hit.id);
}
async function scanReceipt(){
 if(!currentReceipt){status('transactionScanStatus','Choose a receipt image first.');return}
 status('transactionScanStatus','Scanning receipt with AI…',true);$('transactionScanBtn').disabled=true;
 try{
  const s=await session(),data=await fileToBase64(currentReceipt);
  const res=await fetch(SCAN_FN,{method:'POST',headers:{Authorization:'Bearer '+s.access_token,apikey:window.PILARK_SUPABASE_CONFIG?.anonKey||'','Content-Type':'application/json'},body:JSON.stringify({image_base64:data,mime_type:currentReceipt.type||'image/jpeg'})});
  const p=await res.json().catch(()=>({}));if(!res.ok||!p.ok)throw new Error(p.error||'AI scan failed.');
  const d=p.data||{};
  if(d.document_date&&/^\d{4}-\d{2}-\d{2}$/.test(d.document_date))$('transactionInputDate').value=d.document_date;
  if(d.total_amount!=null)$('transactionInputAmount').value=Number(d.total_amount)||0;
  if(d.vendor_name && ($('transactionInputType')?.value==='payment_request' || $('transactionInputBeneficiaryRole')?.value==='vendor')){
    const hit=masters.partners.find(p=>norm(p.name)===norm(d.vendor_name)||norm(p.name).includes(norm(d.vendor_name))||norm(d.vendor_name).includes(norm(p.name)));
    if(hit)$('transactionInputPartner').value=String(hit.id);
  }
  if(d.document_number)$('transactionInputReference').value=d.document_number;
  if(d.description)$('transactionInputDescription').value=d.description;
  autoSelectAccountsFromReceipt(d);
  const category=d.expense_category||'other';
  status('transactionScanStatus','AI extracted the receipt and proposed the Odoo expense category ('+category+'). Please review the expense details before sending to Odoo.',true);
  renderPreview();
 }catch(e){status('transactionScanStatus',e?.message||String(e))}
 finally{$('transactionScanBtn').disabled=false}
}
function updateStoredReceiptUI(){
 const bar=$('transactionStoredReceiptBar'),lbl=$('transactionStoredReceiptLabel');
 if(!bar)return;
 if(currentStoredReceipt&&currentStoredReceipt.path){
  bar.hidden=false;
  if(lbl)lbl.textContent='Attached WA receipt: '+(currentStoredReceipt.name||'Receipt');
 }else{
  bar.hidden=true;
 }
}
async function openStoredReceipt(path){
 if(!path)return;
 try{
  const {data,error}=await window.PILARK_CMS.client.storage.from('accounting-ai').createSignedUrl(path,600);
  if(error||!data?.signedUrl)throw error||new Error('Could not generate signed URL.');
  window.open(data.signedUrl,'_blank','noopener');
 }catch(e){
  alert('Gagal membuka file struk: '+(e?.message||String(e)));
 }
}
async function downloadStoredReceiptAsBase64(stored){
 if(!stored?.path)return null;
 const {data,error}=await window.PILARK_CMS.client.storage.from('accounting-ai').download(stored.path);
 if(error||!data)return null;
 return await new Promise((resolve,reject)=>{
  const r=new FileReader();
  r.onload=()=>resolve({base64:String(r.result||''),name:stored.name||'Receipt',mime:data.type||'application/octet-stream'});
  r.onerror=reject;
  r.readAsDataURL(data);
 });
}
async function loadDraftForReview(id){
 try{
  const {data,error}=await window.PILARK_CMS.client.from('odoo_transaction_inputs').select('*').eq('id',id).single();
  if(error||!data)throw error||new Error('Draft tidak ditemukan.');
  switchExpenseTab('input');
  editingTransaction=null;
  currentDraftId=data.id;
  currentReceipt=null;
  currentStoredReceipt=data.receipt_path?{path:data.receipt_path,name:data.receipt_name||'WA Receipt'}:null;
  $('transactionInputType').value=data.input_type||'reimbursement';
  $('transactionInputDate').value=data.transaction_date||iso(new Date());
  $('transactionInputAmount').value=Number(data.amount||0);
  $('transactionInputReference').value=data.reference||'';
  $('transactionInputDescription').value=data.description||'';
  $('transactionInputRequester').value=data.requester_name||data.submitted_by_name||'';
  $('transactionInputSubmitterRole').value=data.submitted_by_role||'employee';
  $('transactionInputBeneficiaryRole').value=data.beneficiary_role||'employee';
  $('transactionReceiptName').textContent=currentStoredReceipt?('Stored: '+currentStoredReceipt.name):'No file selected';
  fillMasters();
  const savedPartnerId=data.beneficiary_partner_id||data.partner_id||'';
  const savedPartnerName=data.beneficiary_name||data.partner_name||data.requester_name||'';
  const matchedPartner=masters.partners.find(p=>savedPartnerId&&String(p.id)===String(savedPartnerId))||masters.partners.find(p=>savedPartnerName&&(norm(p.name)===norm(savedPartnerName)||norm(p.name).includes(norm(savedPartnerName))||norm(savedPartnerName).includes(norm(p.name))));
  if(matchedPartner)$('transactionInputPartner').value=String(matchedPartner.id);
  const savedEmpId=data.expense_employee_id||'';
  const matchedEmp=masters.employees.find(e=>savedEmpId&&String(e.id)===String(savedEmpId))||masters.employees.find(e=>savedPartnerName&&(norm(e.name)===norm(savedPartnerName)||norm(e.name).includes(norm(savedPartnerName))||norm(savedPartnerName).includes(norm(e.name))));
  if(matchedEmp)$('transactionInputEmployee').value=String(matchedEmp.id);
  if(data.expense_product_id){
   $('transactionInputProduct').value=String(data.expense_product_id);
  }else if(data.ai_extracted_data&&typeof data.ai_extracted_data==='object'){
   autoSelectAccountsFromReceipt(data.ai_extracted_data);
  }
  updateStoredReceiptUI();
  applyBeneficiaryRule();
  renderPreview();
  $('transactionInputForm').scrollIntoView({behavior:'smooth',block:'start'});
  status('transactionInputStatus','Draft reimburse dimuat untuk direview. Periksa Odoo Employee, Expense Category, dan Nominal lalu klik "Send to Odoo Expenses →".',true);
 }catch(e){
  status('transactionInputStatus',e?.message||String(e));
 }
}
async function saveDraft(){
 const type=$('transactionInputType').value,date=$('transactionInputDate').value,amount=Number($('transactionInputAmount').value||0),beneficiaryRole=$('transactionInputBeneficiaryRole').value,beneficiaryPartnerId=Number($('transactionInputPartner').value||0),employeeId=Number($('transactionInputEmployee').value||0),productId=Number($('transactionInputProduct').value||0);
 if(!date||!amount||!employeeId||!productId)throw new Error('Please complete date, Odoo employee, expense category and amount.');
 if(!beneficiaryPartnerId)throw new Error('Please select the beneficiary / partner.');
 if(beneficiaryRole==='vendor')throw new Error('Vendor / supplier payments should be handled through Odoo Purchase / Vendor Bills, not Expenses.');
 const receiptPath=currentReceipt?await uploadReceipt():(currentStoredReceipt?.path||null);
 const receiptName=currentReceipt?.name||(currentStoredReceipt?.name||null);
 const s=await session(),partner=masters.partners.find(x=>String(x.id)===String(beneficiaryPartnerId)),employee=masters.employees.find(x=>String(x.id)===String(employeeId));
 const payload={input_type:type,status:'draft',transaction_date:date,reference:$('transactionInputReference').value||null,description:$('transactionInputDescription').value||null,requester_name:$('transactionInputRequester').value||null,partner_name:partner?.name||null,partner_id:beneficiaryPartnerId,amount,currency_code:'IDR',journal_id:null,debit_account_id:null,credit_account_id:null,rule_code:'ODOO_EXPENSE_'+beneficiaryRole.toUpperCase(),rule_explanation:$('transactionInputRuleText').textContent,receipt_path:receiptPath,receipt_name:receiptName,created_by:s.user.id,submitted_by_name:$('transactionInputRequester').value||s.user.user_metadata?.full_name||s.user.user_metadata?.name||s.user.email||null,submitted_by_role:$('transactionInputSubmitterRole').value,beneficiary_role:beneficiaryRole,beneficiary_name:partner?.name||null,beneficiary_partner_id:beneficiaryPartnerId,beneficiary_account_id:null,expense_product_id:productId,expense_employee_id:employeeId};
 let q;
 if(currentDraftId)q=await window.PILARK_CMS.client.from('odoo_transaction_inputs').update(payload).eq('id',currentDraftId).select().single();
 else q=await window.PILARK_CMS.client.from('odoo_transaction_inputs').insert(payload).select().single();
 if(q.error)throw q.error;currentDraftId=q.data.id;
 await loadRecent();return q.data
}
async function postTransaction(){
 if(editingTransaction){await savePostedCorrection();return}
 const saved=await saveDraft();
 const employeeId=Number($('transactionInputEmployee').value||0),productId=Number($('transactionInputProduct').value||0),amount=Number($('transactionInputAmount').value||0);
 if(!employeeId||!productId||amount<=0)throw new Error('Please select an Odoo employee, expense category and valid amount.');
 status('transactionInputStatus','Sending expense to Odoo Expenses…',true);
 $('transactionPost').disabled=true;$('transactionSaveDraft').disabled=true;
 try{
  let attachment=null,attachmentName='Receipt',attachmentMime='application/octet-stream';
  if(currentReceipt){
   attachment=await fileToBase64(currentReceipt);
   attachmentName=currentReceipt.name||'Receipt';
   attachmentMime=currentReceipt.type||'application/octet-stream';
  }else if(currentStoredReceipt?.path){
   const dl=await downloadStoredReceiptAsBase64(currentStoredReceipt);
   if(dl){attachment=dl.base64;attachmentName=dl.name;attachmentMime=dl.mime;}
  }
  const created=await callOdoo('',{method:'POST',body:JSON.stringify({
   action:'create_expense',
   date:$('transactionInputDate').value,
   employee_id:employeeId,
   product_id:productId,
   amount,
   reference:$('transactionInputReference').value,
   name:$('transactionInputDescription').value||'Expense',
   description:$('transactionInputDescription').value,
   attachment_base64:attachment,
   attachment_name:attachmentName,
   attachment_mime:attachmentMime
  })});
  const expense=created.expense||{};
  const expenseState=String(expense.state||'draft').toLowerCase();
  if(expenseState!=='draft')throw new Error('Odoo Expense was created, but it did not remain in Draft. Odoo returned status: '+(expense.state||'unknown')+'. No accounting posting was requested by PILARK CMS.');
  const upd=await window.PILARK_CMS.client.from('odoo_transaction_inputs').update({
   status:'draft',
   odoo_expense_id:Number(expense.id||0)||null,
   odoo_expense_state:expense.state||'draft',
   odoo_state:expense.state||'draft',
   error_message:null,
   posted_at:null
  }).eq('id',currentDraftId);
  if(upd.error)throw new Error('Odoo Expense was created, but the CMS record update failed: '+upd.error.message);
  if(created.attachment_error){
   status('transactionInputStatus','Expense '+(expense.id||'')+' was created in Odoo Draft, but the receipt could not be attached: '+created.attachment_error+'. The expense ID has been saved so this transaction will not be duplicated. Please report this message to the administrator.',false);
  }else if(attachment && created.attachment_id){
   status('transactionInputStatus','Sent to Odoo successfully. Expense '+(expense.id||'')+' is Draft / Akan Diajukan, and receipt “'+attachmentName+'” is attached and verified in Odoo. Submit, approve, post and reimburse from Odoo.',true);
  }else{
   status('transactionInputStatus','Sent to Odoo Expenses successfully. Expense '+(expense.id||'')+' is now Draft / Akan Diajukan. Submit, approve, post and reimburse it from Odoo.',true);
  }
  await loadRecent();setTimeout(resetForm,700);
 }finally{$('transactionPost').disabled=false;$('transactionSaveDraft').disabled=false}
}
function resetForm(){
 $('transactionInputForm').reset();currentReceipt=null;currentStoredReceipt=null;currentDraftId=null;editingTransaction=null;
 $('transactionInputForm').classList.remove('transaction-edit-mode');$('transactionSaveDraft').textContent='Save Draft';$('transactionPost').textContent='Send to Odoo Expenses →';$('transactionScanBtn').disabled=false; $('transactionInputPartner').innerHTML='<option value="">Select beneficiary / partner…</option>'; $('transactionInputRequester').value='';
 const now=new Date();$('transactionInputDate').value=iso(now);$('transactionReceiptName').textContent='No file selected';
 updateStoredReceiptUI();
 fillMasters();updateRule();status('transactionScanStatus','');status('transactionInputStatus','');
}

// ============================================================================
// SUB-TABS: EXPENSE INPUT | PAYMENT REQUESTS (PRF) | WA HISTORY | WA DIRECTORY
// ============================================================================
function switchExpenseTab(tab){
 activeExpenseTab=['input','prf','wa-history','wa-directory'].includes(tab)?tab:'input';
 document.querySelectorAll('#expenseSubtabs [data-expense-tab]').forEach(btn=>{
  const on=btn.dataset.expenseTab===activeExpenseTab;
  btn.classList.toggle('active',on);
  btn.setAttribute('aria-selected',String(on));
 });
 if($('expenseTabInput'))$('expenseTabInput').hidden=activeExpenseTab!=='input';
 if($('expenseTabPrf'))$('expenseTabPrf').hidden=activeExpenseTab!=='prf';
 if($('expenseTabWaHistory'))$('expenseTabWaHistory').hidden=activeExpenseTab!=='wa-history';
 if($('expenseTabWaDirectory'))$('expenseTabWaDirectory').hidden=activeExpenseTab!=='wa-directory';
 if(activeExpenseTab==='prf')loadPrfWorkspace();
 if(activeExpenseTab==='wa-history')loadWaReimburseHistory();
 if(activeExpenseTab==='wa-directory')loadWaEmployeeDirectory();
}

function waReimbStatusLabel(st){
 const map={
  draft_created:'Draft Created',
  replied:'Clara Replied',
  note_attached:'Note Attached',
  needs_receipt:'Needs Receipt',
  processing:'Processing OCR…',
  received:'Received',
  error:'Error'
 };
 return map[String(st||'').toLowerCase()]||st||'—';
}

function renderWaReimburseHistory(){
 const body=$('waReimbHistoryBody');if(!body)return;
 const empFilter=$('waReimbFilterEmp')?.value||'';
 const stFilter=$('waReimbFilterStatus')?.value||'';
 const rows=waHistoryRows.filter(r=>{
  if(empFilter&&String(r.wa_phone)!==empFilter)return false;
  if(stFilter&&String(r.processing_status)!==stFilter)return false;
  return true;
 });
 body.innerHTML=rows.map(r=>{
  const isIn=r.direction==='inbound';
  const ext=r.extracted_data&&typeof r.extracted_data==='object'?r.extracted_data:{};
  const amt=Number(ext.total_amount||0);
  const extSummary=isIn&&(amt>0||ext.vendor_name)
   ?('<b>'+(amt>0?money(amt):'—')+'</b>'+(ext.vendor_name?'<br><small>'+esc(ext.vendor_name)+'</small>':''))
   :'—';
  const receiptCell=r.receipt_path
   ?'<button type="button" class="wa-dir-btn is-primary" data-open-receipt="'+esc(r.receipt_path)+'">View Struk ↗</button>'
   :(r.message_type&&r.message_type!=='text'?'<span class="field-help">'+esc(r.message_type)+'</span>':'—');
  const actionCell=r.transaction_input_id
   ?'<button type="button" class="wa-dir-btn is-primary" data-open-wa-draft="'+esc(r.transaction_input_id)+'">Review Draft →</button>'
   :'—';
  const when=r.created_at?new Date(r.created_at).toLocaleString('id-ID',{dateStyle:'short',timeStyle:'short'}):'—';
  return '<tr class="tx-kv-row">'+
   '<td data-label="Time"><small>'+esc(when)+'</small></td>'+
   '<td data-label="Employee"><strong>'+esc(r.employee_name||'Employee')+'</strong><br><small>+'+esc(r.wa_phone||'')+'</small></td>'+
   '<td data-label="Direction"><span class="wa-log-dir '+(isIn?'inbound':'outbound')+'">'+(isIn?'Karyawan → Clara':'Clara → Karyawan')+'</span></td>'+
   '<td data-label="Message"><div class="wa-log-msg">'+esc(r.caption_or_text||(r.receipt_name?'[Lampiran: '+r.receipt_name+']':'—'))+'</div></td>'+
   '<td data-label="Receipt">'+receiptCell+'</td>'+
   '<td class="num" data-label="Extracted">'+extSummary+'</td>'+
   '<td data-label="Status"><span class="accounting-status-badge '+esc(r.processing_status||'received')+'">'+esc(waReimbStatusLabel(r.processing_status))+'</span>'+(r.error_message?'<br><small style="color:#b91c1c">'+esc(r.error_message)+'</small>':'')+'</td>'+
   '<td data-label="Action">'+actionCell+'</td>'+
   '</tr>';
 }).join('')||'<tr><td colspan="8" class="tx-empty-cell">Belum ada riwayat reimburse WhatsApp karyawan. Tambahkan karyawan di tab "Employee WA Directory" lalu kirim foto struk ke +62 856-0797-6800.</td></tr>';

 body.querySelectorAll('[data-open-receipt]').forEach(b=>b.addEventListener('click',()=>openStoredReceipt(b.dataset.openReceipt)));
 body.querySelectorAll('[data-open-wa-draft]').forEach(b=>b.addEventListener('click',()=>loadDraftForReview(b.dataset.openWaDraft)));
}

async function loadWaReimburseHistory(){
 const body=$('waReimbHistoryBody');
 try{
  const {data,error}=await window.PILARK_CMS.client
   .from('employee_reimbursement_wa_logs')
   .select('*')
   .order('created_at',{ascending:false})
   .limit(120);
  if(error)throw error;
  waHistoryRows=data||[];
  const inboundCount=waHistoryRows.filter(x=>x.direction==='inbound').length;
  if($('waReimbHistoryCount'))$('waReimbHistoryCount').textContent=String(inboundCount);
  const sel=$('waReimbFilterEmp');
  if(sel){
   const cur=sel.value;
   const seen=new Map();
   waHistoryRows.forEach(r=>{if(r.wa_phone&&!seen.has(r.wa_phone))seen.set(r.wa_phone,r.employee_name||r.wa_phone)});
   sel.innerHTML='<option value="">All Employees</option>'+Array.from(seen.entries()).map(([ph,nm])=>'<option value="'+esc(ph)+'">'+esc(nm)+' (+'+esc(ph)+')</option>').join('');
   if(cur&&seen.has(cur))sel.value=cur;
  }
  renderWaReimburseHistory();
 }catch(e){
  if(body)body.innerHTML='<tr><td colspan="8">Gagal memuat riwayat WA reimburse: '+esc(e?.message||String(e))+'</td></tr>';
 }
}

function resetWaEmpDirForm(){
 $('waEmpDirForm')?.reset();
 if($('waEmpDirId'))$('waEmpDirId').value='';
 if($('waEmpDirActive'))$('waEmpDirActive').checked=true;
 if($('waEmpDirFormTitle'))$('waEmpDirFormTitle').textContent='Add Employee WhatsApp';
 if($('waEmpDirSaveBtn'))$('waEmpDirSaveBtn').textContent='Save Employee →';
 if($('waEmpDirCancelBtn'))$('waEmpDirCancelBtn').hidden=true;
 status('waEmpDirStatus','');
}

function editWaEmployee(id){
 const row=waDirectoryRows.find(x=>x.id===id);
 if(!row)return;
 $('waEmpDirId').value=row.id;
 $('waEmpDirName').value=row.employee_name||'';
 $('waEmpDirPhone').value=row.wa_phone||'';
 $('waEmpDirDept').value=row.department||'';
 $('waEmpDirRole').value=row.role_type||'employee';
 $('waEmpDirOdooEmp').value=row.odoo_employee_id?String(row.odoo_employee_id):'';
 $('waEmpDirOdooPartner').value=row.odoo_partner_id?String(row.odoo_partner_id):'';
 $('waEmpDirNotes').value=row.notes||'';
 $('waEmpDirActive').checked=row.is_active!==false;
 $('waEmpDirFormTitle').textContent='Edit Employee: '+row.employee_name;
 $('waEmpDirSaveBtn').textContent='Update Employee →';
 $('waEmpDirCancelBtn').hidden=false;
 status('waEmpDirStatus','');
 $('waEmpDirForm')?.scrollIntoView({behavior:'smooth',block:'start'});
}

async function toggleWaEmployeeActive(id,nextActive){
 try{
  const {error}=await window.PILARK_CMS.client
   .from('employee_whatsapp_directory')
   .update({is_active:nextActive,updated_at:new Date().toISOString()})
   .eq('id',id);
  if(error)throw error;
  await loadWaEmployeeDirectory();
 }catch(e){
  status('waEmpDirStatus','Gagal mengubah status: '+(e?.message||String(e)));
 }
}

async function deleteWaEmployee(id){
 const row=waDirectoryRows.find(x=>x.id===id);
 if(!confirm('Hapus '+(row?.employee_name||'karyawan ini')+' dari Employee WA Directory? Riwayat reimburse sebelumnya tetap tersimpan.'))return;
 try{
  const {error}=await window.PILARK_CMS.client.from('employee_whatsapp_directory').delete().eq('id',id);
  if(error)throw error;
  if($('waEmpDirId')?.value===id)resetWaEmpDirForm();
  await loadWaEmployeeDirectory();
 }catch(e){
  status('waEmpDirStatus','Gagal menghapus karyawan: '+(e?.message||String(e)));
 }
}

async function loadWaEmployeeDirectory(){
 const body=$('waEmpDirBody');
 try{
  const {data,error}=await window.PILARK_CMS.client
   .from('employee_whatsapp_directory')
   .select('*')
   .order('is_active',{ascending:false})
   .order('employee_name',{ascending:true});
  if(error)throw error;
  waDirectoryRows=data||[];
  const activeCount=waDirectoryRows.filter(x=>x.is_active).length;
  if($('waEmpDirCount'))$('waEmpDirCount').textContent=String(activeCount);
  if(!body)return;
  body.innerHTML=waDirectoryRows.map(r=>{
   const odooInfo=r.odoo_employee_name||r.odoo_partner_name
    ?('<span>'+esc(r.odoo_employee_name||'—')+'</span>'+(r.odoo_partner_name?'<br><small>Partner: '+esc(r.odoo_partner_name)+'</small>':''))
    :'<span class="field-help">Belum ditautkan</span>';
   return '<tr class="tx-kv-row">'+
    '<td data-label="Employee"><strong>'+esc(r.employee_name)+'</strong>'+(r.notes?'<br><small>'+esc(r.notes)+'</small>':'')+'</td>'+
    '<td data-label="WhatsApp">+'+esc(r.wa_phone)+'</td>'+
    '<td data-label="Dept / Role">'+esc(r.department||'—')+'<br><small>'+esc(r.role_type||'employee')+'</small></td>'+
    '<td data-label="Odoo Link">'+odooInfo+'</td>'+
    '<td data-label="Status"><span class="accounting-status-badge '+(r.is_active?'approved':'error')+'">'+(r.is_active?'Active':'Paused')+'</span></td>'+
    '<td data-label="Actions"><div class="wa-dir-actions">'+
      '<button type="button" class="wa-dir-btn is-primary" data-edit-emp="'+esc(r.id)+'">Edit</button>'+
      '<button type="button" class="wa-dir-btn" data-toggle-emp="'+esc(r.id)+'" data-next-active="'+(r.is_active?'0':'1')+'">'+(r.is_active?'Pause':'Activate')+'</button>'+
      '<button type="button" class="wa-dir-btn is-danger" data-del-emp="'+esc(r.id)+'">Delete</button>'+
    '</div></td>'+
    '</tr>';
  }).join('')||'<tr><td colspan="6" class="tx-empty-cell">Belum ada karyawan terdaftar. Tambahkan nama &amp; nomor WA karyawan di form sebelah kiri.</td></tr>';

  body.querySelectorAll('[data-edit-emp]').forEach(b=>b.addEventListener('click',()=>editWaEmployee(b.dataset.editEmp)));
  body.querySelectorAll('[data-toggle-emp]').forEach(b=>b.addEventListener('click',()=>toggleWaEmployeeActive(b.dataset.toggleEmp,b.dataset.nextActive==='1')));
  body.querySelectorAll('[data-del-emp]').forEach(b=>b.addEventListener('click',()=>deleteWaEmployee(b.dataset.delEmp)));
 }catch(e){
  if(body)body.innerHTML='<tr><td colspan="6">Gagal memuat daftar karyawan: '+esc(e?.message||String(e))+'</td></tr>';
 }
}

async function saveWaEmployee(e){
 e.preventDefault();
 const editId=($('waEmpDirId')?.value||'').trim();
 const name=($('waEmpDirName')?.value||'').trim();
 const phone=normWaPhone($('waEmpDirPhone')?.value||'');
 const dept=($('waEmpDirDept')?.value||'').trim()||null;
 const role=$('waEmpDirRole')?.value||'employee';
 const odooEmpId=Number($('waEmpDirOdooEmp')?.value||0)||null;
 const odooPartnerId=Number($('waEmpDirOdooPartner')?.value||0)||null;
 const notes=($('waEmpDirNotes')?.value||'').trim()||null;
 const isActive=$('waEmpDirActive')?.checked!==false;

 if(!name){status('waEmpDirStatus','Nama karyawan wajib diisi.');return}
 if(phone.length<9||phone.length>15){status('waEmpDirStatus','Nomor WhatsApp tidak valid (contoh: 081234567890 atau 6281234567890).');return}

 const empObj=masters.employees.find(x=>String(x.id)===String(odooEmpId));
 const partnerObj=masters.partners.find(x=>String(x.id)===String(odooPartnerId));
 const btn=$('waEmpDirSaveBtn');
 if(btn)btn.disabled=true;
 status('waEmpDirStatus','Menyimpan data karyawan…',true);
 try{
  const s=await session();
  const payload={
   employee_name:name,
   wa_phone:phone,
   department:dept,
   role_type:role,
   odoo_employee_id:odooEmpId,
   odoo_employee_name:empObj?.name||null,
   odoo_partner_id:odooPartnerId,
   odoo_partner_name:partnerObj?.name||null,
   is_active:isActive,
   notes,
   updated_at:new Date().toISOString()
  };
  let res;
  if(editId){
   res=await window.PILARK_CMS.client.from('employee_whatsapp_directory').update(payload).eq('id',editId).select().single();
  }else{
   payload.created_by=s.user.id;
   res=await window.PILARK_CMS.client.from('employee_whatsapp_directory').insert(payload).select().single();
  }
  if(res.error){
   if(/duplicate|unique/i.test(res.error.message||''))throw new Error('Nomor WhatsApp +'+phone+' sudah terdaftar di Employee WA Directory.');
   throw res.error;
  }
  resetWaEmpDirForm();
  status('waEmpDirStatus',editId?'Data karyawan berhasil diperbarui.':'Karyawan +'+phone+' berhasil didaftarkan untuk Reimburse WhatsApp.',true);
  await loadWaEmployeeDirectory();
 }catch(err){
  status('waEmpDirStatus',err?.message||String(err));
 }finally{
  if(btn)btn.disabled=false;
 }
}

async function init(){
 if(initialized){await Promise.all([loadRecent(),loadWaEmployeeDirectory(),loadWaReimburseHistory()]);return}initialized=true;
 $('transactionInputDate').value=iso(new Date());
 $('transactionInputPartner').addEventListener('change',()=>{syncEmployeeFromPartner();renderPreview()});
 $('transactionInputEmployee').addEventListener('change',()=>{renderPreview()});
 $('transactionInputProduct').addEventListener('change',()=>{renderPreview()});
 $('transactionInputType').addEventListener('change',()=>{
   const role=$('transactionInputBeneficiaryRole');
   if(role){
     if($('transactionInputType').value==='payment_request' && role.value!=='vendor')role.value='vendor';
     if($('transactionInputType').value==='reimbursement' && role.value==='vendor')role.value='employee';
   }
   updateRule();fillMasters();applyBeneficiaryRule()
 });
 $('transactionInputBeneficiaryRole').addEventListener('change',()=>{applyBeneficiaryRule()});
 $('transactionInputSubmitterRole').addEventListener('change',()=>{updateRule()});
 ['transactionInputAmount','transactionInputReference','transactionInputDescription'].forEach(id=>$(id)?.addEventListener('input',renderPreview));
 $('transactionReceipt').addEventListener('change',e=>{currentReceipt=e.target.files?.[0]||null;if(currentReceipt){currentStoredReceipt=null;updateStoredReceiptUI();}$('transactionReceiptName').textContent=currentReceipt?.name||'No file selected'});
 $('transactionViewStoredReceipt')?.addEventListener('click',()=>{if(currentStoredReceipt?.path)openStoredReceipt(currentStoredReceipt.path)});
 $('transactionScanBtn').addEventListener('click',scanReceipt);
 $('transactionSaveDraft').addEventListener('click',async()=>{if(editingTransaction){resetForm();status('transactionInputStatus','Edit cancelled. No changes were made.',true);await loadRecent();return}try{await saveDraft();status('transactionInputStatus','Draft saved.',true)}catch(e){status('transactionInputStatus',e?.message||String(e))}});
 $('transactionInputForm').addEventListener('submit',async e=>{e.preventDefault();try{await postTransaction()}catch(err){status('transactionInputStatus',err?.message||String(err));if(currentDraftId&&!editingTransaction)await window.PILARK_CMS.client.from('odoo_transaction_inputs').update({status:'error',error_message:err?.message||String(err)}).eq('id',currentDraftId);else if(editingTransaction&&/may now be in Draft|not posted/i.test(err?.message||String(err)))await window.PILARK_CMS.client.from('odoo_transaction_inputs').update({status:'error',odoo_state:'draft',error_message:err?.message||String(err)}).eq('id',currentDraftId);await loadRecent()}});
 $('transactionInputRefresh').addEventListener('click',async()=>{await loadMasters();await loadRecent()});

 // Sub-tab navigation & WA Reimbursement + PRF event listeners
 document.querySelectorAll('#expenseSubtabs [data-expense-tab]').forEach(btn=>btn.addEventListener('click',()=>switchExpenseTab(btn.dataset.expenseTab)));
 $('waReimbFilterEmp')?.addEventListener('change',renderWaReimburseHistory);
 $('waReimbFilterStatus')?.addEventListener('change',renderWaReimburseHistory);
 $('waReimbRefreshBtn')?.addEventListener('click',loadWaReimburseHistory);
 $('waEmpDirForm')?.addEventListener('submit',saveWaEmployee);
 $('waEmpDirCancelBtn')?.addEventListener('click',resetWaEmpDirForm);
 $('waEmpDirRefreshBtn')?.addEventListener('click',loadWaEmployeeDirectory);
 $('prfCreateForm')?.addEventListener('submit',savePrfDraft);
 $('prfRefreshBtn')?.addEventListener('click',loadPrfWorkspace);
 $('prfPoSelect')?.addEventListener('change',applySelectedPoToPrf);
 $('prfStage')?.addEventListener('change',applySelectedPoToPrf);
 $('prfPercentage')?.addEventListener('input',applySelectedPoToPrf);
 $('prfAddItemBtn')?.addEventListener('click',()=>addPrfItemRow());
 $('prfTaxAmount')?.addEventListener('input',updatePrfTotals);
 $('waEmpDirOdooEmp')?.addEventListener('change',()=>{
  const empId=$('waEmpDirOdooEmp')?.value||'';
  const emp=masters.employees.find(x=>String(x.id)===String(empId));
  if(emp&&!$('waEmpDirName').value.trim())$('waEmpDirName').value=emp.name||'';
  if(emp&&!$('waEmpDirOdooPartner').value){
   const hit=masters.partners.find(p=>norm(p.name)===norm(emp.name)||norm(p.name).includes(norm(emp.name))||norm(emp.name).includes(norm(p.name)));
   if(hit)$('waEmpDirOdooPartner').value=String(hit.id);
  }
 });

 const me=await session(); $('transactionInputRequester').value=me.user.user_metadata?.full_name||me.user.user_metadata?.name||me.user.email||'';
 if($('prfDate')&&!$('prfDate').value)$('prfDate').value=iso(new Date());
 initPrfItemsUi();
 await loadMasters();
 await Promise.all([loadRecent(),loadPrfWorkspace(),loadWaEmployeeDirectory(),loadWaReimburseHistory()]);
 updateRule();applyBeneficiaryRule();
 if(expenseSyncTimer)clearInterval(expenseSyncTimer);
 expenseSyncTimer=setInterval(async()=>{
   const changed=await syncExpenseStatuses();
   if(changed)await loadRecent(true);
 },10000);
}

// ============================================================================
// PAYMENT REQUEST FORMS (PRF) — SHARED DOCUMENT REGISTER SEQUENCE
// ============================================================================
let prfRows=[];
let prfConfirmedPos=[];

function prfItemRowHtml(data){
 const d=data||{};
 return '<div class="prf-line">'+
  '<input class="prf-i-desc" type="text" maxlength="200" required placeholder="Contoh: Pembelian Materai 10.000 / DP Fabrikasi" value="'+esc(d.description||'')+'">'+
  '<input class="prf-i-qty" type="number" min="0.0001" step="0.0001" value="'+esc(d.qty??1)+'" required>'+
  '<input class="prf-i-unit" type="text" maxlength="24" value="'+esc(d.unit||'Lot')+'" placeholder="Lot / Pcs">'+
  '<input class="prf-i-price" type="number" min="0" step="1" value="'+esc(d.unit_price??0)+'" required placeholder="0">'+
  '<input class="prf-i-amount" type="text" readonly value="'+esc(money(d.amount||0))+'" aria-label="Line amount">'+
  '<button type="button" class="prf-i-remove" aria-label="Remove item">×</button>'+
 '</div>';
}

function initPrfItemsUi(){
 const box=$('prfItemsList');if(!box)return;
 if(!box.children.length)box.innerHTML=prfItemRowHtml({qty:1,unit:'Lot',unit_price:0,amount:0});
 if(box.dataset.prfBound==='1')return;
 box.dataset.prfBound='1';
 box.addEventListener('input',updatePrfTotals);
 box.addEventListener('change',updatePrfTotals);
 box.addEventListener('click',e=>{
  if(e.target.classList.contains('prf-i-remove')){
   if(box.children.length>1){e.target.closest('.prf-line')?.remove();updatePrfTotals();}
   else{
    const row=e.target.closest('.prf-line');
    if(row){row.querySelector('.prf-i-desc').value='';row.querySelector('.prf-i-qty').value='1';row.querySelector('.prf-i-price').value='0';updatePrfTotals();}
   }
  }
 });
 updatePrfTotals();
}

function addPrfItemRow(data){
 const box=$('prfItemsList');if(!box)return;
 initPrfItemsUi();
 box.insertAdjacentHTML('beforeend',prfItemRowHtml(data));
 updatePrfTotals();
 const lastDesc=box.lastElementChild?.querySelector('.prf-i-desc');
 if(lastDesc&&!data?.description)lastDesc.focus();
}

function readPrfItems(){
 return [...document.querySelectorAll('#prfItemsList .prf-line')].map(row=>{
  const description=row.querySelector('.prf-i-desc')?.value.trim()||'';
  const qty=Number(row.querySelector('.prf-i-qty')?.value||0);
  const unit=row.querySelector('.prf-i-unit')?.value.trim()||'Lot';
  const unit_price=Number(row.querySelector('.prf-i-price')?.value||0);
  const amount=Math.round(qty*unit_price*100)/100;
  const amtEl=row.querySelector('.prf-i-amount');
  if(amtEl)amtEl.value=money(amount);
  return {description,qty,unit,unit_price,amount};
 });
}

function updatePrfTotals(){
 const items=readPrfItems();
 const subtotal=items.reduce((a,it)=>a+(Number.isFinite(it.amount)?it.amount:0),0);
 const tax=Math.max(0,Number($('prfTaxAmount')?.value||0));
 const total=subtotal+tax;
 if($('prfSubtotalDisplay'))$('prfSubtotalDisplay').textContent=money(subtotal);
 if($('prfTaxDisplay'))$('prfTaxDisplay').textContent=money(tax);
 if($('prfGrandTotalDisplay'))$('prfGrandTotalDisplay').textContent=money(total);
 if($('prfAmount'))$('prfAmount').value=String(total);
}

function setPrfPdfLoading(active, prfNo, btn){
 const bar=$('prfPdfStatusBar');
 const txt=$('prfPdfStatusText');
 if(bar){bar.hidden=!active;}
 if(txt&&active){txt.textContent='Generating official A4 PDF for '+String(prfNo||'PRF')+'… Please wait a few seconds.';}
 if(btn){
  if(active){
   btn.dataset.origHtml=btn.innerHTML;
   btn.disabled=true;
   btn.classList.add('is-loading');
   btn.innerHTML='<span class="prf-pdf-spinner prf-pdf-spinner--sm"></span> Loading…';
  }else{
   btn.disabled=false;
   btn.classList.remove('is-loading');
   btn.innerHTML=btn.dataset.origHtml||'PDF';
  }
 }
}

async function downloadOfficialPrfPdf(prfId, prfNo, btn){
 const row=prfRows.find(x=>String(x.id)===String(prfId));
 const includeOdooAtt=Boolean(row?.odoo_bill_id);
 setPrfPdfLoading(true, prfNo, btn);
 try{
  const s=await session();
  const base=(window.PILARK_SUPABASE_CONFIG||{}).url||'https://seelqcgjfuuwurslwtgf.supabase.co';
  const anon=(window.PILARK_SUPABASE_CONFIG||{}).anonKey||'';
  const res=await fetch(base+'/functions/v1/ai-office-webhook',{
   method:'POST',
   headers:{
    Authorization:'Bearer '+s.access_token,
    apikey:anon,
    'Content-Type':'application/json'
   },
   body:JSON.stringify({channel:'render_prf_pdf',prf_id:prfId,prf_no:prfNo,output:'pdf',include_odoo_attachment:includeOdooAtt})
  });
  if(!res.ok){
   const err=await res.text().catch(()=>'PDF generation failed');
   throw new Error(err);
  }
  const blob=await res.blob();
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;
  a.download='PILARK-'+(String(prfNo||'PRF').replace(/[^a-zA-Z0-9._-]+/g,'_'))+'.pdf';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
 }catch(e){
  alert('Gagal mengunduh PDF PRF: '+(e?.message||String(e)));
 }finally{
  setPrfPdfLoading(false, prfNo, btn);
 }
}
window.downloadOfficialPrfPdf=downloadOfficialPrfPdf;

function applySelectedPoToPrf(){
 const poId=$('prfPoSelect')?.value||'';
 if(!poId)return;
 const po=prfConfirmedPos.find(x=>String(x.id)===String(poId));
 if(!po)return;
 if($('prfPayeeName')&&po.accounting_partners?.name)$('prfPayeeName').value=po.accounting_partners.name;
 if($('prfBankHolder')&&!$('prfBankHolder').value&&po.accounting_partners?.name)$('prfBankHolder').value=po.accounting_partners.name;
 const stage=$('prfStage')?.value||'FULL';
 let pct=Number($('prfPercentage')?.value||0);
 if(pct<=0&&(stage==='DP'||stage==='PELUNASAN')){
  pct=stage==='DP'?35:65;
  if($('prfPercentage'))$('prfPercentage').value=String(pct);
 }
 if($('prfCategory')){
  $('prfCategory').value=stage==='DP'?'po_dp':stage==='PELUNASAN'?'po_pelunasan':'vendor_payment';
 }
 const calcAmt=pct>0?Math.round(Number(po.total_amount||0)*(pct/100)*100)/100:Number(po.total_amount||0);
 const label=(stage==='DP'?'Down Payment':stage==='PELUNASAN'?'Pelunasan':'Pembayaran')+(pct>0?' '+pct+'%':'')+' '+po.order_no+' — '+(po.accounting_partners?.name||'');
 if($('prfPurpose')&&!$('prfPurpose').value.trim())$('prfPurpose').value=label;
 const box=$('prfItemsList');
 if(box){
  box.innerHTML=prfItemRowHtml({description:label,qty:1,unit:'Lot',unit_price:calcAmt,amount:calcAmt});
  updatePrfTotals();
 }
}

async function loadPrfWorkspace(){
 try{
  const db=window.PILARK_CMS?.client;if(!db)return;
  const [prfRes,poRes,nextRes]=await Promise.all([
   db.from('payment_request_forms').select('*').order('prf_date',{ascending:false}).order('created_at',{ascending:false}).limit(100),
   db.from('purchase_orders').select('id,order_no,total_amount,payment_terms,partner_id,accounting_partners(id,name)').eq('status','purchase_order').order('quotation_date',{ascending:false}).limit(50),
   db.rpc('preview_payment_request_form_no')
  ]);
  if(nextRes.data){
   if($('prfNextNoPreview'))$('prfNextNoPreview').textContent=String(nextRes.data);
   if($('prfFormRefBadge'))$('prfFormRefBadge').textContent=String(nextRes.data);
  }
  prfConfirmedPos=poRes.data||[];
  const poSel=$('prfPoSelect');
  if(poSel){
   const cur=poSel.value;
   poSel.innerHTML='<option value="">Non-PO / Direct Payment…</option>'+prfConfirmedPos.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.order_no)+' — '+esc(p.accounting_partners?.name||'Vendor')+' ('+money(p.total_amount)+')</option>').join('');
   if(cur)poSel.value=cur;
  }
  prfRows=prfRes.data||[];
  if($('prfCountBadge'))$('prfCountBadge').textContent=String(prfRows.length);
  initPrfItemsUi();
  renderPrfTable();
 }catch(e){
  if($('prfListBody'))$('prfListBody').innerHTML='<tr><td colspan="7">Gagal memuat PRF: '+esc(e?.message||String(e))+'</td></tr>';
 }
}

function renderPrfTable(){
 const body=$('prfListBody');if(!body)return;
 if(!prfRows.length){
  body.innerHTML='<tr><td colspan="7" class="accounting-empty">Belum ada Payment Request Form (PRF). Buat baru di form di atas atau minta Clara via WhatsApp.</td></tr>';
  return;
 }
 body.innerHTML=prfRows.map(r=>{
  const st=String(r.status||'draft').toLowerCase();
  const badgeCls=st==='approved'||st==='paid'?'approved':st==='rejected'||st==='cancelled'?'error':'draft';
  const itemsArr=Array.isArray(r.items)?r.items:[];
  const itemBadge=itemsArr.length>1?' <span class="prf-item-count-pill">'+itemsArr.length+' items</span>':'';
  const nextBtn=st==='draft'
   ?'<button type="button" class="accounting-small-btn" data-prf-status="submitted" data-prf-id="'+esc(r.id)+'">Submit</button>'
   :st==='submitted'
   ?'<button type="button" class="accounting-small-btn" data-prf-status="approved" data-prf-id="'+esc(r.id)+'">Approve</button>'
   :st==='approved'
   ?'<button type="button" class="accounting-small-btn" data-prf-status="paid" data-prf-id="'+esc(r.id)+'">Mark Paid</button>'
   :'';
  return '<tr>'+
   '<td data-label="PRF No."><b>'+esc(r.prf_no)+'</b><br><small>'+esc(r.created_by_source==='clara_wa'?'via Clara WA':'via CMS')+'</small></td>'+
   '<td data-label="Date">'+esc(r.prf_date)+'</td>'+
   '<td data-label="Payee / PO"><b>'+esc(r.payee_name)+'</b>'+(r.po_number?'<br><small>'+esc(r.po_number)+'</small>':'')+'</td>'+
   '<td data-label="Purpose">'+esc(r.purpose)+itemBadge+'</td>'+
   '<td class="num" data-label="Amount"><b>'+money(r.total_amount)+'</b></td>'+
   '<td data-label="Status"><span class="accounting-status-badge '+badgeCls+'">'+esc(st.toUpperCase())+'</span></td>'+
   '<td data-label="Actions"><div style="display:flex;gap:6px;flex-wrap:nowrap;align-items:center"><button type="button" class="accounting-small-btn prf-pdf-btn" data-prf-pdf="'+esc(r.id)+'" data-prf-no="'+esc(r.prf_no)+'">PDF</button>'+nextBtn+'</div></td>'+
  '</tr>';
 }).join('');
 body.querySelectorAll('[data-prf-pdf]').forEach(btn=>btn.addEventListener('click',()=>downloadOfficialPrfPdf(btn.dataset.prfPdf,btn.dataset.prfNo,btn)));
 body.querySelectorAll('[data-prf-status]').forEach(btn=>btn.addEventListener('click',()=>updatePrfStatusFromCms(btn.dataset.prfId,btn.dataset.prfStatus)));
}

async function savePrfDraft(e){
 e.preventDefault();
 const btn=$('prfCreateBtn');if(btn)btn.disabled=true;
 status('prfFormStatus','Allocating Document Register PRF number & saving draft…',true);
 try{
  const db=window.PILARK_CMS.client;
  const me=await session();
  const prfDate=$('prfDate').value||iso(new Date());
  const poId=$('prfPoSelect').value||null;
  const po=poId?prfConfirmedPos.find(x=>String(x.id)===String(poId)):null;
  const items=readPrfItems().filter(it=>it.description||it.amount>0);
  if(!items.length||items.some(it=>!it.description||it.qty<=0||it.unit_price<0)){
   throw new Error('Lengkapi deskripsi, qty, dan harga satuan pada setiap item PRF.');
  }
  const subtotal=items.reduce((a,it)=>a+it.amount,0);
  const taxAmount=Math.max(0,Number($('prfTaxAmount')?.value||0));
  const totalAmount=subtotal+taxAmount;
  if(totalAmount<=0)throw new Error('Total Payment harus lebih dari 0.');
  const {data:prfNo,error:seqErr}=await db.rpc('next_payment_request_form_no',{p_date:prfDate});
  if(seqErr||!prfNo)throw new Error(seqErr?.message||'Gagal membuat nomor Document Register PRF.');
  const payload={
   prf_no:String(prfNo),
   prf_date:prfDate,
   due_date:$('prfDueDate').value||null,
   request_category:$('prfCategory').value||'vendor_payment',
   purchase_order_id:po?.id||null,
   po_number:po?.order_no||null,
   partner_id:po?.partner_id||null,
   payee_name:$('prfPayeeName').value.trim(),
   bank_name:$('prfBankName').value.trim()||null,
   bank_account_no:$('prfBankAccount').value.trim()||null,
   bank_account_holder:$('prfBankHolder').value.trim()||$('prfPayeeName').value.trim(),
   payment_stage:$('prfStage').value||'FULL',
   percentage:$('prfPercentage').value?Number($('prfPercentage').value):null,
   currency_code:'IDR',
   subtotal,
   tax_amount:taxAmount,
   total_amount:totalAmount,
   items,
   purpose:$('prfPurpose').value.trim(),
   reference_no:$('prfReference').value.trim()||null,
   notes:$('prfNotes').value.trim()||null,
   requester_name:me.user.user_metadata?.full_name||me.user.email||'CMS Finance',
   prepared_by:me.user.user_metadata?.full_name||me.user.email||'CMS Finance',
   status:'draft',
   created_by_source:'cms',
   created_by:me.user.id
  };
  const {error}=await db.from('payment_request_forms').insert(payload);
  if(error)throw error;
  $('prfCreateForm').reset();
  if($('prfDate'))$('prfDate').value=iso(new Date());
  if($('prfTaxAmount'))$('prfTaxAmount').value='0';
  if($('prfItemsList'))$('prfItemsList').innerHTML=prfItemRowHtml({qty:1,unit:'Lot',unit_price:0,amount:0});
  updatePrfTotals();
  window.dispatchEvent(new CustomEvent('pilark:prf-saved'));
  status('prfFormStatus','PRF '+prfNo+' ('+items.length+' item) berhasil dibuat dan masuk ke Document Register.',true);
  await loadPrfWorkspace();
 }catch(err){
  status('prfFormStatus',err?.message||String(err));
 }finally{
  if(btn)btn.disabled=false;
 }
}

async function updatePrfStatusFromCms(id, newStatus){
 if(!confirm('Ubah status PRF ini menjadi '+String(newStatus).toUpperCase()+'?'))return;
 try{
  const db=window.PILARK_CMS.client;
  const me=await session();
  const actor=me.user.user_metadata?.full_name||me.user.email||'CMS Admin';
  const now=new Date().toISOString();
  const patch={status:newStatus,updated_at:now};
  if(newStatus==='submitted'){patch.submitted_at=now;patch.reviewed_by=actor;}
  if(newStatus==='approved'){patch.approved_at=now;patch.approved_by=actor;}
  if(newStatus==='paid'){patch.paid_at=now;}
  const {error}=await db.from('payment_request_forms').update(patch).eq('id',id);
  if(error)throw error;
  await loadPrfWorkspace();
 }catch(err){
  alert('Gagal update status PRF: '+(err?.message||String(err)));
 }
}

window.initTransactionInput=init;
window.transactionInputRefresh=async()=>{await loadMasters();await Promise.all([loadRecent(),loadPrfWorkspace(),loadWaEmployeeDirectory(),loadWaReimburseHistory()])};
window.addEventListener('pilark:refresh-view',e=>{if(e.detail?.view==='transaction-input')init().then(()=>e.detail?.done?.()).catch(err=>e.detail?.done?.(err))});
})();