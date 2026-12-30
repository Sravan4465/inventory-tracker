/* Shared inventory in a Google Sheet. Needs a second script file holding mobile/core.js (the stock rules).
   Setup steps are in README.md. */
const TABS = {
  items:     ['item_code', 'name', 'category', 'added_by', 'added_at', 'request_id'],
  purchases: ['id', 'item_code', 'date_of_purchase', 'quantity', 'purchased_price', 'added_by', 'added_at', 'request_id'],
  sales:     ['id', 'item_code', 'date_of_sold', 'quantity_sold', 'sold_price', 'added_by', 'added_at', 'request_id'],
  users:     ['name', 'key', 'active'],
  deleted:   ['deleted_at', 'deleted_by', 'type', 'entry']
};
const NUMBERS = ['id', 'quantity', 'purchased_price', 'quantity_sold', 'sold_price'];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Inventory').addItem('Set up', 'setup').addItem('Add person', 'addPerson').addToUi();
}

/* Run once. Creates the tabs and your own key (see the users tab). */
function setup() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TABS).forEach(name => {
    const tab = book.getSheetByName(name) || book.insertSheet(name);
    if (tab.getLastRow() === 0) tab.appendRow(TABS[name]);
  });
  if (book.getSheetByName('users').getLastRow() === 1) newUser('Owner');
}

function addPerson() {
  const ui = SpreadsheetApp.getUi(), answer = ui.prompt('Name of the person');
  const name = answer.getResponseText().trim();
  if (answer.getSelectedButton() !== ui.Button.OK || !name) return;
  ui.alert('Key for ' + name + ' (also in the users tab):\n\n' + newUser(name));
}

function newUser(name) {
  const key = Utilities.getUuid();
  append('users', { name:name, key:key, active:'yes' });
  return key;
}

/* A leading apostrophe keeps text as text: no formulas, and dates and codes stay as typed. */
function append(name, row) {
  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name)
    .appendRow(TABS[name].map(h => typeof row[h] === 'string' ? "'" + row[h] : row[h]));
}

function rows(name) {
  const book = SpreadsheetApp.getActiveSpreadsheet(), zone = book.getSpreadsheetTimeZone();
  return book.getSheetByName(name).getDataRange().getValues().slice(1).map((values, i) => {
    const row = { sheetRow:i + 2 };
    TABS[name].forEach((h, c) => {
      const v = values[c];
      row[h] = v instanceof Date ? Utilities.formatDate(v, zone, 'yyyy-MM-dd') : NUMBERS.indexOf(h) >= 0 ? Number(v) : String(v);
    });
    return row;
  }).filter(r => r[TABS[name][0]] !== '' && r[TABS[name][0]] !== 0);
}

function load() {
  return { app:'inventory-tracker', version:1, items:rows('items'), purchases:rows('purchases'), sales:rows('sales') };
}

/* Ids are never reused, so a phone with an old list cannot delete a different entry. */
function nextId(count) {
  const props = PropertiesService.getScriptProperties(), last = Number(props.getProperty('lastId') || 0);
  props.setProperty('lastId', String(last + count));
  return last + 1;
}

function change(user, action, payload, requestId) {
  const data = load(), stamp = { added_by:user, added_at:new Date().toISOString(), request_id:String(requestId || '') };
  if (requestId && [data.items, data.purchases, data.sales].some(list => list.some(r => r.request_id === requestId))) return; // a retry
  if (action === 'addItem') {
    Core.addItem(data, payload);
    append('items', Object.assign(data.items[data.items.length - 1], stamp));
  } else if (action === 'addPurchase' || action === 'addSale') {
    const tab = action === 'addSale' ? 'sales' : 'purchases';
    Core[action](data, payload);
    append(tab, Object.assign(data[tab][data[tab].length - 1], stamp, { id:nextId(1) }));
  } else if (action === 'delete') {
    const kind = payload.kind, id = Number(payload.id);
    if (kind !== 'purchases' && kind !== 'sales') throw new Error('bad kind');
    const row = data[kind].filter(r => r.id === id)[0];
    if (!row) return; // someone else already deleted it
    Core.remove(data, kind, id);
    append('deleted', { deleted_at:stamp.added_at, deleted_by:user, type:kind, entry:JSON.stringify(row) });
    SpreadsheetApp.getActiveSpreadsheet().getSheetByName(kind).deleteRow(row.sheetRow);
  } else if (action === 'import') {
    if (data.items.length || data.purchases.length || data.sales.length) throw new Error('The shared sheet already has data');
    const backup = Core.parseBackup(payload);
    backup.items.forEach(r => append('items', Object.assign(r, stamp)));
    ['purchases', 'sales'].forEach(tab => backup[tab].forEach(r => append(tab, Object.assign(r, stamp, { id:nextId(1) }))));
  } else {
    throw new Error('Unknown request');
  }
}

function doPost(e) {
  const reply = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  const lock = LockService.getScriptLock();
  try {
    const req = JSON.parse(e.postData.contents);
    lock.waitLock(20000); // one change at a time, so two people cannot sell the same last unit
    const user = rows('users').filter(u => u.key && u.key === req.key && u.active.toLowerCase() !== 'no')[0];
    if (!user) return reply({ error:'This key is not allowed. Ask the sheet owner for a new one.', denied:true });
    if (req.action !== 'data') change(user.name, req.action, req.payload, req.requestId);
    SpreadsheetApp.flush();
    const data = load();
    [data.items, data.purchases, data.sales].forEach(list => list.forEach(r => { delete r.sheetRow; delete r.request_id; }));
    return reply({ name:user.name, data:data });
  } catch (err) {
    return reply({ error:err.message });
  } finally {
    lock.releaseLock();
  }
}
