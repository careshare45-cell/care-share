(() => {
  const $ = (selector) => document.querySelector(selector);
  const yearEl = $("#year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  const menuBtn = $("#menuBtn");
  const nav = $("#nav");
  if (menuBtn && nav) {
    menuBtn.addEventListener("click", () => {
      const isOpen = nav.classList.toggle("open");
      menuBtn.setAttribute("aria-expanded", String(isOpen));
      menuBtn.setAttribute("aria-label", isOpen ? "Close menu" : "Open menu");
    });
    nav.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => {
      nav.classList.remove("open");
      menuBtn.setAttribute("aria-expanded", "false");
      menuBtn.setAttribute("aria-label", "Open menu");
    }));
  }

  const cfg = window.CARESHARE_CONFIG || {};
  const configured = typeof cfg.supabaseUrl === "string" && cfg.supabaseUrl.startsWith("https://") &&
    typeof cfg.supabaseAnonKey === "string" && cfg.supabaseAnonKey.length > 20 &&
    !cfg.supabaseAnonKey.includes("PASTE_");
  let db = null;
  if (configured && window.supabase?.createClient) {
    db = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
  }

  function setStatus(selector, message, isError = false) {
    const el = $(selector);
    if (!el) return;
    el.textContent = message;
    el.classList.toggle("error", isError);
    el.setAttribute("role", isError ? "alert" : "status");
  }

  function formValues(form) {
    return Object.fromEntries(new FormData(form).entries());
  }

  async function submitForm(table, form, statusSelector) {
    if (!db) {
      setStatus(statusSelector, "The secure database is not connected yet. Please contact the website administrator.", true);
      return;
    }
    const values = formValues(form);
    // Hidden honeypot field: real visitors leave it empty; simple bots often fill it.
    if (values.website) {
      form.reset();
      setStatus(statusSelector, "Thank you. Your request has been received.");
      return;
    }
    delete values.website;
    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    setStatus(statusSelector, "Sending your request...");
    try {
      const { error } = await db.from(table).insert(values);
      if (error) throw error;
      form.reset();
      setStatus(statusSelector, "Thank you! Your request was submitted successfully.");
    } catch (error) {
      console.error("Care & Share form submission failed:", error);
      setStatus(statusSelector, "We could not submit your request right now. Please try again later or email careshare45@gmail.com.", true);
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  }

  const joinForm = $("#joinForm");
  if (joinForm) joinForm.addEventListener("submit", (event) => {
    event.preventDefault();
    submitForm("join_requests", event.currentTarget, "#joinStatus");
  });
  const helpForm = $("#helpForm");
  if (helpForm) helpForm.addEventListener("submit", (event) => {
    event.preventDefault();
    submitForm("help_requests", event.currentTarget, "#helpStatus");
  });

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function updateCounts(prefix, rows) {
    const count = (status) => rows.filter((row) => (row.status || "pending").toLowerCase() === status).length;
    const total = $("#" + prefix + "Total");
    if (total) total.textContent = rows.length;
    ["Pending", "Accepted", "Rejected"].forEach((label) => {
      const el = $("#" + prefix + label);
      if (el) el.textContent = count(label.toLowerCase());
    });
  }

  function renderRequests(selector, rows, table) {
    const root = $(selector);
    if (!root) return;
    if (!rows.length) {
      root.textContent = "No submissions yet.";
      return;
    }
    root.innerHTML = rows.map((row) => {
      const state = (row.status || "pending").toLowerCase();
      const label = state.charAt(0).toUpperCase() + state.slice(1);
      const detail = table === "join_requests" ? (row.interest || "") : (row.type || "");
      return `<article class="data-card">
        <b>${escapeHtml(row.name)}</b><br>
        <small>${escapeHtml(row.email)} · ${escapeHtml(row.country)} · ${escapeHtml(row.created_at)}</small>
        <p>${escapeHtml(detail)}</p><p>${escapeHtml(row.message)}</p>
        <span class="request-status ${escapeHtml(state)}">${escapeHtml(label)}</span>
        <div class="request-actions">
          <button type="button" data-review-table="${table}" data-review-id="${escapeHtml(row.id)}" data-review-status="accepted" ${state === "accepted" ? "disabled" : ""}>Accept</button>
          <button type="button" class="reject" data-review-table="${table}" data-review-id="${escapeHtml(row.id)}" data-review-status="rejected" ${state === "rejected" ? "disabled" : ""}>Reject</button>
        </div>
      </article>`;
    }).join("");
    root.querySelectorAll("button[data-review-table]").forEach((button) => button.addEventListener("click", () => reviewRequest(button)));
  }

  async function loadAdmin() {
    if (!db) {
      setStatus("#adminStatus", "Database setup is not complete. Follow the Supabase setup guide in the website ZIP.", true);
      return;
    }
    setStatus("#adminStatus", "Loading dashboard...");
    const [volunteers, help] = await Promise.all([
      db.from("join_requests").select("*").order("created_at", { ascending: false }),
      db.from("help_requests").select("*").order("created_at", { ascending: false })
    ]);
    if (volunteers.error || help.error) {
      console.error("Care & Share dashboard load failed:", volunteers.error || help.error);
      setStatus("#adminStatus", "Could not load requests. Check that the SQL setup ran and this account is listed as an administrator.", true);
      return;
    }
    renderRequests("#membersList", volunteers.data || [], "join_requests");
    renderRequests("#requestsList", help.data || [], "help_requests");
    updateCounts("vol", volunteers.data || []);
    updateCounts("help", help.data || []);
    $("#adminData")?.classList.remove("hidden");
    setStatus("#adminStatus", "Dashboard updated.");
  }

  async function reviewRequest(button) {
    if (!db) return;
    const table = button.dataset.reviewTable;
    const id = button.dataset.reviewId;
    const nextStatus = button.dataset.reviewStatus;
    if (!["join_requests", "help_requests"].includes(table) || !id || !["accepted", "rejected"].includes(nextStatus)) return;
    const buttons = button.closest(".data-card")?.querySelectorAll("button") || [];
    buttons.forEach((item) => { item.disabled = true; });
    try {
      // Request the updated row back. Supabase can return no error but update zero rows
      // when an RLS policy hides the row; detect that instead of showing false success.
      const { data, error } = await db.from(table)
        .update({ status: nextStatus })
        .eq("id", id)
        .select("id,status")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        setStatus("#adminStatus", "No request was updated. Your admin account may be missing from care_share_admins, or the database UPDATE policy is blocking this action.", true);
        buttons.forEach((item) => { item.disabled = false; });
        return;
      }
      setStatus("#adminStatus", "Request marked as " + data.status + ".");
      await loadAdmin();
    } catch (error) {
      console.error("Care & Share request update failed:", error);
      setStatus("#adminStatus", "Request update failed: " + (error?.message || "Check Supabase admin permissions and UPDATE policy."), true);
      buttons.forEach((item) => { item.disabled = false; });
    }
  }

  const loginForm = $("#loginForm");
  if (loginForm) loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!db) {
      setStatus("#adminStatus", "Database setup is not complete yet.", true);
      return;
    }
    const button = loginForm.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    const values = formValues(loginForm);
    try {
      const { error } = await db.auth.signInWithPassword({ email: values.email.trim(), password: values.password });
      if (error) {
        console.error("Care & Share admin sign-in failed:", error);
        const detail = error.message || "Unknown authentication error.";
        setStatus("#adminStatus", "Sign-in failed: " + detail + " Check the admin email, password and email-confirmation status in Supabase Authentication.", true);
        return;
      }
      $("#logoutBtn")?.classList.remove("hidden");
      await loadAdmin();
    } catch (error) {
      console.error("Care & Share admin sign-in request failed:", error);
      setStatus("#adminStatus", "Could not contact Supabase: " + (error?.message || "Please check your internet connection and Supabase project settings."), true);
    } finally {
      if (button) button.disabled = false;
    }
  });

  const logoutButton = $("#logoutBtn");
  if (logoutButton) logoutButton.addEventListener("click", async () => {
    if (db) await db.auth.signOut();
    $("#adminData")?.classList.add("hidden");
    logoutButton.classList.add("hidden");
    setStatus("#adminStatus", "You have signed out.");
  });

  // Restore a valid admin session when the administrator returns to the page.
  if (db) {
    db.auth.getSession().then(({ data }) => {
      if (data?.session) {
        $("#logoutBtn")?.classList.remove("hidden");
        loadAdmin();
      }
    }).catch((error) => console.warn("Could not restore session:", error));
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }
})();

