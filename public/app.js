"use strict";
const $ = (id) => document.getElementById(id),
  root = $("root"),
  modal = $("modal");
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const icon = (k, n = 19) =>
  `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyphs[k] || ""}</svg>`;
const names = { chicken: "Chickens", duck: "Ducks", egg: "Eggs", feed: "Feed" },
  units = { chicken: "birds", duck: "birds", egg: "pcs", feed: "kg" };
const items = Object.keys(names),
  kinds = {
    add: "Stock in",
    remove: "Stock out",
    use: "Feed usage",
    waste: "Wastage",
  };
const sections = {
  overview: ["Overview", "layout-dashboard"],
  inventory: ["Inventory", "boxes"],
  log: ["Activity log", "notebook-pen"],
  usage: ["Usage & wastage", "wheat"],
  reports: ["Reports", "chart-no-axes-combined"],
  employees: ["Employees", "users-round"],
  settings: ["Farm settings", "settings"],
};
const fmt = (n) =>
  Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const shift = (d, k) =>
  new Date(Date.parse(d) + k * 86400000).toISOString().slice(0, 10);
const dateText = (d, mode = "short") =>
  new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "numeric",
    month: mode === "long" ? "long" : "short",
    ...(mode === "axis" ? {} : { year: "numeric" }),
  });
const clock = (t) =>
  new Date(t.slice(0, 19) + "+06:00").toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Dhaka",
  });
const demo = !!window.demoAPI;
const copyright =
  '<p style="text-align:center;font-size:12px;opacity:.7">© 2026 Soikot. All rights reserved.</p>';
let me,
  farm,
  today,
  day,
  page = "overview",
  days = 7,
  span = 7,
  rows = [],
  records = [],
  people = [],
  offset = 0,
  filter = "",
  kind = "",
  from = "",
  to = "",
  rev = 0,
  timeout,
  reportStart;
const admin = () => me.role === "admin";
const btn = (act, body, cls = "outline", attr = "") =>
  `<button type="button" class="${cls}" data-act="${act}" ${attr}>${body}</button>`;
const ib = (act, k, label) =>
  btn(act, icon(k), "plain", `title="${label}" aria-label="${label}"`);
const avatar = (name) =>
  `<span class="avatar">${esc(
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase(),
  )}</span>`;
const options = (obj, v) =>
  Object.entries(obj)
    .map(
      ([key, val]) =>
        `<option value="${key}" ${key === String(v) ? "selected" : ""}>${val}</option>`,
    )
    .join("");
const select = (id, obj, value, label) =>
  `<select id="${id}" name="${id}" aria-label="${label}">${options(obj, value)}</select>`;
const input = (label, name, type = "text", val = "", attr = "required") =>
  `<label>${label}<input type="${type}" name="${name}" id="${name}" value="${esc(val)}" ${attr}></label>`;
const password = (label = "Password", name = "password", required = true) =>
  input(
    label,
    name,
    "password",
    "",
    `minlength="10" maxlength="128" autocomplete="new-password" ${required ? "required" : ""}`,
  );
