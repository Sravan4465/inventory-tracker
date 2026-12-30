/* Inventory logic for the phone app. Mirrors app.py; no DOM or storage here. */
'use strict';
const Core = (() => {
  const empty = () => ({ app:'inventory-tracker', version:1, items:[], purchases:[], sales:[] });
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const ms = d => Date.parse(d + 'T00:00:00Z');
  const addDays = (d, n) => new Date(ms(d) + n * 864e5).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((ms(b) - ms(a)) / 864e5);
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  const validDate = d => typeof d === 'string' && DATE.test(d) && !isNaN(ms(d)) && addDays(d, 0) === d;
  const round = (v, n = 2) => Math.round(v * 10 ** n) / 10 ** n;
  const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);
  const byCode = (a, b) => a.item_code < b.item_code ? -1 : a.item_code > b.item_code ? 1 : 0;

  function range(q) {
    if (q.get('from') && q.get('to')) return [q.get('from'), q.get('to')];
    const t = today(), y = addDays(t, -1), first = t.slice(0, 8) + '01', lastEnd = addDays(first, -1);
    return ({ today:[t, t], yesterday:[y, y], last7:[addDays(t, -7), y], last30:[addDays(t, -30), y],
      this_month:[first, t], last_month:[lastEnd.slice(0, 8) + '01', lastEnd], last90:[addDays(t, -90), y],
      all:['2000-01-01', t] })[q.get('period') || 'last30'];
  }

  /* All movements in date order; purchases count before same-day sales. */
  function events(data, item) {
    const ev = [...data.purchases.map(p => ({ c:p.item_code, d:p.date_of_purchase, q:p.quantity, p:p.purchased_price, kind:0 })),
                ...data.sales.map(s => ({ c:s.item_code, d:s.date_of_sold, q:s.quantity_sold, p:s.sold_price, kind:1 }))];
    return ev.filter(e => !item || e.c === item).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : a.kind - b.kind);
  }

  /* Weighted-average cost ledger. */
  function ledger(data, item) {
    const qty = new Map(), avg = new Map(), sales = [];
    for (const e of events(data, item)) {
      const have = qty.get(e.c) || 0, cost = avg.get(e.c) || 0;
      if (e.kind === 0) {
        avg.set(e.c, have <= 0 ? e.p : (have * cost + e.q * e.p) / (have + e.q));
        qty.set(e.c, have + e.q);
      } else {
        qty.set(e.c, have - e.q);
        sales.push({ item_code:e.c, date:e.d, qty:e.q, revenue:e.q * e.p, cogs:e.q * cost });
      }
    }
    const value = new Map([...qty].map(([c, n]) => [c, n * (avg.get(c) || 0)]));
    return { sales, stock:qty, value };
  }

  function lowestStock(data, item, since) {
    let running = 0, lowest = Infinity;
    for (const e of events(data, item)) {
      running += e.kind ? -e.q : e.q;
      if (e.d >= since) lowest = Math.min(lowest, running);
    }
    return Math.min(lowest, running);
  }

  const items = data => {
    const { stock, value } = ledger(data);
    return [...data.items].sort(byCode).map(i => ({ ...i, stock:stock.get(i.item_code) || 0, stock_value:round(value.get(i.item_code) || 0) }));
  };

  function summary(data, q) {
    const [a, b] = range(q), item = q.get('item'), n = daysBetween(a, b) + 1;
    const pa = addDays(a, -n), pb = addDays(a, -1);
    const { sales, stock, value } = ledger(data, item);
    const agg = (lo, hi) => {
      const rs = sales.filter(s => lo <= s.date && s.date <= hi), revenue = sum(rs, s => s.revenue), cogs = sum(rs, s => s.cogs);
      return { units_sold:sum(rs, s => s.qty), revenue, cogs, profit:revenue - cogs, margin:revenue ? (revenue - cogs) / revenue : 0 };
    };
    const bought = data.purchases.filter(p => a <= p.date_of_purchase && p.date_of_purchase <= b && (!item || p.item_code === item));
    return { range:[a, b], prev_range:[pa, pb], previous:agg(pa, pb),
      current:{ ...agg(a, b), units_bought:sum(bought, p => p.quantity), purchase_spend:sum(bought, p => p.quantity * p.purchased_price),
        stock_units:sum([...stock.values()], v => v), stock_value:sum([...value.values()], v => v) } };
  }

  function timeseries(data, q) {
    const [a, b] = range(q), group = q.get('group') || 'day', item = q.get('item');
    const bucket = d => group === 'week' ? addDays(d, -((new Date(ms(d)).getUTCDay() + 6) % 7)) : group === 'month' ? d.slice(0, 8) + '01' : d;
    const out = new Map();
    const at = d => { const k = bucket(d); if (!out.has(k)) out.set(k, { revenue:0, cogs:0, units:0, purchases:0 }); return out.get(k); };
    for (const s of ledger(data, item).sales) if (a <= s.date && s.date <= b) {
      const o = at(s.date); o.revenue += s.revenue; o.cogs += s.cogs; o.units += s.qty;
    }
    for (const p of data.purchases) if (a <= p.date_of_purchase && p.date_of_purchase <= b && (!item || p.item_code === item))
      at(p.date_of_purchase).purchases += p.quantity * p.purchased_price;
    return [...out].sort(([x], [y]) => x < y ? -1 : 1).map(([k, o]) => ({ bucket:k, revenue:round(o.revenue), cogs:round(o.cogs),
      units:o.units, purchases:round(o.purchases), profit:round(o.revenue - o.cogs) }));
  }

  function itemStats(data, q) {
    const [a, b] = range(q), only = q.get('item'), { sales, stock, value } = ledger(data);
    const first = new Map();
    for (const e of events(data)) if (!first.has(e.c)) first.set(e.c, e.d);
    const t = today(), end = b < t ? b : t;
    return [...data.items].sort(byCode).filter(i => !only || i.item_code === only).map(i => {
      const c = i.item_code, rs = sales.filter(s => s.item_code === c && a <= s.date && s.date <= b);
      const units = sum(rs, s => s.qty), revenue = sum(rs, s => s.revenue), cogs = sum(rs, s => s.cogs);
      const start = first.has(c) && first.get(c) > a ? first.get(c) : a;
      const daily = units / Math.max(1, daysBetween(start, end) + 1);
      return { ...i, units_sold:units, revenue, cogs, profit:revenue - cogs, margin:revenue ? (revenue - cogs) / revenue : 0,
        units_bought:sum(data.purchases.filter(p => p.item_code === c && a <= p.date_of_purchase && p.date_of_purchase <= b), p => p.quantity),
        stock:stock.get(c) || 0, stock_value:value.get(c) || 0, days_cover:daily ? round((stock.get(c) || 0) / daily, 1) : null };
    });
  }

  function transactions(data, q) {
    const item = q.get('item');
    return [...data.purchases.map(p => ({ type:'purchase', id:p.id, item_code:p.item_code, date:p.date_of_purchase, qty:p.quantity, price:p.purchased_price, by:p.added_by })),
            ...data.sales.map(s => ({ type:'sale', id:s.id, item_code:s.item_code, date:s.date_of_sold, qty:s.quantity_sold, price:s.sold_price, by:s.added_by }))]
      .filter(r => !item || r.item_code === item)
      .sort((x, y) => x.date < y.date ? 1 : x.date > y.date ? -1 : y.id - x.id).slice(0, 200);
  }

  /* What to restock, from the last 30 full days (fewer for a newer item), whatever range is on screen. */
  function forecast(data, q) {
    const t = today(), end = addDays(t, -1), from = addDays(t, -30), only = q.get('item');
    const { sales, stock } = ledger(data), first = new Map();
    for (const e of events(data)) if (!first.has(e.c)) first.set(e.c, e.d);
    const rows = [];
    for (const { item_code:c, name } of data.items) {
      if (!first.has(c) || (only && c !== only)) continue;
      const start = first.get(c) > from ? first.get(c) : from, days = daysBetween(start, end) + 1;
      const sold = sum(sales.filter(s => s.item_code === c && s.date >= start && s.date <= end), s => s.qty);
      const rate = days > 0 ? sold / days : 0, have = stock.get(c) || 0;
      const left = have <= 0 ? 0 : rate ? Math.floor(have / rate) : null;
      rows.push({ item_code:c, name, stock:have, per_day:round(rate), days_left:left,
        runs_out:have > 0 && rate ? addDays(t, left) : null,
        reorder:Math.max(0, Math.ceil(rate * 30 - have - 1e-9)),
        status:have <= 0 ? 'out' : !rate ? (days >= 30 ? 'idle' : 'new') : left < 7 ? 'soon' : 'ok' });
    }
    const rank = { out:0, soon:1, ok:2, idle:3, new:4 };
    return rows.sort((a, b) => rank[a.status] - rank[b.status] || (a.days_left ?? 0) - (b.days_left ?? 0) || byCode(a, b));
  }

  /* ---- writes: change `data` in place, throw to reject ---- */
  const nextId = rows => rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  const text = v => String(v ?? '').trim();

  function addItem(data, j) {
    const item_code = text(j.item_code), name = text(j.name);
    if (!item_code || !name) throw new Error('Item code and name are required');
    if (data.items.some(i => i.item_code === item_code)) throw new Error(`Item ${item_code} already exists`);
    data.items.push({ item_code, name, category:text(j.category) || 'General' });
  }

  function movement(data, j) {
    const c = text(j.item_code), q = Number(j.quantity), p = Number(j.price);
    if (!data.items.some(i => i.item_code === c)) throw new Error('Unknown item code');
    if (!validDate(j.date)) throw new Error('A valid date is required');
    if (!Number.isInteger(q) || q <= 0 || text(j.price) === '' || !(p >= 0) || !isFinite(p)) throw new Error('quantity must be > 0 and price >= 0');
    return { c, d:j.date, q, p };
  }

  function addPurchase(data, j) {
    const { c, d, q, p } = movement(data, j);
    data.purchases.push({ id:nextId(data.purchases), item_code:c, date_of_purchase:d, quantity:q, purchased_price:p });
  }

  function addSale(data, j) {
    const { c, d, q, p } = movement(data, j);
    data.sales.push({ id:nextId(data.sales), item_code:c, date_of_sold:d, quantity_sold:q, sold_price:p });
    const low = lowestStock(data, c, d);
    if (low < 0) throw new Error(`Only ${Math.max(0, low + q)} units of ${c} available to sell on ${d}`);
  }

  function remove(data, kind, id) {
    if (kind !== 'purchases' && kind !== 'sales') throw new Error('bad kind');
    const i = data[kind].findIndex(r => r.id === id);
    if (i < 0) return;
    const [row] = data[kind].splice(i, 1);
    if (kind === 'purchases' && lowestStock(data, row.item_code, row.date_of_purchase) < 0)
      throw new Error('Some of these units are already sold. Delete those sales first.');
  }

  /* Check a backup file and copy only the known fields. */
  function parseBackup(raw) {
    const bad = () => { throw new Error('This is not an Inventory Tracker backup file'); };
    if (!raw || raw.app !== 'inventory-tracker' || raw.version !== 1 || ![raw.items, raw.purchases, raw.sales].every(Array.isArray)) bad();
    const data = empty();
    for (const i of raw.items) addItem(data, i || bad());
    const rows = (list, dateKey, qtyKey, priceKey) => list.map(r => {
      if (!r || !Number.isSafeInteger(r.id)) bad();
      const m = movement(data, { item_code:r.item_code, date:r[dateKey], quantity:r[qtyKey], price:r[priceKey] });
      return { id:r.id, item_code:m.c, [dateKey]:m.d, [qtyKey]:m.q, [priceKey]:m.p };
    });
    data.purchases = rows(raw.purchases, 'date_of_purchase', 'quantity', 'purchased_price');
    data.sales = rows(raw.sales, 'date_of_sold', 'quantity_sold', 'sold_price');
    return data;
  }

  return { empty, today, addDays, items, summary, timeseries, itemStats, transactions, forecast, addItem, addPurchase, addSale, remove, parseBackup };
})();
if (typeof module !== 'undefined') module.exports = Core;
