(() => {
  'use strict';
  const KEYS = { listings: 'findback.listings.v1', returned: 'findback.returned.v1', user: 'findback.user.v1', seeded: 'findback.seeded.v1' };
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const store = {
    read(key, fallback) { try { const value = localStorage.getItem(key); return value === null ? fallback : JSON.parse(value); } catch { return fallback; } },
    write(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { toast('Your browser storage is full. Try removing a photo and posting again.', true); return false; } },
    getUser() { let id = this.read(KEYS.user, null); if (typeof id !== 'string' || !id) { id = crypto.randomUUID ? crypto.randomUUID() : `user-${Date.now()}-${Math.random().toString(36).slice(2)}`; this.write(KEYS.user, id); } return id; },
    getListings() { const value = this.read(KEYS.listings, []); return Array.isArray(value) ? value.filter(validListing) : []; },
    getReturned() { const value = this.read(KEYS.returned, []); return Array.isArray(value) ? value.filter(validListing) : []; },
    saveListings(listings) { return this.write(KEYS.listings, listings); },
    saveReturned(items) { return this.write(KEYS.returned, items); }
  };
  const localUserId = store.getUser();
  function validListing(item) { return item && typeof item === 'object' && typeof item.id === 'string' && ['lost', 'found'].includes(item.type) && typeof item.name === 'string' && typeof item.category === 'string' && typeof item.location === 'string' && typeof item.description === 'string' && ['active', 'returned'].includes(item.status) && Array.isArray(item.claims); }
  function seedIfNeeded() {
    if (localStorage.getItem(KEYS.seeded) === 'true') return;
    const examples = [
      { type: 'lost', name: 'Navy blue water bottle', category: 'Bottles & lunch', location: 'Science building · Room 204', date: dateOffset(-1, 11), description: 'Tall bottle with a silver flip-top lid and small star stickers.', symbol: '◒' },
      { type: 'found', name: 'Set of two silver keys', category: 'Keys & cards', location: 'Near the gym entrance', date: dateOffset(0, 9), description: 'Two keys on a small green fabric loop. Picked up after morning practice.', symbol: '⌘' },
      { type: 'lost', name: 'Algebra workbook', category: 'Books & stationery', location: 'Library · study tables', date: dateOffset(-2, 14), description: 'Blue cover, with a name label inside the front cover.', symbol: '▤' },
      { type: 'found', name: 'Wireless earbuds case', category: 'Electronics', location: 'Cafeteria · by the windows', date: dateOffset(-1, 13), description: 'White charging case with a tiny red mark on the back.', symbol: '◉' },
      { type: 'lost', name: 'Red and black pencil pouch', category: 'Books & stationery', location: 'Art room', date: dateOffset(0, 10), description: 'Soft fabric pouch with a few coloured pencils inside.', symbol: '✎' },
      { type: 'found', name: 'Green zip-up sweatshirt', category: 'Clothing', location: 'Main hall · coat hooks', date: dateOffset(-3, 15), description: 'Forest green, medium size. Found folded on the end hook.', symbol: '▱' }
    ].map((item, index) => ({ ...item, id: `example-${index + 1}`, image: null, status: 'active', createdAt: new Date(Date.now() - index * 3600000).toISOString(), ownerId: localUserId, claims: [], isExample: true }));
    store.saveListings(examples); localStorage.setItem(KEYS.seeded, 'true');
  }
  function dateOffset(days, hour) { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.toISOString(); }
  let listings = []; let returned = []; let pendingClaimId = null; let pendingReturnId = null; let selectedImage = null; let selectedType = 'lost';
  let supabaseClient = null; let backendReady = false; let connecting = true; let authUserId = null; let remoteClaims = []; let realtimeChannel = null; let refreshInProgress = false;
  function refreshState() { listings = store.getListings(); returned = store.getReturned(); }
  function setMode(message) { $('#connectionMode').textContent = message; if (message.startsWith('LOCAL')) $('#listingPrivacy').textContent = '🔒 Local demo mode: listings and claims stay in this browser.'; else if (message.startsWith('CONNECTING')) $('#listingPrivacy').textContent = '🔒 Connecting to the shared board using an anonymous browser session.'; else $('#listingPrivacy').textContent = '🔒 No phone number or email needed. Shared listings use an anonymous browser session.'; }
  function mapListing(row) { return { id: row.id, type: row.listing_type, name: row.item_name, category: row.category, location: row.location, date: row.occurred_at, description: row.description, image: row.image_url, status: row.status, createdAt: row.created_at, ownerId: row.owner_id, claims: [], isExample: false }; }
  function mapClaim(row) { return { id: row.id, listingId: row.listing_id, claimantId: row.claimant_id, name: row.claimant_name, message: row.message, status: row.status, createdAt: row.created_at, reviewedAt: row.reviewed_at }; }
  function attachClaims() {
    for (const item of listings) item.claims = remoteClaims.filter(claim => claim.listingId === item.id).map(claim => ({ id: claim.id, claimantId: claim.claimantId, name: claim.name, message: claim.message, status: claim.status, createdAt: claim.createdAt, reviewedAt: claim.reviewedAt }));
  }
  function authErrorMessage(error) { const message = String(error?.message || error || ''); if (/anonymous.*(disabled|not enabled)|anonymous_provider_disabled/i.test(message)) return 'Anonymous sign-ins are disabled. Ask the Supabase administrator to enable Anonymous Sign-Ins in Authentication settings. Local demo mode is active.'; return `Shared sign-in is unavailable (${message || 'connection error'}). Local demo mode is active.`; }
  async function loadSharedListings() {
    const { data, error } = await supabaseClient.from('findback_listings').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    listings = (data || []).map(mapListing); returned = listings.filter(item => item.status === 'returned');
  }
  async function loadSharedClaims(showError = false) {
    const { data, error } = await supabaseClient.from('findback_claims').select('*').order('created_at', { ascending: false });
    if (error) { if (showError) toast(`Could not load private claim messages: ${error.message}`, true); return false; }
    remoteClaims = (data || []).map(mapClaim); attachClaims(); return true;
  }
  async function initializeBackend() {
    try {
      if (!window.supabase?.createClient) throw new Error('The Supabase browser client did not load. Check the network and reload.');
      supabaseClient = window.supabase.createClient('https://vmcyeypkkmneuvwymrbe.supabase.co', 'sb_publishable_ABHtqgiTXI3mCrmuLj0sGA_OI-bhKW9', { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
      const { data: sessionData, error: sessionError } = await supabaseClient.auth.getSession();
      if (sessionError) throw sessionError;
      let session = sessionData.session;
      if (session) {
        const { data: userData, error: userError } = await supabaseClient.auth.getUser();
        if (userError || !userData.user) throw userError || new Error('The saved session could not be verified.');
        if (userData.user.is_anonymous !== true) throw new Error('This board requires an anonymous Supabase session. Use a separate browser session or sign out of the other account.');
        authUserId = userData.user.id;
      } else {
        const { data, error } = await supabaseClient.auth.signInAnonymously();
        if (error) throw error;
        session = data.session;
        authUserId = data.user?.id || session?.user?.id || null;
      }
      if (!authUserId) throw new Error('Supabase did not return a signed-in user.');
      await loadSharedListings();
      backendReady = true; connecting = false; await loadSharedClaims(true); setMode('SHARED BOARD · LIVE SYNC'); render(); subscribeRealtime();
    } catch (error) {
      backendReady = false; connecting = false; authUserId = null; supabaseClient = null; remoteClaims = [];
      seedIfNeeded(); refreshState(); setMode('LOCAL DEMO MODE'); const notice = $('#connectionNotice'); notice.hidden = false; notice.textContent = authErrorMessage(error); render(); toast(notice.textContent, true);
    }
  }
  function subscribeRealtime() {
    if (!backendReady || !supabaseClient) return;
    if (realtimeChannel) supabaseClient.removeChannel(realtimeChannel);
    realtimeChannel = supabaseClient.channel('findback-board-updates')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'findback_listings' }, async () => { try { await loadSharedListings(); await loadSharedClaims(); render(); } catch { setMode('SHARED BOARD · RECONNECTING'); } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'findback_claims' }, async () => { if (await loadSharedClaims()) { render(); if ($('#inboxDialog').open) openInbox(); } })
      .subscribe(status => { if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { setMode('SHARED BOARD · LIVE SYNC RETRYING'); } else if (status === 'SUBSCRIBED') { setMode('SHARED BOARD · LIVE SYNC'); } });
  }
  async function refreshSharedData() {
    if (!backendReady || refreshInProgress) return; refreshInProgress = true;
    try { await loadSharedListings(); await loadSharedClaims(); render(); }
    catch (error) { setMode('SHARED BOARD · RECONNECTING'); toast(`Could not refresh shared listings: ${error.message}`, true); }
    finally { refreshInProgress = false; }
  }
  function toast(message, error = false) { const box = document.createElement('div'); box.className = `toast${error ? ' error-toast' : ''}`; box.textContent = message; $('#toastRegion').append(box); setTimeout(() => box.remove(), 4200); }
  function formatDate(value) { const date = new Date(value); if (Number.isNaN(date.getTime())) return 'Date not set'; return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date); }
  function escapeText(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]); }
  function words(value) { return String(value || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []; }
  function matchScore(a, b) {
    if (a.type === b.type || a.status !== 'active' || b.status !== 'active') return 0;
    let score = 0; if (a.category === b.category) score += 2;
    const aw = new Set(words(`${a.name} ${a.description}`)); const bw = new Set(words(`${b.name} ${b.description}`));
    const stop = new Set(['the','and','with','for','from','near','this','that','small','item','found','lost','has','was','are','its']);
    let overlap = 0; for (const word of aw) if (word.length > 2 && !stop.has(word) && bw.has(word)) overlap++;
    score += Math.min(overlap, 4) * 1.5;
    const al = new Set(words(a.location)); const bl = new Set(words(b.location)); if ([...al].some(word => word.length > 2 && bl.has(word))) score += 1;
    return score;
  }
  function bestMatch(item) { let best = null; let score = 0; for (const candidate of listings) { if (candidate.id === item.id) continue; const next = matchScore(item, candidate); if (next > score) { score = next; best = candidate; } } return score >= 3 ? best : null; }
  function render() {
    const type = $('#typeFilter').value; const category = $('#categoryFilter').value; const query = $('#searchInput').value.trim().toLowerCase();
    const active = listings.filter(item => item.status === 'active'); const filtered = active.filter(item => (type === 'all' || item.type === type) && (category === 'all' || item.category === category) && (!query || `${item.name} ${item.category} ${item.location} ${item.description}`.toLowerCase().includes(query)));
    $('#lostTotal').textContent = active.filter(item => item.type === 'lost').length; $('#foundTotal').textContent = active.filter(item => item.type === 'found').length; $('#returnedTotal').textContent = returned.length;
    $('#resultCount').textContent = `${filtered.length} ${filtered.length === 1 ? 'listing' : 'listings'}`; $('#inboxCount').textContent = backendReady ? remoteClaims.length : listings.reduce((count, item) => count + item.claims.length, 0);
    const grid = $('#listingGrid'); grid.replaceChildren(); $('#emptyState').hidden = filtered.length > 0;
    for (const item of filtered) grid.append(makeCard(item));
  }
  function makeCard(item) {
    const card = document.createElement('article'); card.className = 'item-card';
    const photo = document.createElement('div'); photo.className = 'card-photo';
    if (item.image) { const img = document.createElement('img'); img.src = item.image; img.alt = `Photo of ${item.name}`; photo.append(img); }
    else { const placeholder = document.createElement('div'); placeholder.className = 'photo-placeholder'; placeholder.textContent = item.symbol || iconFor(item.category); photo.append(placeholder); }
    const pill = document.createElement('span'); pill.className = `status-pill ${item.type}`; pill.textContent = item.type.toUpperCase(); photo.append(pill);
    if (item.isExample) { const example = document.createElement('span'); example.className = 'status-pill example'; example.textContent = 'DEMO EXAMPLE'; photo.append(example); }
    const body = document.createElement('div'); body.className = 'card-body';
    body.innerHTML = `<div class="card-meta"><span class="category">${escapeText(item.category)}</span><span>${escapeText(formatDate(item.date))}</span></div><h3>${escapeText(item.name)}</h3><p>${escapeText(item.description)}</p><div class="card-location"><span>⌖</span>${escapeText(item.location)}</div>`;
    const match = bestMatch(item); if (match) { const box = document.createElement('div'); box.className = 'match-box'; box.innerHTML = `<b>✦ POSSIBLE MATCH</b>${escapeText(match.type === 'found' ? 'Found' : 'Lost')}: ${escapeText(match.name)} · ${escapeText(match.location)}`; body.append(box); }
    const actions = document.createElement('div'); actions.className = 'card-actions';
    if (item.type === 'found') { const claim = document.createElement('button'); claim.className = 'claim-action'; claim.type = 'button'; claim.textContent = 'This is mine ↗'; claim.addEventListener('click', () => openClaim(item.id)); actions.append(claim); }
    else { const reportMatch = document.createElement('button'); reportMatch.type = 'button'; reportMatch.textContent = 'I found a match ↗'; reportMatch.addEventListener('click', () => openClaim(item.id)); actions.append(reportMatch); }
    if (!backendReady || item.ownerId === authUserId) { const returnedButton = document.createElement('button'); returnedButton.type = 'button'; returnedButton.textContent = 'Mark returned ✓'; returnedButton.addEventListener('click', () => confirmReturn(item.id)); actions.append(returnedButton); } body.append(actions); card.append(photo, body); return card;
  }
  function iconFor(category) { return ({ 'Bottles & lunch':'◒','Keys & cards':'⌘','Books & stationery':'▤','Electronics':'◉','Bags':'▱','Clothing':'◇','Sports':'◉','Accessories':'✦' })[category] || '✦'; }
  function openDialog(id) { const dialog = document.getElementById(id); if (!dialog.open) dialog.showModal(); }
  function closeDialog(id) { const dialog = document.getElementById(id); if (dialog.open) dialog.close(); }
  function openListing(type = 'lost') { selectedType = type; $('#listingType').value = type; $$('.type-switch button').forEach(button => button.classList.toggle('selected', button.dataset.type === type)); $('#formTitle').textContent = type === 'lost' ? 'Report a lost item' : 'Report a found item'; $('#formEyebrow').textContent = type === 'lost' ? 'I LOST SOMETHING' : 'I FOUND SOMETHING'; clearErrors($('#listingForm')); $('#itemDate').value = toLocalInput(new Date()); openDialog('listingDialog'); }
  function toLocalInput(date) { const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000); return d.toISOString().slice(0,16); }
  function clearErrors(form) { $$('.error', form).forEach(el => el.textContent = ''); $$('input,select,textarea', form).forEach(el => el.classList.remove('invalid')); }
  function setError(id, message) { const field = document.getElementById(id); field.classList.add('invalid'); const box = document.querySelector(`[data-error="${id}"]`); if (box) box.textContent = message; }
  async function submitListing(event) {
    event.preventDefault(); const form = event.currentTarget; clearErrors(form); let valid = true;
    if (connecting) { toast('Connecting to the shared board. Please try again in a moment.', true); return; }
    const name = $('#itemName').value.trim(), category = $('#itemCategory').value, location = $('#itemLocation').value.trim(), rawDate = $('#itemDate').value, description = $('#itemDescription').value.trim(), date = new Date(rawDate);
    for (const [id, value, message] of [['itemName',name,'Please enter an item name.'],['itemCategory',category,'Please choose a category.'],['itemLocation',location,'Please add a location.'],['itemDate',rawDate,'Please choose when it was lost or found.'],['itemDescription',description,'Please add a short description.']]) if (!value) { setError(id,message); valid = false; }
    if (rawDate && (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + 5 * 60000)) { setError('itemDate','Choose a valid date and time that is not in the future.'); valid = false; }
    if (!valid) { form.querySelector('.invalid')?.focus(); return; }
    const item = { id: crypto.randomUUID ? crypto.randomUUID() : `item-${Date.now()}-${Math.random()}`, type: selectedType, name, category, location, date: date.toISOString(), description, image: selectedImage, status: 'active', createdAt: new Date().toISOString(), ownerId: backendReady ? authUserId : localUserId, claims: [] };
    if (backendReady) {
      const payload = { listing_type: item.type, item_name: item.name, category: item.category, location: item.location, occurred_at: item.date, description: item.description, image_url: item.image, status: 'active', owner_id: authUserId };
      const { data, error } = await supabaseClient.from('findback_listings').insert(payload).select('*').single();
      if (error) { toast(`Shared listing was not saved: ${error.message}`, true); return; }
      listings = [mapListing(data), ...listings];
    } else {
      const next = [item, ...listings]; if (!store.saveListings(next)) return; listings = next;
    }
    closeDialog('listingDialog'); form.reset(); selectedImage = null; $('#imagePreview').hidden = true; $('#uploadText').innerHTML = 'Add a photo <small>JPG, PNG or WebP · up to 2 MB</small>'; render(); toast(backendReady ? 'Listing shared with the community.' : 'Listing saved in local demo mode on this device.'); $('#board').scrollIntoView({ behavior: 'smooth' });
  }
  async function resizeImage(file) {
    if (!file) return null; if (!['image/jpeg','image/png','image/webp'].includes(file.type)) throw new Error('Choose a JPG, PNG or WebP image.'); if (file.size > 2 * 1024 * 1024) throw new Error('Photo must be 2 MB or smaller.');
    const url = URL.createObjectURL(file);
    try { const img = new Image(); img.src = url; await img.decode(); const scale = Math.min(1, 1000 / Math.max(img.width, img.height)); const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(img.width * scale)); canvas.height = Math.max(1, Math.round(img.height * scale)); canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height); return canvas.toDataURL('image/jpeg', .78); } finally { URL.revokeObjectURL(url); }
  }
  function openClaim(id) { const item = listings.find(entry => entry.id === id && entry.status === 'active'); if (!item) return toast('That listing is no longer available.', true); pendingClaimId = id; $('#claimItem').innerHTML = `<b>${escapeText(item.name)}</b><span>${escapeText(item.category)} · ${escapeText(item.location)}</span>`; $('#claimForm').reset(); clearErrors($('#claimForm')); openDialog('claimDialog'); }
  async function submitClaim(event) { event.preventDefault(); clearErrors(event.currentTarget); const name = $('#claimName').value.trim(), message = $('#claimMessage').value.trim(); let valid = true; if (name.length < 2) { setError('claimName','Please enter at least 2 characters.'); valid = false; } if (message.length < 12) { setError('claimMessage','Add at least 12 characters to help verify the item.'); valid = false; } if (!valid) return;
    if (connecting) return toast('Connecting to the shared board. Please try again in a moment.', true);
    const item = listings.find(entry => entry.id === pendingClaimId && entry.status === 'active'); if (!item) return toast('That listing is no longer available.', true);
    if (backendReady) { const { data, error } = await supabaseClient.from('findback_claims').insert({ listing_id: item.id, claimant_id: authUserId, claimant_name: name, message, status: 'new' }).select('*').single(); if (error) return toast(`Claim was not sent: ${error.message}`, true); remoteClaims = [mapClaim(data), ...remoteClaims]; attachClaims(); closeDialog('claimDialog'); render(); toast('Claim sent privately to the listing owner.'); return; }
    item.claims.push({ id: crypto.randomUUID ? crypto.randomUUID() : `claim-${Date.now()}`, claimantId: localUserId, name, message, createdAt: new Date().toISOString(), status: 'new' }); if (!store.saveListings(listings)) return; closeDialog('claimDialog'); render(); toast('Claim saved in local demo mode on this device.'); }
  async function openInbox() {
    const root = $('#inboxContent'); root.replaceChildren(); openDialog('inboxDialog');
    $('#inboxEyebrow').textContent = backendReady ? 'SHARED PRIVATE INBOX' : 'LOCAL DEMO · THIS DEVICE';
    $('#inboxDescription').textContent = backendReady ? 'Review claims on your listings and messages you have sent.' : 'Review claim messages saved in this browser only.';
    $('#inboxPrivacy').textContent = backendReady ? '🔒 Only the claimant and listing owner can see a claim message.' : '🔒 Local demo only: claims are not sent to other devices.';
    if (connecting) { const empty = document.createElement('div'); empty.className = 'inbox-empty'; empty.textContent = 'Connecting to the shared claim inbox…'; root.append(empty); return; }
    if (backendReady && !(await loadSharedClaims(true))) { const empty = document.createElement('div'); empty.className = 'inbox-empty'; empty.textContent = 'Claims could not be loaded. Please try again shortly.'; root.replaceChildren(empty); return; }
    const entries = backendReady
      ? remoteClaims.map(claim => ({ item: listings.find(listing => listing.id === claim.listingId), claim, role: claim.claimantId === authUserId ? 'claimant' : 'owner' })).filter(entry => entry.item)
      : listings.flatMap(listing => listing.claims.map(claim => ({ item: listing, claim, role: 'owner' })));
    entries.sort((a,b) => new Date(b.claim.createdAt) - new Date(a.claim.createdAt));
    if (!entries.length) { const empty = document.createElement('div'); empty.className = 'inbox-empty'; empty.textContent = 'No claim messages yet. They’ll appear here when someone leaves one for a listing.'; root.append(empty); }
    else for (const entry of entries) root.append(makeClaimEntry(entry));
  }
  function makeClaimEntry({item,claim,role}) { const box = document.createElement('article'); box.className = 'claim-entry'; const top = document.createElement('div'); top.className = 'claim-entry-top'; const info = document.createElement('div'); const heading = document.createElement('h3'); heading.textContent = item.name; const meta = document.createElement('small'); meta.textContent = `${role === 'claimant' ? `You (${claim.name}) sent this claim` : claim.name} · ${item.location}`; info.append(heading,meta); const time = document.createElement('time'); time.textContent = formatDate(claim.createdAt); top.append(info,time); const message = document.createElement('p'); message.textContent = claim.message; box.append(top,message); const status = document.createElement('small'); status.textContent = claim.status === 'new' ? 'New' : 'Reviewed'; box.append(status); if (role === 'owner' && claim.status === 'new') { const actions = document.createElement('div'); actions.className = 'claim-actions'; const done = document.createElement('button'); done.className = 'button button-light'; done.type = 'button'; done.textContent = 'Mark reviewed'; done.addEventListener('click', async () => { if (backendReady) { const { data, error } = await supabaseClient.from('findback_claims').update({ status: 'reviewed', reviewed_at: new Date().toISOString() }).eq('id', claim.id).select('id').maybeSingle(); if (error || !data) return toast(`Could not update claim${error ? `: ${error.message}` : '; only the listing owner can review it'}.`, true); await loadSharedClaims(); toast('Claim marked as reviewed.'); await openInbox(); render(); } else { claim.status = 'reviewed'; if (store.saveListings(listings)) { openInbox(); render(); toast('Claim marked as reviewed.'); } } }); actions.append(done); box.append(actions); } return box; }
  function confirmReturn(id) { const item = listings.find(entry => entry.id === id && entry.status === 'active'); if (!item) return toast('That listing is no longer active.', true); if (backendReady && item.ownerId !== authUserId) return toast('Only the person who posted this listing can mark it returned.', true); pendingReturnId = id; $('#confirmText').textContent = `“${item.name}” will be removed from the active board and saved in returned items.`; openDialog('confirmDialog'); }
  async function doReturn() {
    const index = listings.findIndex(item => item.id === pendingReturnId && item.status === 'active'); if (index < 0) { closeDialog('confirmDialog'); return toast('That listing is no longer active.', true); }
    const item = listings[index]; if (connecting) return toast('Connecting to the shared board. Please try again in a moment.', true);
    if (backendReady) {
      const { data, error } = await supabaseClient.from('findback_listings').update({ status: 'returned', updated_at: new Date().toISOString() }).eq('id', item.id).eq('owner_id', authUserId).select('id').maybeSingle();
      if (error || !data) return toast(`Could not mark this item returned${error ? `: ${error.message}` : ' because this browser is not its owner'}.`, true);
      item.status = 'returned'; item.returnedAt = new Date().toISOString(); returned = [item, ...returned]; closeDialog('confirmDialog'); render(); toast('Item marked returned on the shared board.'); return;
    }
    listings.splice(index,1); item.status = 'returned'; item.returnedAt = new Date().toISOString(); const nextReturned = [item,...returned]; if (!store.saveListings(listings)) { item.status = 'active'; listings.splice(index,0,item); return; } if (!store.saveReturned(nextReturned)) { item.status = 'active'; listings.splice(index,0,item); store.saveListings(listings); return; } returned = nextReturned; closeDialog('confirmDialog'); render(); toast('Item marked as returned in local demo mode.');
  }
  document.addEventListener('click', event => { const report = event.target.closest('[data-report]'); if (report) openListing(report.dataset.report); const close = event.target.closest('[data-close]'); if (close) closeDialog(close.dataset.close); });
  $$('.type-switch button').forEach(button => button.addEventListener('click', () => { selectedType = button.dataset.type; $('#listingType').value = selectedType; $$('.type-switch button').forEach(option => option.classList.toggle('selected', option === button)); $('#formTitle').textContent = selectedType === 'lost' ? 'Report a lost item' : 'Report a found item'; $('#formEyebrow').textContent = selectedType === 'lost' ? 'I LOST SOMETHING' : 'I FOUND SOMETHING'; }));
  $('#listingForm').addEventListener('submit', submitListing); $('#claimForm').addEventListener('submit', submitClaim); $('#confirmReturn').addEventListener('click', doReturn); $('#inboxButton').addEventListener('click', openInbox);
  $('#itemImage').addEventListener('change', async event => { const file = event.target.files?.[0]; if (!file) return; const err = $('[data-error="itemImage"]'); err.textContent = ''; try { selectedImage = await resizeImage(file); $('#imagePreview img').src = selectedImage; $('#imagePreview').hidden = false; $('#uploadText').textContent = file.name; } catch (error) { selectedImage = null; event.target.value = ''; err.textContent = error.message || 'Unable to read this photo.'; } });
  $('#removeImage').addEventListener('click', () => { selectedImage = null; $('#itemImage').value = ''; $('#imagePreview').hidden = true; $('#uploadText').innerHTML = 'Add a photo <small>JPG, PNG or WebP · up to 2 MB</small>'; });
  $('#searchInput').addEventListener('input', render); $('#typeFilter').addEventListener('change', render); $('#categoryFilter').addEventListener('change', render); $('#resetFilters').addEventListener('click', () => { $('#searchInput').value = ''; $('#typeFilter').value = 'all'; $('#categoryFilter').value = 'all'; render(); });
  document.addEventListener('keydown', event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#searchInput').focus(); } if (event.key === 'Escape') { for (const dialog of $$('dialog[open]')) dialog.close(); } });
  for (const dialog of $$('dialog')) dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  setMode('CONNECTING TO SHARED BOARD…'); render(); initializeBackend();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshSharedData(); });
})();
