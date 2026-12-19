"use strict";
/* ===================== BALANCE: cuánto llevo gastado desde que llegué y cómo voy contra la meta ===================== */
const DAY_MS = 86400000;
const dparse = s => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const sumC = L => L.reduce((s, e) => s + e.amountCents, 0);

function balData(now = new Date()) {
  const B = state.balance, today = fmtDate(now);
  const all = exps();
  const reimb = all.filter(e => e.kind === "reimb");
  const reimbTotal = sumC(reimb), reimbPaid = sumC(reimb.filter(e => e.reimbursedOn)), reimbPending = reimbTotal - reimbPaid;
  const gross = sumC(all), net = gross - reimbTotal;
  const kind = { fixed: sumC(all.filter(e => e.kind === "fixed")), envelope: sumC(all.filter(e => e.kind === "envelope")), fund: sumC(all.filter(e => e.kind === "fund")) };
  const pays = PAYMENTS.map(p => ({ p, cents: sumC(all.filter(e => e.paymentMethod === p.id)), n: all.filter(e => e.paymentMethod === p.id).length }));
  const nopay = all.filter(e => !e.paymentMethod);
  const owed = sumC(cardUnpaid());

  // mes a mes: lo que gasté (renta + sobres, sin viajes ni reembolsos) contra lo que tenía planeado
  const rentRec = state.budget.recurring.find(r => r.id === "rec-renta" && r.active);
  const rent = rentRec ? rentRec.amountCents : 100000;
  const first = all.length ? all.map(e => e.date.slice(0, 7)).sort()[0] : mkOf(now);
  const months = []; let mk = first < "2026-10" ? "2026-10" : first, guard = 0;
  const last = [mkOf(now), ...all.map(e => e.date.slice(0, 7))].sort().pop();
  while (mk <= last && guard++ < 40) {
    const m = state.budget.months[mk];
    const topes = ENVELOPES.reduce((s, e) => s + (m ? ((m.envelopes[e.id] || {}).topeCents || 0) : (TEMPLATE_NORMAL[e.id] || 0)), 0);
    const L = all.filter(e => e.date.slice(0, 7) === mk);
    months.push({ mk, spent: sumC(L.filter(e => e.kind === "envelope" || e.kind === "fixed")), plan: topes + rent, fund: sumC(L.filter(e => e.kind === "fund")), cur: mk === mkOf(now) });
    mk = nextMk(mk);
  }

  // contra la meta (solo si ya puso con cuánto llegó y al menos un cheque)
  const inc = B.incomes.slice().sort((a, b) => a.date.localeCompare(b.date));
  const incTotal = sumC(inc);
  const ready = B.startCents !== null && B.startCents !== undefined && inc.length > 0;
  const out = { today, gross, net, kind, pays, nopay: sumC(nopay), nopayN: nopay.length, owed, reimbTotal, reimbPaid, reimbPending, months, rent, inc, incTotal, ready, B };
  if (!ready) return out;
  out.expected = B.startCents + incTotal - net;                       // con todo pagado y los reembolsos de vuelta
  out.inAccounts = B.startCents + incTotal + reimbPaid - (gross - owed);   // lo que debería haber hoy en tus cuentas
  const dep = dparse(B.departure), nowD = dparse(today);
  const daysLeft = Math.max(0, Math.round((dep - nowD) / DAY_MS));
  const monthsLeft = daysLeft / 30.44;
  const sinceArr = Math.max(14, Math.round((nowD - dparse(B.arrival)) / DAY_MS));
  const burn = kind.envelope / (sinceArr / 30.44);                    // lo que gastas al mes en sobres (ritmo real)
  const futureRent = (() => { let n = 0, k = nextMk(mkOf(nowD)); while (dparse(k + "-01") <= dep && n < 24) { n++; k = nextMk(k); } return n * rent; })();
  const fundsLeft = Object.entries(state.budget.funds).reduce((t, [id, f]) => t + Math.max(0, (f.totalCents || 0) - fundSpent(id)), 0);
  const lastInc = inc[inc.length - 1], payDays = 28;
  const nextPays = Math.max(0, Math.floor((dep - dparse(lastInc.date)) / DAY_MS / payDays));
  // los primeros cheques van a la tarifa vieja y desde el cheque #raiseFrom a la nueva (ej. $24/h -> $30/h)
  const rateAt = i => i >= B.raiseFrom ? B.rateNew : B.rateOld;
  let futureInc = 0, atOld = 0, atNew = 0;
  for (let k = 1; k <= nextPays; k++) {
    const i = inc.length + k;
    futureInc += Math.round(lastInc.amountCents * rateAt(i) / rateAt(inc.length));
    if (i >= B.raiseFrom) atNew++; else atOld++;
  }
  out.daysLeft = daysLeft; out.monthsLeft = monthsLeft; out.burn = burn; out.futureRent = futureRent; out.fundsLeft = fundsLeft; out.futureInc = futureInc; out.nextPays = nextPays; out.atOld = atOld; out.atNew = atNew;
  out.projected = out.expected + futureInc - futureRent - fundsLeft - burn * monthsLeft;
  out.allowed = monthsLeft > 0 ? (out.expected + futureInc - futureRent - fundsLeft - B.goalCents) / monthsLeft : 0;   // cuánto puedes gastar al mes en sobres para llegar justo a la meta
  return out;
}