function toast(s) {
  $("toast").textContent = s;
  clearTimeout(timeout);
  timeout = setTimeout(() => ($("toast").textContent = ""), 3500);
}
async function api(path, data) {
  if (demo) return window.demoAPI(path, data);
  const response = await fetch(
    "/api/" + path,
    data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Khamar": "1" },
          body: JSON.stringify(data),
        }
      : { cache: "no-store" },
  );
  const value = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== "login") {
      login();
      throw Error("Please sign in.");
    }
    throw Error(
      value.detail || "Could not reach the farm database. Try again.",
    );
  }
  return value;
}
function brand() {
  return '<div class="brand"><img src="/mark.svg" alt="">Khamar</div>';
}
function login() {
  rev++;
  me = null;
  modal.close();
  root.innerHTML = `<div class="signin"><form data-form="login" class="panel">${brand()}<h1>Welcome back</h1><p>Sign in to manage your poultry farm.</p>${input("Username", "username", "text", "", 'required autocomplete="username"')}${input("Password", "password", "password", "", 'required autocomplete="current-password"')}<div class="error" role="alert"></div><button class="primary">Sign in ${icon("arrow-right")}</button>${demo ? btn("switch", "Open demo dashboard") : ""}${copyright}</form></div>`;
}
async function init() {
  try {
    const context = await api("me");
    ({ person: me, today, farm } = context);
    day = today;
    page = "overview";
    offset = 0;
    filter = kind = "";
    days = span = 7;
    await load();
  } catch (e) {
    if (!document.querySelector(".signin")) {
      login();
      document.querySelector(".error").textContent = e.message;
    }
  }
}
const desc = (i, k) =>
  k === "add" && i === "egg"
    ? "Egg collection"
    : k === "waste"
      ? {
          chicken: "Chicken mortality",
          duck: "Duck mortality",
          egg: "Egg wastage",
          feed: "Feed wastage",
        }[i]
      : k === "use"
        ? "Feed consumption"
        : names[i] + (k === "add" ? " added" : " removed");
