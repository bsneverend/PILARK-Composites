(function(){
  const $=id=>document.getElementById(id);
  const client=()=>window.PILARK_CMS?.client;
  const esc=v=>String(v??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=v=>'Rp '+Number(v||0).toLocaleString('id-ID',{maximumFractionDigits:0});

  const ACTIVE_STATUSES=new Set(['sent','issued','accepted','purchase_order','approved','paid']);
  const PENDING_STATUSES=new Set(['draft','quotation','submitted']);
  const VOID_STATUSES=new Set(['rejected','cancelled','expired']);

  const STATUS_META={
    sent:{label:'Sent',tier:'active',order:10},
    issued:{label:'Issued',tier:'active',order:11},
    purchase_order:{label:'Purchase Order',tier:'active',order:12},
    accepted:{label:'Accepted',tier:'active',order:13},
    approved:{label:'Approved',tier:'active',order:14},
    paid:{label:'Paid',tier:'active',order:15},
    submitted:{label:'Submitted',tier:'pending',order:20},
    quotation:{label:'RFQ / Draft',tier:'pending',order:21},
    draft:{label:'Draft',tier:'pending',order:22},
    rejected:{label:'Rejected',tier:'void',order:30},
    cancelled:{label:'Cancelled',tier:'void',order:31},
    expired:{label:'Expired',tier:'void',order:32}
  };

  const TYPE_META={
    letter:{label:'Company Letter',short:'Letter',cls:'dr-type--letter'},
    quotation:{label:'Quotation',short:'Quotation',cls:'dr-type--quotation'},
    purchase_order:{label:'Purchase Order',short:'PO',cls:'dr-type--purchase_order'},
    payment_request_form:{label:'Payment Request (PRF)',short:'PRF',cls:'dr-type--payment_request_form'}
  };

  const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  let records=[];
  let activeTier='all';
  let loadedOnce=false;

  function statusInfo(status){
    const key=String(status||'draft').toLowerCase();
    if(STATUS_META[key])return{key,...STATUS_META[key]};
    const tier=ACTIVE_STATUSES.has(key)?'active':VOID_STATUSES.has(key)?'void':PENDING_STATUSES.has(key)?'pending':'pending';
    return{
      key,
      label:key.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase()),
      tier,
      order:tier==='active'?19:tier==='pending'?29:39
    };
  }

  function formatDate(iso){
    if(!iso)return '—';
    const m=String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if(!m)return String(iso);
    const mon=MONTHS[Number(m[2])-1]||m[2];
    return `${m[3]} ${mon} ${m[1]}`;
  }

  function parseSequence(docNo,dateStr){
    const s=String(docNo||'').trim();
    // Unified global numbering began in Nov 2026 (2026-11-01 onwards).
    // Earlier October quotations and legacy PO-YYYY-NNNNN records used local counters.
    const isPreGlobal=Boolean(dateStr&&String(dateStr)<'2026-11-01');
    let m=s.match(/^(\d{3,})\/(?:REF|HR)\//i);
    if(m)return{seq:Number(m[1]),global:!isPreGlobal};
    m=s.match(/^(?:QL|PO|PRF)\.(\d{3,})\./i);
    if(m)return{seq:Number(m[1]),global:!isPreGlobal};
    return{seq:null,global:false};
  }

  function normalizeRecords(qData,lData,pData,prfData){
    const raw=[
      ...(qData||[]).map(x=>({
        kind:'quotation',
        id:x.id,
        no:x.quotation_no||'—',
        date:x.quotation_date||'',
        createdAt:x.created_at||'',
        party:x.accounting_partners?.name||'—',
        partySub:x.accounting_partners?.email||'',
        subject:x.project_name||x.reference||'Sales Quotation',
        amount:x.total_amount!=null?Number(x.total_amount):null,
        status:String(x.status||'draft').toLowerCase(),
        data:x
      })),
      ...(lData||[]).map(x=>({
        kind:'letter',
        id:x.id,
        no:x.letter_no||'—',
        date:x.letter_date||'',
        createdAt:x.created_at||'',
        party:x.recipient_name||x.recipient_company||(x.direction==='I'?'Internal PILARK':'—'),
        partySub:x.recipient_name&&x.recipient_company?x.recipient_company:(x.direction==='I'?'Internal Correspondence':'External Correspondence'),
        subject:x.subject||'Company Letter',
        amount:null,
        status:String(x.status||'draft').toLowerCase(),
        data:x
      })),
      ...(pData||[]).map(x=>({
        kind:'purchase_order',
        id:x.id,
        no:x.order_no||'—',
        date:x.quotation_date||'',
        createdAt:x.created_at||'',
        party:x.accounting_partners?.name||'—',
        partySub:x.accounting_partners?.email||'',
        subject:x.reference||(x.status==='purchase_order'?'Purchase Order':'Request for Quotation (RFQ)'),
        amount:x.total_amount!=null?Number(x.total_amount):null,
        status:String(x.status||'quotation').toLowerCase(),
        data:x
      })),
      ...(prfData||[]).map(x=>({
        kind:'payment_request_form',
        id:x.id,
        no:x.prf_no||'—',
        date:x.prf_date||'',
        createdAt:x.created_at||'',
        party:x.payee_name||'—',
        partySub:x.po_number?`Ref: ${x.po_number}`:(x.payment_stage||'Payment Request'),
        subject:x.purpose||'Payment Request Form',
        amount:x.total_amount!=null?Number(x.total_amount):null,
        status:String(x.status||'draft').toLowerCase(),
        data:x
      }))
    ];

    return raw.map(r=>{
      const parsed=parseSequence(r.no,r.date);
      const st=statusInfo(r.status);
      return{
        ...r,
        seq:parsed.seq,
        isGlobalSeq:parsed.global,
        tier:st.tier,
        statusLabel:st.label,
        statusOrder:st.order
      };
    });
  }

  function populateStatusDropdown(){
    const select=$('documentRegisterStatus');
    if(!select)return;
    const prev=select.value||'all';
    const counts=new Map();
    records.forEach(r=>counts.set(r.status,(counts.get(r.status)||0)+1));
    const sorted=[...counts.entries()].sort((a,b)=>{
      const ia=statusInfo(a[0]),ib=statusInfo(b[0]);
      return ia.order-ib.order||ia.label.localeCompare(ib.label);
    });
    select.innerHTML='<option value="all">All Statuses ('+records.length+')</option>'+sorted.map(([key,cnt])=>{
      const info=statusInfo(key);
      return '<option value="'+esc(key)+'">'+esc(info.label)+' ('+cnt+')</option>';
    }).join('');
    select.value=counts.has(prev)?prev:'all';
  }

  function updateSummaryAndKpis(){
    const total=records.length;
    const activeCount=records.filter(r=>r.tier==='active').length;
    const pendingCount=records.filter(r=>r.tier==='pending').length;
    const voidCount=records.filter(r=>r.tier==='void').length;
    const pct=n=>total?Math.round((n/total)*100)+'%':'0%';

    const globalSeqs=[...new Set(records.filter(r=>r.isGlobalSeq&&r.seq!=null).map(r=>r.seq))].sort((a,b)=>a-b);
    const maxSeq=globalSeqs.length?globalSeqs[globalSeqs.length-1]:0;
    const minSeq=globalSeqs.length?globalSeqs[0]:0;
    const missingSeqs=[];
    if(globalSeqs.length){
      const set=new Set(globalSeqs);
      for(let i=minSeq;i<=maxSeq;i++){if(!set.has(i))missingSeqs.push(i);}
    }

    const seqText=maxSeq?`GLOBAL SEQ #${String(maxSeq).padStart(3,'0')}`:'GLOBAL SEQ READY';
    if($('drLatestSeqBadge'))$('drLatestSeqBadge').textContent=seqText;

    if($('drKpiTotal'))$('drKpiTotal').textContent=String(total);
    if($('drKpiTotalSub'))$('drKpiTotalSub').textContent=maxSeq?`Unified sequence #${String(minSeq).padStart(3,'0')}–#${String(maxSeq).padStart(3,'0')} logged`:'All corporate documents';

    if($('drKpiActive'))$('drKpiActive').textContent=String(activeCount);
    if($('drKpiActivePct'))$('drKpiActivePct').textContent=pct(activeCount);
    if($('drKpiActiveSub'))$('drKpiActiveSub').textContent='Sent, Issued, PO, Approved & Paid';

    if($('drKpiPending'))$('drKpiPending').textContent=String(pendingCount);
    if($('drKpiPendingPct'))$('drKpiPendingPct').textContent=pct(pendingCount);
    if($('drKpiPendingSub'))$('drKpiPendingSub').textContent='Draft, RFQ & Submitted records';

    if($('drKpiVoid'))$('drKpiVoid').textContent=String(voidCount);
    if($('drKpiVoidPct'))$('drKpiVoidPct').textContent=pct(voidCount);
    if($('drKpiVoidSub'))$('drKpiVoidSub').textContent='Rejected, Cancelled & Expired audit trail';

    if($('drTabCountAll'))$('drTabCountAll').textContent=String(total);
    if($('drTabCountActive'))$('drTabCountActive').textContent=String(activeCount);
    if($('drTabCountPending'))$('drTabCountPending').textContent=String(pendingCount);
    if($('drTabCountVoid'))$('drTabCountVoid').textContent=String(voidCount);

    const auditPill=$('drAuditPill');
    if(auditPill){
      if(!maxSeq){
        auditPill.className='dr-audit-pill';
        auditPill.textContent='✓ Audit Trail Active';
      }else if(missingSeqs.length===0){
        auditPill.className='dr-audit-pill';
        auditPill.textContent=`✓ Seq #${String(minSeq).padStart(3,'0')}–#${String(maxSeq).padStart(3,'0')} Complete · Zero Gaps`;
      }else{
        auditPill.className='dr-audit-pill has-gap';
        const preview=missingSeqs.slice(0,4).map(n=>'#'+String(n).padStart(3,'0')).join(', ')+(missingSeqs.length>4?'…':'');
        auditPill.textContent=`⚠ ${missingSeqs.length} Unlisted Seq (${preview})`;
      }
    }
  }

  function getFilteredRows(){
    const term=($('documentRegisterSearch')?.value||'').trim().toLowerCase();
    const type=$('documentRegisterType')?.value||'all';
    const status=$('documentRegisterStatus')?.value||'all';
    const sort=$('documentRegisterSort')?.value||'date_seq_desc';

    const filtered=records.filter(r=>{
      if(activeTier!=='all'&&r.tier!==activeTier)return false;
      if(type!=='all'&&r.kind!==type)return false;
      if(status!=='all'&&r.status!==status)return false;
      if(term){
        const hay=[
          r.no,
          r.seq!=null?'#'+String(r.seq).padStart(3,'0'):'',
          r.party,
          r.partySub,
          r.subject,
          r.status,
          r.statusLabel,
          TYPE_META[r.kind]?.label||r.kind,
          r.date
        ].join(' ').toLowerCase();
        if(!hay.includes(term))return false;
      }
      return true;
    });

    filtered.sort((a,b)=>{
      if(sort==='seq_desc'){
        const ag=a.isGlobalSeq?1:0,bg=b.isGlobalSeq?1:0;
        if(bg!==ag)return bg-ag;
        if((b.seq??-1)!==(a.seq??-1))return (b.seq??-1)-(a.seq??-1);
        return String(b.date).localeCompare(String(a.date))||String(b.createdAt).localeCompare(String(a.createdAt));
      }
      if(sort==='seq_asc'){
        const ag=a.isGlobalSeq?1:0,bg=b.isGlobalSeq?1:0;
        if(bg!==ag)return bg-ag;
        if((a.seq??999999)!==(b.seq??999999))return (a.seq??999999)-(b.seq??999999);
        return String(a.date).localeCompare(String(b.date))||String(a.createdAt).localeCompare(String(b.createdAt));
      }
      if(sort==='amount_desc'){
        return Number(b.amount||0)-Number(a.amount||0)||String(b.date).localeCompare(String(a.date));
      }
      // Default: Date DESC -> Global Seq DESC -> Created DESC -> Doc No DESC
      const dateCmp=String(b.date||'').localeCompare(String(a.date||''));
      if(dateCmp!==0)return dateCmp;
      const ag=a.isGlobalSeq?1:0,bg=b.isGlobalSeq?1:0;
      if(bg!==ag)return bg-ag;
      if((b.seq??-1)!==(a.seq??-1))return (b.seq??-1)-(a.seq??-1);
      return String(b.createdAt||'').localeCompare(String(a.createdAt||''))||String(b.no).localeCompare(String(a.no));
    });

    return filtered;
  }

  function syncActiveControls(){
    document.querySelectorAll('#view-document-register [data-dr-tier]').forEach(btn=>{
      const isAct=btn.dataset.drTier===activeTier;
      btn.classList.toggle('active',isAct);
      btn.setAttribute('aria-pressed',isAct?'true':'false');
    });
    document.querySelectorAll('#view-document-register [data-dr-kpi]').forEach(card=>{
      card.classList.toggle('is-selected',card.dataset.drKpi===activeTier);
    });
    const hasFilter=Boolean(
      activeTier!=='all'||
      ($('documentRegisterSearch')?.value||'').trim()||
      ($('documentRegisterType')?.value||'all')!=='all'||
      ($('documentRegisterStatus')?.value||'all')!=='all'
    );
    if($('drResetFilters'))$('drResetFilters').hidden=!hasFilter;
  }

  function render(){
    syncActiveControls();
    const tbody=$('documentRegisterBody');
    if(!tbody)return;
    const rows=getFilteredRows();
    if($('drResultSummary')){
      $('drResultSummary').textContent=`Showing ${rows.length} of ${records.length} registered document${records.length===1?'':'s'}`;
    }

    if(!rows.length){
      tbody.innerHTML='<tr><td colspan="9" class="dr-empty"><strong>No documents match your active filter</strong>Try clearing your search term or switching the status tier above.</td></tr>';
      return;
    }

    tbody.innerHTML=rows.map(r=>{
      const tm=TYPE_META[r.kind]||{label:'Document',cls:'dr-type--letter'};
      const seqHtml=r.isGlobalSeq&&r.seq!=null
        ?'<span class="dr-seq-tag" title="Unified Global Sequence">#'+String(r.seq).padStart(3,'0')+'</span>'
        :'<span class="dr-seq-tag is-legacy" title="Pre-unified legacy numbering">Legacy</span>';
      const statusCls=r.tier==='active'?'dr-status--active':r.tier==='void'?'dr-status--void':'dr-status--pending';
      const rowCls=r.tier==='void'?' class="is-void-row"':'';
      const amountHtml=r.amount==null
        ?'<td class="dr-amount is-empty">—</td>'
        :'<td class="dr-amount">'+esc(money(r.amount))+'</td>';

      return '<tr'+rowCls+'>'+
        '<td>'+seqHtml+'</td>'+
        '<td><div class="dr-docno-cell"><span class="dr-doc-no" title="'+esc(r.no)+'">'+esc(r.no)+'</span><button type="button" class="dr-copy-btn" data-copy-no="'+esc(r.no)+'" title="Copy document number" aria-label="Copy '+esc(r.no)+'">⧉</button></div></td>'+
        '<td><span class="dr-type-pill '+tm.cls+'" title="'+esc(tm.label)+'">'+esc(tm.short||tm.label)+'</span></td>'+
        '<td><span class="dr-date">'+esc(formatDate(r.date))+'</span></td>'+
        '<td><div class="dr-party"><span class="dr-party-name" title="'+esc(r.party)+'">'+esc(r.party)+'</span>'+(r.partySub?'<span class="dr-party-sub" title="'+esc(r.partySub)+'">'+esc(r.partySub)+'</span>':'')+'</div></td>'+
        '<td><div class="dr-subject" title="'+esc(r.subject)+'">'+esc(r.subject)+'</div></td>'+
        amountHtml+
        '<td><span class="dr-status-pill '+statusCls+'" title="'+esc(r.statusLabel)+'"><i></i>'+esc(r.statusLabel)+'</span></td>'+
        '<td><button type="button" class="dr-inspect-btn" data-document-id="'+esc(r.id)+'" data-document-kind="'+esc(r.kind)+'">View →</button></td>'+
      '</tr>';
    }).join('');
  }

  async function load(){
    const db=client();
    if(!db)return;
    const refreshBtn=$('documentRegisterRefresh');
    if(refreshBtn){refreshBtn.disabled=true;refreshBtn.dataset.orig=refreshBtn.textContent;refreshBtn.textContent='Syncing…';}
    if(!loadedOnce&&$('documentRegisterBody')){
      $('documentRegisterBody').innerHTML='<tr><td colspan="9" class="dr-empty"><strong>Synchronizing Master Document Register…</strong>Retrieving all company letters, quotations, purchase orders, and payment requests.</td></tr>';
    }
    try{
      const [q,l,p,prf]=await Promise.all([
        db.from('sales_quotations').select('*,accounting_partners(name,email)').order('quotation_date',{ascending:false}).limit(1000),
        db.from('company_letters').select('*').order('letter_date',{ascending:false}).limit(1000),
        db.from('purchase_orders').select('*,accounting_partners(name,email)').order('quotation_date',{ascending:false}).limit(1000),
        db.from('payment_request_forms').select('*').order('prf_date',{ascending:false}).limit(1000)
      ]);
      const hardErr=q.error||l.error||p.error;
      if(hardErr){
        if($('documentRegisterBody'))$('documentRegisterBody').innerHTML='<tr><td colspan="9" class="dr-empty"><strong>Unable to load register</strong>'+esc(hardErr.message)+'</td></tr>';
        return;
      }
      if(prf.error){console.warn('PRF register query warning:',prf.error.message);}
      records=normalizeRecords(q.data||[],l.data||[],p.data||[],prf.error?[]:(prf.data||[]));
      loadedOnce=true;
      populateStatusDropdown();
      updateSummaryAndKpis();
      render();
    }finally{
      if(refreshBtn){refreshBtn.disabled=false;refreshBtn.textContent=refreshBtn.dataset.orig||'↻ Sync Register';}
    }
  }

  function exportCsv(){
    const rows=getFilteredRows();
    if(!rows.length){alert('No documents to export with the current filters.');return;}
    const csvCell=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
    const header=['Global Sequence','Document Number','Document Type','Date','Customer / Recipient','Detail / Sub','Project / Subject','Amount (IDR)','Status','Status Tier'];
    const lines=[header.map(csvCell).join(',')];
    rows.forEach(r=>{
      lines.push([
        r.isGlobalSeq&&r.seq!=null?'#'+String(r.seq).padStart(3,'0'):'Legacy',
        r.no,
        TYPE_META[r.kind]?.label||r.kind,
        r.date,
        r.party,
        r.partySub||'',
        r.subject,
        r.amount==null?'':r.amount,
        r.statusLabel,
        r.tier
      ].map(csvCell).join(','));
    });
    const blob=new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8;'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;
    a.download=`PILARK-Document-Register-${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  async function details(kind,id){
    const r=records.find(x=>x.kind===kind&&x.id===id);
    if(!r)return;
    const d=r.data;
    const tm=TYPE_META[kind]||{label:'Document',cls:'dr-type--letter'};
    const statusCls=r.tier==='active'?'dr-status--active':r.tier==='void'?'dr-status--void':'dr-status--pending';
    const seqBadge=r.isGlobalSeq&&r.seq!=null
      ?'<span class="dr-seq-tag">#'+String(r.seq).padStart(3,'0')+'</span>'
      :'<span class="dr-seq-tag is-legacy">Legacy</span>';

    const field=(k,v)=>'<div class="document-detail-field"><small>'+esc(k)+'</small><b>'+esc(v||'—')+'</b></div>';
    let actionHtml='';
    let bodyHtml='';

    if(kind==='quotation'){
      const {data:lines,error}=await client().from('sales_quotation_lines').select('*').eq('quotation_id',id).order('line_no');
      bodyHtml=
        '<div class="document-detail-grid">'+
          field('Quotation Number',d.quotation_no)+
          field('Date',formatDate(d.quotation_date))+
          field('Valid Until',formatDate(d.valid_until))+
          field('Customer',d.accounting_partners?.name)+
          field('Customer Email',d.accounting_partners?.email)+
          field('Project',d.project_name)+
          field('Reference',d.reference)+
          field('Salesperson',d.salesperson_name)+
          field('Currency',d.currency_code||'IDR')+
          field('Subtotal',money(d.subtotal))+
          field('Tax Rate',String(d.tax_rate??'—')+'%')+
          field('Tax Amount',money(d.tax_amount))+
          field('Grand Total',money(d.total_amount))+
          field('Delivery Time',d.delivery_time)+
          field('Offer Period',d.offer_period)+
          field('Delivery Term',d.delivery_term)+
          field('Warranty',d.warranty)+
          field('Status',r.statusLabel)+
        '</div>'+
        '<h3>Quotation Line Items</h3>'+
        (error
          ?'<p>Unable to load quotation items: '+esc(error.message)+'</p>'
          :'<div class="accounting-table-wrap"><table class="accounting-table"><thead><tr><th>#</th><th>Code</th><th>Item / Description</th><th>Qty</th><th>UOM</th><th class="num">Unit Price</th><th class="num">Line Total</th></tr></thead><tbody>'+(lines||[]).map(x=>'<tr><td>'+esc(x.line_no)+'</td><td>'+esc(x.item_code)+'</td><td>'+esc(x.item_name||x.description)+'</td><td>'+esc(x.quantity)+'</td><td>'+esc(x.uom)+'</td><td class="num">'+money(x.unit_price)+'</td><td class="num">'+money(x.line_total)+'</td></tr>').join('')+'</tbody></table></div>')+
        '<h3>Notes &amp; Terms</h3>'+
        '<p>'+esc(d.notes)+'</p><p>'+esc(d.terms_conditions)+'</p><p>'+esc(d.memo)+'</p>';
    }else if(kind==='purchase_order'){
      const {data:lines,error}=await client().from('purchase_order_lines').select('*,inventory_products(product_code,name,unit)').eq('purchase_order_id',id).order('line_no');
      const normalized=(lines||[]).map(x=>({...x,product_code:x.inventory_products?.product_code,product_name:x.inventory_products?.name,uom:x.inventory_products?.unit,line_total:Number(x.quantity||0)*Number(x.unit_price||0)*(1-Number(x.discount_percent||0)/100)}));
      bodyHtml=
        '<div class="document-detail-grid">'+
          field('Purchase Order Number',d.order_no)+
          field('Date',formatDate(d.quotation_date))+
          field('Valid Until',formatDate(d.validity_date))+
          field('Vendor',d.accounting_partners?.name)+
          field('Vendor Email',d.accounting_partners?.email)+
          field('Reference',d.reference)+
          field('Status',r.statusLabel)+
          field('Subtotal',money(d.subtotal))+
          field('Grand Total',money(d.total_amount))+
        '</div>'+
        '<h3>Purchase Line Items</h3>'+
        (error
          ?'<p>Unable to load purchase items: '+esc(error.message)+'</p>'
          :'<div class="accounting-table-wrap"><table class="accounting-table"><thead><tr><th>#</th><th>Code</th><th>Item / Description</th><th>Qty</th><th>UOM</th><th class="num">Unit Price</th><th class="num">Line Total</th></tr></thead><tbody>'+normalized.map(x=>'<tr><td>'+esc(x.line_no)+'</td><td>'+esc(x.product_code)+'</td><td>'+esc(x.description||x.product_name)+'</td><td>'+esc(x.quantity)+'</td><td>'+esc(x.uom||'PCS')+'</td><td class="num">'+money(x.unit_price)+'</td><td class="num">'+money(x.line_total)+'</td></tr>').join('')+'</tbody></table></div>')+
        '<h3>Notes &amp; Terms</h3><p>'+esc(d.notes)+'</p>';
    }else if(kind==='payment_request_form'){
      actionHtml='<button type="button" class="primary-btn" id="docRegDownloadPrfPdf">Download Official PRF PDF →</button>';
      bodyHtml=
        '<div class="document-detail-grid">'+
          field('PRF Number',d.prf_no)+
          field('Date',formatDate(d.prf_date))+
          field('Due Date',d.due_date?formatDate(d.due_date):'Sesuai Termin')+
          field('Payee / Vendor',d.payee_name)+
          field('Purchase Order',d.po_number||'Non-PO')+
          field('Reference / Bill',d.reference_no||d.odoo_bill_name)+
          field('Payment Stage',(d.payment_stage||'—')+(d.percentage?' ('+d.percentage+'%)':''))+
          field('Bank',d.bank_name)+
          field('Account No',d.bank_account_no)+
          field('Account Holder',d.bank_account_holder)+
          field('Total Amount',money(d.total_amount))+
          field('Status',r.statusLabel)+
          field('Odoo Payment Ref',d.odoo_payment_name||d.payment_reference)+
        '</div>'+
        '<h3>Purpose &amp; Notes</h3>'+
        '<p><b>'+esc(d.purpose)+'</b></p><p>'+esc(d.notes)+'</p>';
    }else{
      actionHtml='<button type="button" class="primary-btn" id="docRegPreviewLetterPdf">Preview A4 / Download Official PDF →</button>';
      const renderedBody=window.PILARK_LETTER_EDITOR?window.PILARK_LETTER_EDITOR.renderBodyHtml(d.body):esc(d.body).replace(/\n/g,'<br>');
      bodyHtml=
        '<div class="document-detail-grid">'+
          field('Letter Number',d.letter_no)+
          field('Date',formatDate(d.letter_date))+
          field('Category',d.category==='HR'?'Human Resources (HR)':'General / Official (REF)')+
          field('Direction',d.direction==='E'?'External (E)':'Internal (I)')+
          field('Language',d.language==='id'?'Bahasa Indonesia':'English')+
          field('Status',r.statusLabel)+
          field('Recipient Name',d.recipient_name)+
          field('Job / Department',d.recipient_department)+
          field('Company / Organization',d.recipient_company)+
          field('Location',d.recipient_location)+
          field('Appendix',d.appendix)+
          field('Signatory',d.signatory_name)+
          field('Position',d.signatory_position)+
          field('Subject',d.subject)+
        '</div>'+
        '<h3>Letter Body</h3><div class="document-letter-body">'+renderedBody+'</div>';
    }

    const topBar=
      '<div class="dr-modal-bar">'+
        '<div class="dr-modal-bar-left">'+
          seqBadge+
          '<span class="dr-type-pill '+tm.cls+'">'+esc(tm.label)+'</span>'+
          '<span class="dr-status-pill '+statusCls+'"><i></i>'+esc(r.statusLabel)+'</span>'+
        '</div>'+
        '<div class="dr-modal-bar-actions">'+
          '<button type="button" class="accounting-small-btn" id="docRegCopyNoBtn">Copy Number</button>'+
          actionHtml+
        '</div>'+
      '</div>';

    $('documentRegisterDetailTitle').textContent=r.no||'Document Details';
    $('documentRegisterDetailSubtitle').textContent=tm.label+' · '+formatDate(r.date)+' · '+r.statusLabel;
    $('documentRegisterDetailBody').innerHTML=topBar+bodyHtml;

    $('docRegCopyNoBtn')?.addEventListener('click',async e=>{
      try{await navigator.clipboard?.writeText(r.no);}catch(_){}
      e.currentTarget.textContent='Copied ✓';
      setTimeout(()=>{if(e.currentTarget)e.currentTarget.textContent='Copy Number';},1400);
    });
    $('docRegDownloadPrfPdf')?.addEventListener('click',()=>{if(window.downloadOfficialPrfPdf)window.downloadOfficialPrfPdf(d.id,d.prf_no);});
    $('docRegPreviewLetterPdf')?.addEventListener('click',()=>{if(window.PILARK_LETTER_EDITOR)window.PILARK_LETTER_EDITOR.openPreview(d);});
    $('documentRegisterDetail').hidden=false;
  }

  document.addEventListener('click',async e=>{
    if(e.target.closest('[data-document-close]')){$('documentRegisterDetail').hidden=true;return;}
    const copyBtn=e.target.closest('[data-copy-no]');
    if(copyBtn){
      const val=copyBtn.dataset.copyNo||'';
      try{await navigator.clipboard?.writeText(val);}catch(_){}
      copyBtn.classList.add('copied');
      copyBtn.textContent='✓';
      setTimeout(()=>{copyBtn.classList.remove('copied');copyBtn.textContent='⧉';},1200);
      return;
    }
    const inspectBtn=e.target.closest('#documentRegisterBody [data-document-id]');
    if(inspectBtn){details(inspectBtn.dataset.documentKind,inspectBtn.dataset.documentId);return;}

    const tierBtn=e.target.closest('#view-document-register [data-dr-tier]');
    if(tierBtn){
      activeTier=tierBtn.dataset.drTier||'all';
      if($('documentRegisterStatus'))$('documentRegisterStatus').value='all';
      render();
      return;
    }
    const kpiCard=e.target.closest('#view-document-register [data-dr-kpi]');
    if(kpiCard){
      const target=kpiCard.dataset.drKpi||'all';
      activeTier=(activeTier===target&&target!=='all')?'all':target;
      if($('documentRegisterStatus'))$('documentRegisterStatus').value='all';
      render();
      return;
    }
    if(e.target.closest('#drResetFilters')){
      activeTier='all';
      if($('documentRegisterSearch'))$('documentRegisterSearch').value='';
      if($('documentRegisterType'))$('documentRegisterType').value='all';
      if($('documentRegisterStatus'))$('documentRegisterStatus').value='all';
      if($('documentRegisterSort'))$('documentRegisterSort').value='date_seq_desc';
      render();
      return;
    }
    if(e.target.closest('#documentRegisterRefresh')){load().catch(console.error);return;}
    if(e.target.closest('#documentRegisterExportCsv')){exportCsv();return;}
    if(e.target.closest('.side-link[data-view="document-register"]')){
      setTimeout(()=>load().catch(console.warn),40);
    }
  });

  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&$('documentRegisterDetail')&&!$('documentRegisterDetail').hidden){
      $('documentRegisterDetail').hidden=true;
    }
  });

  document.addEventListener('input',e=>{
    if(e.target.id==='documentRegisterSearch')render();
  });

  document.addEventListener('change',e=>{
    if(e.target.id==='documentRegisterStatus'){
      if(e.target.value!=='all')activeTier='all';
      render();
    }else if(e.target.id==='documentRegisterType'||e.target.id==='documentRegisterSort'){
      render();
    }
  });

  window.addEventListener('pilark:refresh-view',e=>{
    if(e.detail?.view==='document-register')load().then(()=>e.detail.done?.()).catch(err=>e.detail.done?.(err));
  });
  window.addEventListener('pilark:quotation-saved',()=>{if(loadedOnce)load().catch(console.warn);});
  window.addEventListener('pilark:letter-saved',()=>{if(loadedOnce)load().catch(console.warn);});
  document.addEventListener('DOMContentLoaded',()=>{if($('documentRegisterBody'))load().catch(console.error);});
})();