// todo lo que gasté en un mes: presupuesto + renta + fondos especiales (los reembolsables van aparte)
function monthAll(mk) {
  const L = exps().filter(e => inMonth(e, mk)), fundsBy = {};
  L.filter(e => e.kind === "fund").forEach(e => { fundsBy[e.targetId] = (fundsBy[e.targetId] || 0) + e.amountCents; });
  const env = sumC(L.filter(e => e.kind === "envelope")), fixed = sumC(L.filter(e => e.kind === "fixed")), fund = sumC(L.filter(e => e.kind === "fund")), reimb = sumC(L.filter(e => e.kind === "reimb"));
  return { env, fixed, fund, fundsBy, reimb, real: env + fixed + fund };
}
function monthAllCard(mk) {
  const M = monthAll(mk); if (!M.real && !M.reimb) return "";
  const rows = [["🛒", "Sobres del presupuesto", M.env], ["🔑", "Renta y fijos", M.fixed], ...Object.entries(M.fundsBy).map(([id, c]) => { const k = catOf("fund", id); return [k.emoji, "Fondo · " + k.short, c]; })].filter(r => r[2] > 0);
  return `<section class="card"><h3 class="display">Gasto real del mes</h3>
    <div class="headline"><span class="n display">${money(M.real)}</span><span class="of">todo junto</span></div>
    <p class="hint" style="margin:6px 0 12px">Presupuesto, renta y fondos especiales (viajes, regalos…).</p>
    <div class="list">${rows.map(r => `<div class="prog-row"><span>${r[0]} ${esc(r[1])}</span><b class="mono">${money(r[2])}</b></div>`).join("")}</div>
    ${M.reimb ? `<p class="hint" style="margin-top:10px">Aparte: ${money(M.reimb)} de reembolsables que te devuelven. No cuentan aquí.</p>` : ""}</section>`;
}

const pct = (a, b) => b > 0 ? Math.max(0, Math.min(100, a / b * 100)) : 0;