function calculate(result) {
  const balance = Object.fromEntries(items.map((i) => [i, 0])),
    daily = {};
  for (let d = result.start; d <= result.day; d = shift(d, 1))
    daily[d] = Object.fromEntries(
      items.map((i) => [i, { add: 0, remove: 0, use: 0, waste: 0 }]),
    );
  for (const { workday: d, item: i, kind: k, qty: q } of result.rows) {
    if (d) daily[d][i][k] += Number(q);
    else balance[i] += (k === "add" ? 1 : -1) * Math.round(q * 100);
  }
  return Object.entries(daily).map(([date, data]) => {
    for (const i of items) {
      const a = data[i];
      a.open = balance[i] / 100;
      a.net = Math.round((a.add - a.remove - a.use - a.waste) * 100) / 100;
      balance[i] += Math.round(a.net * 100);
      a.close = balance[i] / 100;
    }
    return { date, ...data };
  });
}
async function load() {
  const id = ++rev;
  const period = page === "reports" ? span : days;
  const params = new URLSearchParams({
    start: page === "log" ? from : day,
    end: page === "log" ? to : day,
    item: filter,
    kind,
    offset,
    limit: page === "log" ? 21 : 5,
  });
  try {
    const [data, entries, staff] = await Promise.all([
      api("summary?day=" + day + "&days=" + period),
      ["overview", "log"].includes(page) ? api("log?" + params) : [],
      page === "employees" ? api("staff") : [],
    ]);
    if (id !== rev) return;
    rows = calculate(data);
    records = entries;
    people = staff;
    render();
  } catch (e) {
    if (id === rev && me) {
      root.innerHTML = `<div class="loading">${esc(e.message)} ${btn("retry", "Retry")}</div>`;
    }
  }
}
function nav(keys) {
  return keys
    .map((k) =>
      btn(
        "nav:" + k,
        icon(sections[k][1], 20) + sections[k][0],
        "navlink " + (k === page ? "selected" : ""),
      ),
    )
    .join("");
}
function render() {
  const last = rows.at(-1),
    low = last.feed.close <= Number(farm.threshold);
  const title =
    page === "overview"
      ? admin()
        ? "Farm overview"
        : "Employee dashboard"
      : sections[page][0];
  const dateBtn = btn(
    "calendar",
    icon("calendar-days", 17) +
      (day === today ? "Today, " : "") +
      dateText(day) +
      icon("chevron-down", 15),
    "outline datebutton",
  );
  const add = btn("entry", icon("plus", 19) + "Add entry", "primary");
  const action =
    page === "employees"
      ? btn("employee", icon("plus") + "Add employee", "primary")
      : page === "settings"
        ? ""
        : page === "reports"
          ? btn("export", icon("download") + "Export CSV", "primary")
          : (page === "log" ? "" : dateBtn) + add;
  root.innerHTML = `<div class="shell"><div class="veil" data-act="menu"></div><aside>${brand()}
 <nav><small>Workspace</small>${nav(["overview", "inventory", "log", "usage"])}
 <small>Management</small>${nav(admin() ? ["reports", "employees", "settings"] : ["reports"])}</nav>
 <div class="spacer"></div><div class="scene"></div>
 ${btn("help", icon("circle-help") + "Help & guide", "navlink help")}</aside>
 <div class="body"><header><div class="flex">${ib("menu", "panel-left", "Toggle navigation")}<span class="sep"></span><span class="farmname">${esc(farm.name)}</span></div>
 <div class="flex tools">${demo ? btn("switch", (admin() ? "Admin demo" : "Employee demo") + icon("chevrons-up-down", 14), "demo") : ""}
 ${btn("alerts", icon("bell", 21) + (low ? "<i></i>" : ""), "plain bell", 'aria-label="Notifications"')}<span class="sep"></span>
 ${btn("profile", avatar(me.name) + `<span class="who">${esc(me.name)}<em>${admin() ? "Administrator" : "Employee"}</em></span>` + icon("chevron-down", 16), "profile")}</div></header>
 <main><div class="title"><div><h1>${title}</h1>${page === "overview" ? `<p>${admin() ? "Monitor your farm’s inventory and daily activities." : "Record daily activities and check stock levels."}</p>` : ""}</div><div class="actions">${action}</div></div>
 ${page === "overview" ? overview(last) : page === "inventory" ? cards(last) + stockTable(last) : page === "log" ? logPage() : page === "usage" ? usage() : page === "reports" ? reports() : page === "employees" ? employees() : settings()}
 ${copyright}</main></div></div>`;
  localChart();
}
function cards(last) {
  return (
    '<div class="cards">' +
    items
      .map((i) => {
        const a = last[i],
          num = a.net;
        return `<button class="panel stat ${i}" data-act="detail:${i}"><span>${i === "feed" ? "Feed stock" : names[i]}</span>
 <strong>${fmt(a.close)} <small>${units[i]}</small></strong>
 <span class="delta"><b class="${num > 0 ? "up" : num < 0 ? "down" : "same"}">${num ? icon(num > 0 ? "arrow-up-right" : "arrow-down-right", 14) : ""}${(num > 0 ? "+" : "") + fmt(num)}${i === "feed" ? " kg" : ""}</b> ${day === today ? "today" : "net"}</span>
 <img alt="" src="/${i}.svg"></button>`;
      })
      .join("") +
    "</div>"
  );
}
function quickActions() {
  return (
    '<div class="quick">' +
    [
      ["egg", "Egg collection", "egg:add"],
      ["wheat", "Use feed", "feed:use"],
      ["package-plus", "Stock in", "chicken:add"],
      ["package-minus", "Stock out", "egg:remove"],
      ["triangle-alert", "Record loss", "feed:waste"],
    ]
      .map(([ico, label, act]) => btn("entry:" + act, icon(ico, 18) + label))
      .join("") +
    "</div>"
  );
}
function overview(a) {
  return (
    (admin() ? "" : quickActions()) +
    cards(a) +
    `<div class="pair">${chart()}<section class="panel summary"><h2>Daily summary</h2>
 ${[
   ["egg", "Eggs collected", a.egg.add, "pcs", "gold", "egg:add"],
   ["wheat", "Feed consumed", a.feed.use, "kg", "mint", "feed:use"],
   ["triangle-alert", "Feed wasted", a.feed.waste, "kg", "peach", "feed:waste"],
   [
     "feather",
     "Bird losses",
     a.duck.waste + a.chicken.waste,
     "birds",
     "pink",
     "birds:waste",
   ],
 ]
   .map(([ico, label, num, unit, col, target]) =>
     btn(
       "list:" + target,
       `<span class="tile ${col}">${icon(ico, 20)}</span>${label}<strong>${fmt(num)} <small>${unit}</small></strong>`,
       "summaryrow",
     ),
   )
   .join("")}
 </section></div><section class="panel"><div class="paneltitle"><h2>Recent activity</h2>${btn("nav:log", "View all " + icon("arrow-right", 16), "link")}</div>${table(true)}</section>`
  );
}
function chart() {
  return `<section class="panel chart"><div class="paneltitle"><h2>Feed overview</h2>${select("days", { 7: "Last 7 days", 14: "Last 14 days", 30: "Last 30 days" }, days, "Chart range")}</div>
 <div class="legend"><span>Consumption (kg)</span><span>Wastage (kg)</span></div><div id="plot"></div></section>`;
}
let observer;
function localChart() {
  observer?.disconnect();
  if (!$("plot")) return;
  const plot = $("plot");
  observer = new ResizeObserver(() => {
    const w = plot.clientWidth,
      h = plot.clientHeight;
    if (w < 80) return;
    const max = Math.max(...rows.flatMap((r) => [r.feed.use, r.feed.waste]), 1);
    const step = Math.pow(10, Math.floor(Math.log10(max / 4)));
    const gap = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
      .map((x) => x * step)
      .find((n) => n * 4 >= max);
    const left = Math.max(34, fmt(gap * 4).length * 8 + 9),
      x = (i) => left + (i * (w - left - 23)) / (rows.length - 1),
      y = (n) => h - 32 - (n / (gap * 4)) * (h - 48);
    let svg = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" role="img" aria-label="Daily feed use and waste in kilograms"><defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#4bb887" stop-opacity=".31"/><stop offset="1" stop-color="#8ddab5" stop-opacity=".035"/></linearGradient></defs>`;
    for (let i = 0; i <= 4; i++)
      svg += `<path d="M${left} ${y(i * gap)}H${w - 23}" stroke="#e2e7e3" stroke-dasharray="4 4"/><text x="${left - 12}" y="${y(i * gap) + 4}" text-anchor="end">${fmt(i * gap)}</text>`;
    for (const key of ["use", "waste"]) {
      const color = key === "use" ? "#16865a" : "#f09a36";
      let line = "",
        dots = "";
      rows.forEach((r, i) => {
        const cx = x(i),
          cy = y(r.feed[key]),
          dx = (x(1) - x(0)) * 0.38;
        line += i
          ? ` C${x(i - 1) + dx} ${y(rows[i - 1].feed[key])} ${cx - dx} ${cy} ${cx} ${cy}`
          : `M${cx} ${cy}`;
        dots += `<circle cx="${cx}" cy="${cy}" r="${days === 7 ? 3.7 : 2.4}" fill="white" stroke="${color}" stroke-width="2"/>`;
      });
      if (key === "use")
        svg += `<path d="${line}L${w - 23} ${y(0)}H${left}Z" fill="url(#shade)"/>`;
      svg +=
        `<path d="${line}" fill="none" stroke="${color}" stroke-width="${key === "use" ? 2.8 : 2.3}" />` +
        dots;
    }
    const labels = Math.min(
      rows.length,
      Math.max(3, Math.floor((w - left) / 60)),
      7,
    );
    for (let i = 0; i < labels; i++) {
      const j = Math.round((i * (rows.length - 1)) / (labels - 1));
      svg += `<text x="${x(j)}" y="${h - 6}" text-anchor="middle">${dateText(rows[j].date, "axis")}</text>`;
    }
    plot.innerHTML = svg + '</svg><div class="tip" hidden></div>';
    plot.onpointermove = (e) => {
      const j = Math.max(
        0,
        Math.min(
          rows.length - 1,
          Math.round(
            (e.clientX - plot.getBoundingClientRect().left - left) /
              (x(1) - left),
          ),
        ),
      );
      const t = plot.lastChild;
      t.hidden = false;
      t.style.left = Math.max(0, Math.min(w - 158, x(j) - 70)) + "px";
      t.innerHTML =
        dateText(rows[j].date) +
        "<br>Used " +
        fmt(rows[j].feed.use) +
        " kg<br>Wasted " +
        fmt(rows[j].feed.waste) +
        " kg";
    };
    plot.onpointerleave = () => (plot.lastChild.hidden = true);
  });
  observer.observe(plot);
}
const grid = (headers, body) =>
  `<div class="scroll"><table><thead><tr>${headers.map((h) => "<th>" + h + "</th>").join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
const empty = (s) =>
  `<div class="empty">${icon("clipboard-list", 29)}${s}</div>`;
const qty = (n, i) => fmt(n) + " " + units[i];
function table(short = false) {
  if (!records.length) return empty("No entries for this selection.");
  return grid(
    [
      "Activity",
      "Category",
      "Quantity",
      "Recorded by",
      short ? "Time" : "Date / time",
      "",
    ],
    records
      .slice(0, short ? 5 : 20)
      .map(
        (r) =>
          `<tr class="clickable ${r.voided ? "voided" : ""}" data-act="record:${r.id}"><td><span class="tag ${r.voided ? "" : r.kind}">${r.voided ? "Voided" : kinds[r.kind]}</span></td><td><span class="flex"><img class="mini" src="/${r.item}.svg" alt="">${names[r.item]}</span></td><td><b class="${r.kind === "add" ? "positive" : ""}">${r.kind === "add" ? "+" : "−"}${qty(r.quantity, r.item)}</b></td><td><span class="flex">${avatar(r.author)}${esc(r.author)}</span></td><td>${short ? "" : dateText(r.day) + " · "}${clock(r.recorded)}</td><td>${ib("record:" + r.id, "chevron-right", "Entry details")}</td></tr>`,
      )
      .join(""),
  );
}
function logPage() {
  return `<section class="panel"><div class="filters">${input("From", "from", "date", from, `required max="${today}"`)}${input("To", "to", "date", to, `required max="${today}"`)}<label>Category${select("filter", { "": "All categories", birds: "All birds", ...names }, filter, "Category")}</label><label>Activity${select("kind", { "": "All activities", ...kinds }, kind, "Activity")}</label>${btn("clear", "Reset")}</div>
 ${table()}<div class="pager">${btn("previous", "Previous", "outline", offset ? "" : "disabled")} Page ${offset / 20 + 1} ${btn("next", "Next", "outline", records.length > 20 ? "" : "disabled")}</div></section>`;
}
const heads = [
  "Category",
  "Opening",
  "Stock in",
  "Stock out",
  "Consumed",
  "Wastage",
  "Closing",
];
const values = (i, a) => [
  names[i] + " (" + units[i] + ")",
  a.open,
  a.add,
  a.remove,
  i === "feed" ? a.use : "—",
  a.waste,
  a.close,
];
function stockTable(data, title = "Daily stock movements") {
  return `<section class="panel"><div class="paneltitle"><h2>${title}</h2></div>${grid(
    heads,
    items
      .map(
        (i) =>
          "<tr>" +
          values(i, data[i])
            .map((v, j) => "<td>" + (j && v !== "—" ? fmt(v) : v) + "</td>")
            .join("") +
          "</tr>",
      )
      .join(""),
  )}</section>`;
}
function usage() {
  const a = rows.at(-1);
  return `<div class="pair">${chart()}<section class="panel summary"><h2>Daily wastage</h2>${items.map((i) => btn("list:" + i + ":waste", `<img class="mini" src="/${i}.svg" alt="">${names[i]}<strong>${qty(a[i].waste, i)}</strong>`, "summaryrow")).join("")}</section></div>${dailyTable()}`;
}
function dailyTable() {
  return `<section class="panel"><div class="paneltitle"><h2>Daily usage & losses</h2></div>${grid(
    [
      "Date",
      "Feed used (kg)",
      "Feed wasted (kg)",
      "Eggs wasted",
      "Chickens lost",
      "Ducks lost",
    ],
    [...rows]
      .reverse()
      .map(
        (r) =>
          `<tr><td>${dateText(r.date)}</td>${[r.feed.use, r.feed.waste, r.egg.waste, r.chicken.waste, r.duck.waste].map((n) => "<td>" + fmt(n) + "</td>").join("")}</tr>`,
      )
      .join(""),
  )}</section>`;
}
function reports() {
  const totals = {};
  for (const i of items) {
    totals[i] = { open: rows[0][i].open, close: rows.at(-1)[i].close };
    for (const k in kinds) totals[i][k] = rows.reduce((n, r) => n + r[i][k], 0);
  }
  return `<section class="panel filters">${input("From", "rstart", "date", rows[0].date, `max="${day}" required`)}${input("To", "rend", "date", day, `max="${today}" required`)}${btn("range", "Apply dates")}<p>Up to 366 days</p></section>${stockTable(totals, "Stock summary · " + dateText(rows[0].date) + " – " + dateText(day))}${dailyTable()}`;
}
function download() {
  const csv = [
    ["Date", ...heads],
    ...rows.flatMap((r) => items.map((i) => [r.date, ...values(i, r[i])])),
  ]
    .map((r) => r.join(","))
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }),
  );
  a.download = "khamar-" + rows[0].date + "-" + day + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
function employees() {
  return (
    '<section class="panel">' +
    (people.length
      ? grid(
          ["Employee", "Username", "Entries today", "Status", ""],
          people
            .map(
              (p) =>
                `<tr><td><div class="flex">${avatar(p.name)}${esc(p.name)}</div></td><td>${esc(p.username)}</td><td>${p.entries}</td><td><span class="tag ${p.active ? "add" : "waste"}">${p.active ? "Active" : "Inactive"}</span></td><td>${btn("employee:" + p.id, "Edit")}</td></tr>`,
            )
            .join(""),
        )
      : empty("Add your first employee to get started.")) +
    "</section>"
  );
}
function settings() {
  return `<form data-form="farm" class="panel formpanel">${input("Farm name", "name", "text", farm.name, 'required maxlength="70"')}${input("Low feed alert (kg)", "threshold", "number", farm.threshold, 'required min="0" step="0.01"')}<p>Daily totals reset at midnight in Asia/Dhaka. Stock carries forward.</p><div class="error" role="alert"></div><button class="primary">Save settings</button></form>`;
}
function popup(title, html, form = "", button = "Save") {
  modal.innerHTML =
    `<div class="modalhead"><h2>${title}</h2>${ib("close", "x", "Close")}</div>` +
    (form
      ? `<form data-form="${form}">${html}<div class="error" role="alert"></div><footer>${btn("close", "Cancel")}<button class="primary">${button}</button></footer></form>`
      : `<div class="info">${html}</div>`);
  if (!modal.open) modal.showModal();
}
function entry(i = "egg", k = "add") {
  const d = admin() ? (page === "log" ? to : day) : today;
  popup(
    "Add entry",
    `<label>Category${select("item", names, i, "Category")}</label><label>Activity<select name="kind" id="entrykind"></select></label><div class="fields"><label><span id="quant"></span><input type="number" name="quantity" id="quantity" required max="9999999999" placeholder="0"></label>${input("Date", "day", "date", d, `max="${today}" required ${admin() ? "" : "readonly"}`)}</div><label>Note (optional)<textarea name="note" maxlength="250" placeholder="Add a short remark"></textarea></label><input type="hidden" name="request_id" value="${crypto.randomUUID()}">`,
    "entries",
    "Save entry",
  );
  function sync() {
    const f = $("item").value === "feed",
      selected = $("entrykind").value || k;
    $("entrykind").innerHTML = options(
      f
        ? kinds
        : {
            add: "Stock in",
            remove: "Stock out",
            waste: ["duck", "chicken"].includes($("item").value)
              ? "Mortality"
              : "Wastage",
          },
      selected,
    );
    $("quant").textContent = "Quantity (" + units[$("item").value] + ")";
    $("quantity").step = $("quantity").min = f ? "0.01" : "1";
  }
  $("item").onchange = sync;
  sync();
}
function editEmployee(id) {
  const p = people.find((x) => x.id === +id);
  popup(
    p ? "Edit employee" : "Add employee",
    `${p ? '<input type="hidden" name="id" value="' + p.id + '">' : ""}${input("Full name", "name", "text", p?.name, 'maxlength="60" required')}${input("Username", "username", "text", p?.username, 'pattern="[a-zA-Z0-9._\\-]{3,40}" required autocomplete="off"')}${demo ? "<p>Account changes are temporary in the demo.</p>" : password(p ? "New password (leave blank to keep)" : "Password (10+ characters)", "password", !p)}<label>Status${select("active", { true: "Active", false: "Inactive" }, p?.active ?? true, "Status")}</label>`,
    "staff",
  );
}
function infoRow(k, v) {
  return '<div class="kv"><span>' + k + "</span><b>" + esc(v) + "</b></div>";
}
function detail(i) {
  const a = rows.at(-1)[i];
  popup(
    names[i] + " · " + dateText(day),
    heads
      .slice(1)
      .map((h, j) =>
        i !== "feed" && j === 3 ? "" : infoRow(h, qty(values(i, a)[j + 1], i)),
      )
      .join("") +
      "<footer>" +
      btn("list:" + i, "View activity") +
      btn("entry:" + i, "Add entry", "primary") +
      "</footer>",
  );
}
function record(id) {
  const r = records.find((x) => x.id === +id);
  popup(
    desc(r.item, r.kind),
    infoRow("Quantity", qty(r.quantity, r.item)) +
      infoRow("Stock date", dateText(r.day)) +
      infoRow(
        "Recorded",
        dateText(r.recorded.slice(0, 10)) + " · " + clock(r.recorded),
      ) +
      infoRow("Employee", r.author) +
      infoRow("Note", r.note || "—") +
      (r.voided
        ? infoRow("Voided by", r.voided) + infoRow("Reason", r.void_reason)
        : admin()
          ? "<footer>" +
            btn("void:" + id, "Void entry", "outline danger") +
            "</footer>"
          : ""),
  );
}
async function go(p) {
  modal.close();
  document.body.classList.remove("menu");
  window.scrollTo(0, 0);
  if (page === "reports" && p !== "reports") day = today;
  page = p;
  offset = 0;
  filter = kind = "";
  from = to = day;
  await load();
}
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const [act, v, k] = el.dataset.act.split(":");
  try {
    switch (act) {
      case "menu":
        document.body.classList.toggle(innerWidth <= 900 ? "menu" : "compact");
        break;
      case "nav":
        return go(v);
      case "close":
        modal.close();
        break;
      case "retry":
        return init();
      case "entry":
        entry(v, k);
        break;
      case "employee":
        editEmployee(v);
        break;
      case "detail":
        detail(v);
        break;
      case "record":
        record(v);
        break;
      case "void":
        popup(
          "Void entry",
          "<p>This reverses the stock change and keeps a record of the correction.</p>" +
            input("Reason", "reason", "text", "", 'required maxlength="180"'),
          "entries/" + v + "/void",
          "Void entry",
        );
        break;
      case "clear":
        day = today;
        return go("log");
      case "list":
        modal.close();
        offset = 0;
        from = to = day;
        filter = v;
        kind = k || "";
        page = "log";
        return load();
      case "previous":
        offset = Math.max(0, offset - 20);
        return load();
      case "next":
        offset += 20;
        return load();
      case "calendar":
        popup(
          "Select a date",
          input("Farm date", "chosen", "date", day, `required max="${today}"`) +
            btn("today", "Go to today", "link"),
          "calendar",
          "View day",
        );
        break;
      case "today":
        day = today;
        modal.close();
        return load();
      case "range": {
        const a = $("rstart").value,
          b = $("rend").value,
          n = (Date.parse(b) - Date.parse(a)) / 86400000 + 1;
        if (!a || !b || b > today || n < 1 || n > 366)
          return toast("Choose a range of 1–366 days ending by today.");
        span = n;
        day = b;
        return load();
      }
      case "export":
        if (
          $("rstart").value !== rows[0].date ||
          $("rend").value !== rows.at(-1).date
        )
          return toast("Apply the selected dates before exporting.");
        download();
        break;
      case "profile":
        popup(
          "My profile",
          infoRow("Name", me.name) +
            infoRow("Username", me.username) +
            infoRow("Role", admin() ? "Administrator" : "Employee") +
            "<footer>" +
            btn("password", "Change password") +
            btn(
              "logout",
              icon("log-out", 16) + (demo ? "Reset demo" : "Sign out"),
              "primary",
            ) +
            "</footer>",
        );
        break;
      case "password":
        if (demo)
          return popup(
            "Offline demo",
            "Password changes are available in the database-backed app.",
          );
        popup(
          "Change password",
          input("Current password", "current", "password") +
            password("New password (10+ characters)") +
            "<p>You will need to sign in again.</p>",
          "password",
          "Update password",
        );
        break;
      case "logout":
        if (demo) {
          location.reload();
          return;
        }
        await api("logout", {});
        login();
        break;
      case "alerts": {
        const n = rows.at(-1).feed.close;
        popup(
          "Notifications",
          infoRow("Stock date", dateText(day)) +
            "<p>" +
            (n <= farm.threshold
              ? "Low feed stock. " +
                qty(n, "feed") +
                " remaining at a threshold of " +
                qty(farm.threshold, "feed") +
                "."
              : "No low feed alert for this date.") +
            "</p><footer>" +
            btn("detail:feed", "View feed stock") +
            "</footer>",
        );
        break;
      }
      case "switch":
        window.swapRole();
        return init();
      case "help":
        popup(
          "Quick guide",
          `<p><b>Opening stock</b><br>Use Stock in for each starting balance and enter “Opening stock” in the note.</p><p><b>Daily log</b><br>Record eggs collected as Stock in, sales as Stock out, feed eaten as Feed usage and losses as Wastage or Mortality. Enter each quantity once.</p><p><b>Corrections</b><br>An admin can open an activity, void it with a reason and enter its replacement. Bangladesh dates apply.</p>${demo ? "<p>Demo data is fictional and resets on reload. Use the demo button to switch roles.</p>" : ""}`,
        );
        break;
    }
  } catch (err) {
    toast(err.message);
  }
});
document.addEventListener("change", (e) => {
  const { id, value } = e.target;
  if (id === "days") {
    days = +value;
    return load();
  }
  if (page === "log" && ["filter", "kind", "from", "to"].includes(id)) {
    if (
      !$("from").value ||
      !$("to").value ||
      $("from").value > $("to").value ||
      $("to").value > today
    )
      return toast("Check the date range.");
    from = $("from").value;
    to = $("to").value;
    filter = $("filter").value;
    kind = $("kind").value;
    offset = 0;
    load();
  }
});
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target,
    p = f.dataset.form,
    data = Object.fromEntries(new FormData(f)),
    button = f.querySelector("button:not([type=button])");
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (p === "calendar") {
      day = data.chosen;
      modal.close();
      return load();
    }
    if (p === "staff") {
      data.active = data.active === "true";
      if (!data.password) delete data.password;
    }
    await api(p, data);
    modal.close();
    if (p === "login") return init();
    if (p === "password") {
      login();
      return toast("Password updated. Sign in again.");
    }
    if (p === "farm") farm = data;
    if (p === "entries") {
      day = data.day;
      offset = 0;
      filter = kind = "";
      from = to = day;
    }
    await load();
    toast(p === "entries" ? "Entry saved" : "Changes saved");
  } catch (err) {
    f.querySelector(".error").textContent = err.message;
  } finally {
    button.disabled = false;
  }
});
function checkDate() {
  if (demo || !me || modal.open) return;
  const now = new Date(Date.now() + 21600000).toISOString().slice(0, 10);
  if (now !== today) {
    api("me")
      .then((context) => {
        if (day === today && page !== "reports") day = context.today;
        today = context.today;
        if (["overview", "inventory", "usage"].includes(page)) load();
      })
      .catch((e) => toast(e.message));
  } else if (["overview", "inventory", "usage"].includes(page)) load();
}
window.addEventListener("focus", checkDate);
setInterval(() => {
  if (!document.hidden) checkDate();
}, 60000);
init();