// Care & Share premium features: on-site search, image details, sharing, partner enquiries and income ledger.
(() => {
  const $ = (s) => document.querySelector(s);
  const cfg = window.CARESHARE_CONFIG || {};
  const db = (cfg.supabaseUrl && window.supabase?.createClient)
    ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;
  const safe = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  // Search is limited to the published Care & Share website; it is not a general web search engine.
  const searchItems = [
    {title:'Volunteer with Care & Share',text:'Join volunteers and share your time, skills and kindness.',href:'#join',terms:'volunteer volunteering join team'},
    {title:'Request community help',text:'Share a community need and ask for practical support.',href:'#help',terms:'help support food clothing education family elderly'},
    {title:'Tilu and kindness stories',text:'Meet Tilu and explore stories that inspire kindness.',href:'#videos',terms:'tilu stories videos children kindness'},
    {title:'Sponsor or partner with us',text:'Company sponsorship, charity and NGO partnership enquiries.',href:'#sponsor',terms:'sponsor sponsorship charity ngo organisation partner'},
    {title:'About Care & Share',text:'Our mission, purpose and contact details.',href:'#about',terms:'about mission contact worldwide'},
    {title:'Transparency',text:'Our current status and commitment to honest reporting.',href:'#transparency',terms:'transparency finance report registration'}
  ];
  const searchForm = $('#siteSearch');
  if (searchForm) searchForm.addEventListener('submit', e => {
    e.preventDefault(); const q = ($('#siteSearchInput')?.value || '').trim().toLowerCase();
    const results = $('#searchResults'); if (!results) return;
    const found = searchItems.filter(x => (x.title+' '+x.text+' '+x.terms).toLowerCase().includes(q));
    results.innerHTML = found.length ? found.map(x => `<a class="search-result" href="${x.href}"><b>${safe(x.title)}</b><span>${safe(x.text)}</span></a>`).join('') : '<p>No matching Care & Share page found. Try “volunteer”, “help” or “sponsor”.</p>';
  });

  const dialog = $('#detailDialog');
  document.querySelectorAll('.detail-card').forEach(card => {
    const show = () => { $('#detailTitle').textContent = card.dataset.title || 'Care & Share'; $('#detailText').textContent = card.dataset.detail || ''; if (dialog?.showModal) dialog.showModal(); else location.hash = '#about'; };
    card.addEventListener('click', show); card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(); } });
  });
  $('#detailClose')?.addEventListener('click', () => dialog?.close());
  $('#detailJoin')?.addEventListener('click', () => dialog?.close());

  $('#shareSiteBtn')?.addEventListener('click', async () => {
    const data = {title:'Care & Share', text:'Join Care & Share — kindness has no borders.', url:location.origin + location.pathname};
    try {
      if (navigator.share) await navigator.share(data);
      else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(data.url); $('#shareStatus').textContent = 'Website link copied. Share it with your friends.'; }
      else { $('#shareStatus').textContent = data.url; }
    } catch (e) { if (e.name !== 'AbortError') $('#shareStatus').textContent = 'Sharing is not available on this device. Copy the website address from your browser.'; }
  });

  const sponsorForm = $('#sponsorForm');
  sponsorForm?.addEventListener('submit', async e => {
    e.preventDefault(); const status = $('#sponsorStatus'); const values = Object.fromEntries(new FormData(sponsorForm));
    if (values.website) { sponsorForm.reset(); status.textContent = 'Thank you for your enquiry.'; return; }
    if (!db) { status.textContent = 'Partnership form is not connected to the database yet. Please email careshare45@gmail.com.'; status.classList.add('error'); return; }
    delete values.website;
    const button = sponsorForm.querySelector('button[type=submit]'); button.disabled = true; status.textContent = 'Sending enquiry…';
    try {
      const {error} = await db.from('partner_enquiries').insert(values); if (error) throw error;
      sponsorForm.reset(); status.textContent = 'Thank you. Your partnership enquiry has been recorded.';
    } catch (err) { console.error(err); status.textContent = 'We could not save your enquiry. Please email careshare45@gmail.com.'; status.classList.add('error'); }
    finally { button.disabled = false; }
  });

  // Income data is private and only visible to a signed-in, database-authorised administrator.
  async function loadIncome() {
    if (!db) return;
    await loadPaymentSubmissions();
    await loadPayouts();
    const partnerResult = await db.from('partner_enquiries').select('*').order('created_at',{ascending:false});
    if (!partnerResult.error) $('#partnerList').innerHTML = (partnerResult.data||[]).length ? partnerResult.data.map(r=>`<article class="data-card"><b>${safe(r.name)}</b> · ${safe(r.kind)}<br><small>${safe(r.email)} · ${safe(r.country)} · ${safe(r.created_at)}</small><p>${safe(r.message)}</p></article>`).join('') : '<p>No partnership enquiries yet.</p>';
    const {data,error} = await db.from('income_entries').select('*').order('received_at',{ascending:false});
    if (error) { console.warn('Income ledger unavailable:',error); $('#incomeList').textContent = 'Income ledger database setup is pending.'; return; }
    const rows = data || []; const sums = {ads:0,sponsorship:0,donation:0,affiliate:0,other:0};
    rows.forEach(r => { sums[r.source] = (sums[r.source] || 0) + Number(r.amount || 0); });
    const fmt = (n,cur) => new Intl.NumberFormat(undefined,{style:'currency',currency:cur||'USD'}).format(n);
    const currencies = [...new Set(rows.map(r=>r.currency))];
    $('#incomeTotal').textContent = currencies.length ? currencies.map(c=>fmt(rows.filter(r=>r.currency===c).reduce((a,r)=>a+Number(r.amount),0),c)).join(' + ') : '0.00';
    $('#incomeAds').textContent = rows.filter(r=>r.source==='ads').length;
    $('#incomeSponsor').textContent = rows.filter(r=>r.source==='sponsorship').length;
    $('#incomeDonation').textContent = rows.filter(r=>r.source==='donation').length;
    $('#incomeList').innerHTML = rows.length ? rows.map(r=>`<article class="data-card"><b>${safe(r.source)}</b> · ${safe(fmt(Number(r.amount),r.currency))}<br><small>${safe(r.received_at)} · ${safe(r.note||'')}</small></article>`).join('') : '<p>No income entries recorded yet.</p>';
  }
  // Public bank-transfer payment submission. Submissions remain pending until an admin verifies the bank credit.
  const paymentForm = $('#paymentForm');
  paymentForm?.addEventListener('submit', async e => {
    e.preventDefault(); const status = $('#paymentStatus');
    if (!db) { status.textContent = 'The payment form is not connected to the database. Please email careshare45@gmail.com.'; status.classList.add('error'); return; }
    const values = Object.fromEntries(new FormData(paymentForm));
    values.amount = Number(values.amount);
    const button = paymentForm.querySelector('button[type=submit]'); button.disabled = true; status.textContent = 'Submitting for admin verification…';
    try {
      const {error} = await db.from('payment_submissions').insert(values);
      if (error) throw error;
      paymentForm.reset(); status.textContent = 'Your transfer details were submitted. Status: PENDING. The admin will verify the bank credit before marking it received.';
    } catch (err) {
      console.error('Bank transfer submission failed:', err);
      status.textContent = 'Could not submit your transfer details. Please check the fields or email careshare45@gmail.com.'; status.classList.add('error');
    } finally { button.disabled = false; }
  });

  async function loadPaymentSubmissions() {
    if (!db || !$('#paymentList')) return;
    const {data,error} = await db.from('payment_submissions').select('*').order('created_at',{ascending:false});
    if (error) { console.warn('Payment verification list unavailable:', error); $('#paymentList').textContent = 'Payment verification table is not set up yet. Run the payment SQL upgrade.'; return; }
    const rows = data || [];
    $('#paymentPending').textContent = rows.filter(r=>r.status==='pending').length;
    $('#paymentVerified').textContent = rows.filter(r=>r.status==='verified').length;
    $('#paymentRejected').textContent = rows.filter(r=>r.status==='rejected').length;
    const fmt = (n,c) => { try { return new Intl.NumberFormat(undefined,{style:'currency',currency:c}).format(Number(n)); } catch (_) { return `${n} ${c}`; } };
    $('#paymentList').innerHTML = rows.length ? rows.map(r => `<article class="data-card"><b>${safe(r.payer_name)}</b> · ${safe(fmt(r.amount,r.currency))}<br><small>${safe(r.email)} · ${safe(r.country)} · ${safe(r.transfer_date)} · Submitted ${safe(r.created_at)}</small><p><b>Purpose:</b> ${safe(r.purpose)}<br><b>Bank reference:</b> ${safe(r.transfer_reference)}</p>${r.note?`<p>${safe(r.note)}</p>`:''}<span class="request-status ${safe(r.status)}">${safe(r.status.toUpperCase())}</span><div class="request-actions"><button type="button" data-payment-id="${safe(r.id)}" data-payment-status="verified" ${r.status==='verified'?'disabled':''}>Verify received</button><button type="button" class="reject" data-payment-id="${safe(r.id)}" data-payment-status="rejected" ${r.status==='rejected'?'disabled':''}>Reject</button></div></article>`).join('') : '<p>No bank transfer submissions yet.</p>';
    $('#paymentList').querySelectorAll('button[data-payment-id]').forEach(button => button.addEventListener('click', async () => {
      const id = button.dataset.paymentId, status = button.dataset.paymentStatus;
      if (!id || !['verified','rejected'].includes(status)) return;
      const card = button.closest('.data-card'); card?.querySelectorAll('button').forEach(b=>b.disabled=true);
      try {
        const {data:updated,error:updateError} = await db.from('payment_submissions')
          .update({status}).eq('id',id).select('id,status').maybeSingle();
        if (updateError) throw updateError;
        if (!updated) {
          alert('No payment was updated. Check that this signed-in user is listed in care_share_admins and that the payment UPDATE policy is enabled.');
          card?.querySelectorAll('button').forEach(b=>b.disabled=false);
          return;
        }
        await loadPaymentSubmissions(); await loadIncome();
      } catch (err) {
        console.error('Payment review failed:',err);
        alert('Payment update failed: ' + (err?.message || 'Check admin permissions and SQL setup.'));
        card?.querySelectorAll('button').forEach(b=>b.disabled=false);
      }
    }));
  }

  const incomeForm = $('#incomeForm');
  incomeForm?.addEventListener('submit', async e => {
    e.preventDefault(); const status=$('#incomeStatus');
    if (!db) { status.textContent='Database is not connected.'; return; }
    const v=Object.fromEntries(new FormData(incomeForm)); v.amount=Number(v.amount);
    const button=incomeForm.querySelector('button[type=submit]'); button.disabled=true; status.textContent='Saving…';
    const {error}=await db.from('income_entries').insert(v);
    button.disabled=false;
    if(error){status.textContent='Could not save. Confirm the income table and admin access are configured.';status.classList.add('error');return;}
    incomeForm.reset();status.textContent='Income entry saved.';loadIncome();
  });
  // Admin-only payout log: records a transfer the administrator has already sent outside the website.
  async function loadPayouts() {
    if (!db || !$('#payoutList')) return;
    const {data,error} = await db.from('aid_payouts').select('*').order('paid_date',{ascending:false});
    if (error) { $('#payoutList').textContent = 'Payout log is not set up yet. Run the complete supabase_setup.sql file.'; return; }
    const rows = data || [];
    const fmt = (n,c) => { try { return new Intl.NumberFormat(undefined,{style:'currency',currency:c}).format(Number(n)); } catch (_) { return `${n} ${c}`; } };
    $('#payoutList').innerHTML = rows.length ? rows.map(r=>`<article class="data-card"><b>${safe(r.beneficiary_name)}</b> · ${safe(fmt(r.amount,r.currency))}<br><small>${safe(r.country)} · ${safe(r.method)} · ${safe(r.paid_date)}</small><p>${safe(r.reference||'')}</p><span class="request-status verified">PAYMENT SENT</span></article>`).join('') : '<p>No support payments recorded yet.</p>';
  }
  const payoutForm = $('#payoutForm');
  payoutForm?.addEventListener('submit', async e => {
    e.preventDefault(); const status=$('#payoutStatus');
    if (!db) { status.textContent='Database is not connected.'; status.classList.add('error'); return; }
    const v=Object.fromEntries(new FormData(payoutForm)); v.amount=Number(v.amount);
    const button=payoutForm.querySelector('button[type=submit]'); button.disabled=true; status.textContent='Saving record…';
    try { const {error}=await db.from('aid_payouts').insert(v); if(error) throw error; payoutForm.reset(); status.textContent='Payment sent record saved.'; await loadPayouts(); }
    catch(err) { console.error('Payout log save failed:',err); status.textContent='Could not save. Confirm the complete SQL setup and admin permissions.'; status.classList.add('error'); }
    finally { button.disabled=false; }
  });

  // Refresh income when the existing admin session is active and the dashboard is opened.
  const admin = $('#admin'); if (admin) new MutationObserver(() => { if (!$('#adminData')?.classList.contains('hidden')) loadIncome(); }).observe($('#adminData') || admin,{attributes:true,attributeFilter:['class']});
  $('#loginForm')?.addEventListener('submit', () => setTimeout(loadIncome,1800));
})();