function viewBalance() {
  const D = balData(), B = D.B;
  const pay = D.pays.filter(x => x.cents > 0 || x.p.id === CARD);
  const maxPay = Math.max(1, ...pay.map(x => x.cents), D.nopay);
  const segs = [{ v: D.kind.fixed, color: "#A8B3C7", n: "Renta y fijos", e: "🔑" }, { v: D.kind.envelope, color: "#5CE0C8", n: "Día a día", e: "🛒" }, { v: D.kind.fund, color: "#F0A35E", n: "Viajes y únicos", e: "✈️" }, { v: D.reimbTotal, color: "#E8C26A", n: "Reembolsables", e: "↩️" }].filter(x => x.v > 0);
  const tot = segs.reduce((s, x) => s + x.v, 0);
  const donut = tot ? `<div class="donut-box"><svg class="donut" viewBox="0 0 120 120" role="img" aria-label="En qué se fue lo gastado"><g transform="rotate(-90 60 60)"><circle class="track" cx="60" cy="60" r="46"/>${arcsSVG(segs, tot, 46, 60, 60, .8)}</g>
      <text x="60" y="58" text-anchor="middle" font-size="15" font-weight="700" fill="var(--text)" font-family="Bricolage Grotesque, sans-serif">${moneyR(tot)}</text><text x="60" y="73" text-anchor="middle" font-size="8.5" fill="var(--text-3)">en total</text></svg>
      <div class="legend">${segs.map(x => `<div style="--c:${x.color}"><i></i><span>${x.e} ${x.n}</span><b class="mono">${moneyR(x.v)}</b></div>`).join("")}</div></div>` : `<div class="empty"><b>🧾</b>Aún no hay gastos.</div>`;

  const payRows = pay.map(x => `<div class="bvr-row" style="--c:${x.p.id === CARD ? "#7FB5FF" : x.p.id === "Efectivo" ? "#5BE16B" : "#5CE0C8"}"><div class="bvr-h"><b>${x.p.emoji} ${esc(x.p.short)}</b><span class="mono">${money(x.cents)}${D.gross ? ` · ${Math.round(x.cents / D.gross * 100)}%` : ""}</span></div><div class="bar"><i style="width:${pct(x.cents, maxPay)}%"></i></div>
      ${x.p.id === CARD ? `<p class="hint" style="margin-top:5px">${D.owed > 0 ? `Ya pagaste ${money(Math.max(0, x.cents - D.owed))} · te falta pagar <b style="color:var(--text)">${money(D.owed)}</b>` : "Toda la tarjeta está pagada ✓"}</p>` : ""}
      ${x.p.id === "Débito Chase" ? `<p class="hint" style="margin-top:5px">Sale directo de tu cuenta, no suma a la deuda de la tarjeta.</p>` : ""}</div>`).join("")
    + (D.nopay ? `<div class="bvr-row" style="--c:#888"><div class="bvr-h"><b>• Sin método</b><span class="mono">${money(D.nopay)} · ${D.nopayN} ${D.nopayN === 1 ? "gasto" : "gastos"}</span></div><div class="bar"><i style="width:${pct(D.nopay, maxPay)}%"></i></div><p class="hint" style="margin-top:5px">Como la renta. Si la pagas con Chase, ponle el método y se reparte bien.</p></div>` : "");

  const monthRows = D.months.map(m => {
    const over = m.spent > m.plan, w = pct(m.spent, Math.max(m.plan, m.spent));
    return `<div class="bvr-row" style="--c:${over ? "var(--over)" : "var(--ok)"}"><div class="bvr-h"><b>${MONTHS[+m.mk.slice(5) - 1]} ${m.cur ? "· en curso" : ""}</b><span class="mono">${moneyR(m.spent)} / ${moneyR(m.plan)}${over ? ` <i class="over-flag" style="font-style:normal">+${moneyR(m.spent - m.plan)}</i>` : ""}${m.fund ? ` · con fondos ${moneyR(m.spent + m.fund)}` : ""}</span></div><div class="bar"><i style="width:${w}%"></i></div></div>`;
  }).join("");

  let goal;
  if (!D.ready) {
    goal = `<section class="card"><h3 class="display">Contra tu meta</h3><p class="hint" style="margin:6px 0 12px">Para decirte cuánto deberías tener y si llegas a tu meta, necesito dos cosas: con cuánto llegaste y cuánto te ha llegado en cada cheque.</p><button class="btn" data-act="bal-open">Poner mis números</button></section>`;
  } else {
    const ok = D.projected >= B.goalCents, gap = Math.abs(D.projected - B.goalCents);
    goal = `<section class="card goalcard"><h3 class="display">Contra tu meta</h3>
      <div class="headline"><span class="n display">${money(D.expected)}</span><span class="of">deberías tener hoy, aprox.</span></div>
      <div class="bar lg" style="margin-top:12px"><i style="width:${pct(D.expected, B.goalCents)}%;background:var(--ok)"></i></div>
      <p class="hint" style="margin-top:8px">${Math.round(pct(D.expected, B.goalCents))}% de tu meta de ${money(B.goalCents)}</p>
      <div class="mini-stats" style="margin-top:12px">
        <div class="mini"><b class="mono">${money(D.inAccounts)}</b><span>en tus cuentas hoy (sin tarjeta por pagar ni reembolsos pendientes)</span></div>
        <div class="mini"><b class="mono">${money(D.projected)}</b><span>proyectado al ${dayShort(B.departure)}</span></div>
        <div class="mini"><b class="mono">${money(D.burn)}</b><span>gastas al mes en sobres (ritmo real)</span></div>
        <div class="mini"><b class="mono">${money(Math.max(0, D.allowed))}</b><span>puedes gastar al mes para llegar a la meta</span></div></div>
      <div class="insights"><div class="insight"><i>${ok ? "🎯" : "⚠️"}</i><span>${ok ? `Si sigues así llegas con ${money(gap)} de más sobre tu meta.` : `Si sigues así llegas con ${money(gap)} menos de tu meta${D.allowed > 0 ? `. Para llegar tendrías que bajar a ${money(D.allowed)} al mes en sobres` : ""}.`}</span></div>
        <div class="insight"><i>🧮</i><span>Supuestos: te faltan ${D.nextPays} cheques cada 4 semanas (${D.atOld} a $${(B.rateOld / 100).toFixed(0)}/h y ${D.atNew} a $${(B.rateNew / 100).toFixed(0)}/h, con las mismas horas que tu último cheque), renta de ${money(D.rent)} al mes (${money(D.futureRent)} hasta salir) y ${money(D.fundsLeft)} que te quedan en fondos de viaje.</span></div></div>
      <button class="btn ghost" style="margin-top:12px" data-act="bal-open">Editar mis números</button></section>`;
  }

  return `
  <header class="top"><p class="eyebrow">Desde que llegué</p><h1 class="h1 display">Balance</h1></header>
  <section class="card hero-bal">
    <div class="headline"><span class="n display">${money(D.gross)}</span><span class="of">gastados en total</span></div>
    <p class="hint" style="margin-top:8px">Incluye renta, viajes, todo.${D.reimbTotal ? ` Menos ${money(D.reimbTotal)} que te devuelven (${money(D.reimbPaid)} ya cobrados, ${money(D.reimbPending)} por cobrar) quedan <b style="color:var(--text)">${money(D.net)}</b> de gasto real.` : ""}</p>
    <div style="margin-top:14px">${donut}</div></section>
  <section class="card"><h3 class="display">Por dónde pagué</h3><div class="bvr">${payRows}</div></section>
  ${goal}
  <section class="card"><h3 class="display">Mes a mes</h3><p class="hint" style="margin:4px 0 12px">Renta + sobres contra lo que tenías planeado. Si hubo fondos (viajes, regalos), te muestro también el total con ellos.</p><div class="bvr">${monthRows}</div></section>`;
}

/* --- mis números --- */
let bdraft = null;
function balSheet() {
  const B = state.balance;
  const L = B.incomes.slice().sort((a, b) => b.date.localeCompare(a.date)).map(i => `<div class="row" style="margin-bottom:8px"><span class="row-b"><b>${money(i.amountCents)}</b><span>${dayShort(i.date)}${i.note ? " · " + esc(i.note) : ""}</span></span><button class="x" data-act="bal-inc-del" data-id="${i.id}" aria-label="Quitar cheque">✕</button></div>`).join("");
  openSheet(`
    <div class="sheet-h"><h3>Mis números</h3><button class="x" data-act="close-sheet" aria-label="Cerrar">✕</button></div>
    <p class="hint">Se guardan solo en tu teléfono y en tu Drive, como el resto de la app.</p>
    <label class="field"><span>Con cuánto llegué ($)</span><input class="inp mono" inputmode="decimal" placeholder="0.00" data-in="b-start" value="${B.startCents !== null && B.startCents !== undefined ? (B.startCents / 100).toFixed(2) : ""}"></label>
    <label class="field"><span>Meta de ahorro al salir ($)</span><input class="inp mono" inputmode="decimal" placeholder="18000" data-in="b-goal" value="${(B.goalCents / 100).toFixed(2)}"></label>
    <label class="field"><span>Fecha de salida</span><input class="inp mono" type="date" data-in="b-dep" value="${esc(B.departure)}"></label>
    <div class="btn-row"><label class="field" style="margin-top:14px"><span>$/h al inicio</span><input class="inp mono" inputmode="decimal" data-in="b-r1" value="${(B.rateOld / 100).toFixed(2)}"></label><label class="field" style="margin-top:14px"><span>$/h después</span><input class="inp mono" inputmode="decimal" data-in="b-r2" value="${(B.rateNew / 100).toFixed(2)}"></label><label class="field" style="margin-top:14px"><span>Desde cheque #</span><input class="inp mono" type="number" min="2" max="30" data-in="b-rf" value="${B.raiseFrom}"></label></div>
    <p class="lbl">Cheques recibidos (neto)</p>
    ${L || `<p class="hint" style="margin-bottom:10px">Todavía no hay ninguno.</p>`}
    <div class="btn-row" style="align-items:end"><label class="field" style="margin:0"><span>Monto ($)</span><input class="inp mono" inputmode="decimal" placeholder="0.00" data-in="b-ia" id="bIa"></label><label class="field" style="margin:0"><span>Fecha</span><input class="inp mono" type="date" data-in="b-id" id="bId" value="${todayKey()}"></label></div>
    <button class="btn ghost" style="margin-top:10px" data-act="bal-inc-add">＋ Agregar cheque</button>
    <button class="btn" style="margin-top:8px" data-act="bal-save">Listo</button>`);
}
const balDraftInit = () => { bdraft = { ia: "", id: todayKey() }; };
ACTIONS["bal-open"] = () => { balDraftInit(); balSheet(); };
INPUTS["b-start"] = t => { state.balance.startCents = t.value.trim() === "" ? null : (parseCents(t.value) ?? state.balance.startCents); save(); refresh(); };
INPUTS["b-goal"] = t => { const c = parseCents(t.value); if (c) { state.balance.goalCents = c; save(); refresh(); } };
INPUTS["b-dep"] = t => { if (/^\d{4}-\d{2}-\d{2}$/.test(t.value)) { state.balance.departure = t.value; save(); refresh(); } };
INPUTS["b-r1"] = t => { const c = parseCents(t.value); if (c) { state.balance.rateOld = c; save(); refresh(); } };
INPUTS["b-r2"] = t => { const c = parseCents(t.value); if (c) { state.balance.rateNew = c; save(); refresh(); } };
INPUTS["b-rf"] = t => { const n = parseInt(t.value, 10); if (n >= 2) { state.balance.raiseFrom = n; save(); refresh(); } };
INPUTS["b-ia"] = t => { bdraft.ia = t.value; };
INPUTS["b-id"] = t => { bdraft.id = t.value; };
ACTIONS["bal-inc-add"] = () => {
  const c = parseCents(bdraft.ia), d = bdraft.id;
  if (!c || !/^\d{4}-\d{2}-\d{2}$/.test(d)) { toast("Pon el monto y la fecha del cheque.", { tone: "warn" }); return; }
  state.balance.incomes.push({ id: uid(), date: d, amountCents: c, note: "" });
  save(); balDraftInit(); balSheet(); refresh();
};
ACTIONS["bal-inc-del"] = d => {
  const i = state.balance.incomes.findIndex(x => x.id === d.id); if (i < 0) return;
  const [r] = state.balance.incomes.splice(i, 1); save(); balSheet(); refresh();
  toast("Cheque quitado", { action: "Deshacer", fn: () => { state.balance.incomes.splice(Math.min(i, state.balance.incomes.length), 0, r); save(); refresh(); } });
};
ACTIONS["bal-save"] = () => { closeSheet(); refresh(); };
