import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  GoogleAuthProvider, signInWithPopup
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, doc, setDoc, deleteDoc, onSnapshot, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

var $ = function (id) { return document.getElementById(id); };

/* ---------------- Online-only guard ---------------- */
function updateOnlineStatus() {
  $("offline").hidden = navigator.onLine;
}
window.addEventListener("online", updateOnlineStatus);
window.addEventListener("offline", updateOnlineStatus);
updateOnlineStatus();

/* ---------------- Expense tracker ---------------- */
var db = null;           // Firestore database
var uid = null;          // signed-in user id
var unsubscribe = null;  // stops the live listener on logout
var unsubSettings = null;
var expenses = [];

function expensesRef() { return collection(db, "users", uid, "expenses"); }
function cloudError(e) {
  return e && e.code === "permission-denied"
    ? "Not allowed to save. Check your Firestore rules."
    : "Could not reach the server. Check your internet and try again.";
}

function today() {
  var d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
function money(n) {
  return "KSh " + n.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function sum(arr) { return arr.reduce(function (t, e) { return t + e.amount; }, 0); }

var descEl = $("desc"), amountEl = $("amount"), dateEl = $("date"), catEl = $("cat"), errEl = $("err");

function buildRow(e) {
  var li = document.createElement("li");
  var info = document.createElement("div"); info.className = "info";
  var b = document.createElement("b"); b.textContent = e.desc;
  var sm = document.createElement("small"); sm.textContent = e.category + " \u2022 " + e.date;
  info.appendChild(b); info.appendChild(sm);
  var amt = document.createElement("span"); amt.className = "amt"; amt.textContent = money(e.amount);
  var del = document.createElement("button"); del.className = "del"; del.type = "button";
  del.textContent = "Delete"; del.setAttribute("aria-label", "Delete " + e.desc);
  del.addEventListener("click", async function () {
    try { await deleteDoc(doc(db, "users", uid, "expenses", String(e.id))); }
    catch (err) { errEl.textContent = cloudError(err); }
  });
  li.appendChild(info); li.appendChild(amt); li.appendChild(del);
  return li;
}

function render() {
  var t = today(), month = t.slice(0, 7);
  $("tToday").textContent = money(sum(expenses.filter(function (e) { return e.date === t; })));
  $("tMonth").textContent = money(sum(expenses.filter(function (e) { return e.date.slice(0, 7) === month; })));
  $("tAll").textContent = money(sum(expenses));

  var list = $("list");
  list.innerHTML = "";
  expenses.slice().sort(function (a, b) {
    return a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id;
  }).slice(0, 5).forEach(function (e) { list.appendChild(buildRow(e)); });
  $("empty").hidden = expenses.length > 0;
  $("clearBtn").hidden = expenses.length === 0;
  renderHistory();
  renderBudget();
}

/* ---------------- Dates ---------------- */
function pad(n) { return n < 10 ? "0" + n : "" + n; }
function fmt(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
function startOfWeek(d) { return addDays(d, -((d.getDay() + 6) % 7)); }   // weeks run Monday to Sunday
function inRange(s, a, b) { return s >= a && s <= b; }
function parseYMD(str) {
  var p = str.split("-");
  return new Date(+p[0], +p[1] - 1, +(p[2] || 1));
}
function monthLabel(ym) {
  return parseYMD(ym + "-01").toLocaleDateString("en-KE", { month: "long", year: "numeric" });
}
function dayLabel(d) {
  return parseYMD(d).toLocaleDateString("en-KE", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}
function plural(n) { return n + (n === 1 ? " expense" : " expenses"); }

/* ---------------- Budget and limits ---------------- */
var settings = { monthly: 0, weekly: 0 };

function spentInMonth(month) {
  return sum(expenses.filter(function (e) { return e.date.slice(0, 7) === month; }));
}
function spentInWeek(a, b) {
  return sum(expenses.filter(function (e) { return inRange(e.date, a, b); }));
}
function currentWeek() {
  var s = startOfWeek(parseYMD(today()));
  return [fmt(s), fmt(addDays(s, 6))];
}

function meter(prefix, spent, limit, word) {
  var spentEl = $(prefix + "Spent"), bar = $(prefix + "Bar"), note = $(prefix + "Note");
  if (!(limit > 0)) {
    spentEl.textContent = money(spent);
    bar.style.width = "0%"; bar.className = "";
    note.className = "sub";
    note.textContent = "No limit set. Open Set limits below.";
    return;
  }
  var pct = spent / limit * 100;
  var level = pct >= 100 ? "over" : pct >= 80 ? "warn" : "";
  spentEl.textContent = money(spent) + " of " + money(limit);
  bar.style.width = Math.min(100, pct) + "%";
  bar.className = level;
  note.className = "sub" + (level ? " " + level : "");
  note.textContent = pct >= 100
    ? "Over your " + word + " limit by " + money(spent - limit) + "."
    : money(limit - spent) + " left (" + Math.round(pct) + "% used)." + (level ? " You are close to your limit." : "");
}

function renderBudget() {
  var w = currentWeek();
  meter("m", spentInMonth(today().slice(0, 7)), settings.monthly, "monthly");
  meter("w", spentInWeek(w[0], w[1]), settings.weekly, "weekly");
}

function limitText(label, before, add, limit) {
  if (!(limit > 0)) return "";
  var after = before + add;
  if (after > limit) {
    return (before > limit ? "Still over your " : "This puts you over your ") + label + " limit by " + money(after - limit) + ".";
  }
  if (after >= limit * 0.8 && before < limit * 0.8) return "You have now used 80% of your " + label + " limit.";
  return "";
}
function limitWarning(exp) {
  var t = today(), w = currentWeek(), out = [];
  if (exp.date.slice(0, 7) === t.slice(0, 7)) out.push(limitText("monthly", spentInMonth(t.slice(0, 7)), exp.amount, settings.monthly));
  if (inRange(exp.date, w[0], w[1])) out.push(limitText("weekly", spentInWeek(w[0], w[1]), exp.amount, settings.weekly));
  return out.filter(Boolean).join(" ");
}

function applySettings(data) {
  settings = { monthly: +(data && data.monthly) || 0, weekly: +(data && data.weekly) || 0 };
  if (document.activeElement !== $("monthlyInput")) $("monthlyInput").value = settings.monthly || "";
  if (document.activeElement !== $("weeklyInput")) $("weeklyInput").value = settings.weekly || "";
  renderBudget();
}

async function saveLimits() {
  var note = $("limitMsg");
  var m = parseFloat($("monthlyInput").value) || 0;
  var w = parseFloat($("weeklyInput").value) || 0;
  if (m < 0 || w < 0) { note.className = "sub over"; note.textContent = "Limits cannot be negative."; return; }
  $("saveLimits").disabled = true;
  try {
    await setDoc(doc(db, "users", uid, "settings", "budget"), { monthly: m, weekly: w });
    note.className = "sub"; note.textContent = "Saved.";
  } catch (err) {
    note.className = "sub over"; note.textContent = cloudError(err);
  } finally {
    $("saveLimits").disabled = false;
  }
}

/* ---------------- History: past days, weeks and months ---------------- */
function newestFirst(obj) {
  return Object.keys(obj).sort().reverse().map(function (k) { return [k, obj[k]]; });
}
function fillList(ul, rows, makeRow, emptyText) {
  ul.innerHTML = "";
  if (!rows.length) {
    var li = document.createElement("li"); li.className = "muted"; li.textContent = emptyText;
    ul.appendChild(li);
    return;
  }
  rows.forEach(function (r) { ul.appendChild(makeRow(r)); });
}
function linkRow(label, amount, onClick) {
  var li = document.createElement("li");
  var btn = document.createElement("button"); btn.type = "button"; btn.className = "rowbtn";
  btn.textContent = label; btn.addEventListener("click", onClick);
  var amt = document.createElement("span"); amt.className = "amt"; amt.textContent = money(amount);
  li.appendChild(btn); li.appendChild(amt);
  return li;
}
function fillCats(ul, byCat, total, emptyText) {
  var cats = Object.keys(byCat).sort(function (a, b) { return byCat[b] - byCat[a]; })
    .map(function (k) { return [k, byCat[k]]; });
  fillList(ul, cats, function (r) {
    var li = document.createElement("li");
    var info = document.createElement("div"); info.className = "info";
    var b = document.createElement("b"); b.textContent = r[0];
    var pct = total > 0 ? Math.round(r[1] / total * 100) : 0;
    var bar = document.createElement("div"); bar.className = "bar";
    var fill = document.createElement("i"); fill.style.width = pct + "%";
    bar.appendChild(fill);
    info.appendChild(b); info.appendChild(bar);
    var amt = document.createElement("span"); amt.className = "amt";
    amt.textContent = money(r[1]) + " (" + pct + "%)";
    li.appendChild(info); li.appendChild(amt);
    return li;
  }, emptyText);
}
function showTab(which) {
  ["Month", "Week", "Day"].forEach(function (v) {
    var on = v.toLowerCase() === which;
    $("view" + v).hidden = !on;
    $("tab" + v).classList.toggle("active", on);
  });
}
function resetHistoryInputs() {
  $("histMonth").value = today().slice(0, 7);
  $("histDate").value = today();
}
function openDay(dateStr) {
  $("histDate").value = dateStr; showTab("day"); renderHistory();
}

var weekOffset = 0;   // 0 = this week, -1 = last week, ...

function renderWeek() {
  var ws = addDays(startOfWeek(parseYMD(today())), weekOffset * 7);
  var we = addDays(ws, 6);
  var a = fmt(ws), b = fmt(we);
  var inWeek = expenses.filter(function (e) { return inRange(e.date, a, b); });
  var total = sum(inWeek);
  $("weekLabel").textContent =
    ws.toLocaleDateString("en-KE", { day: "numeric", month: "short" }) + " \u2013 " +
    we.toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });
  $("weekNext").disabled = weekOffset >= 0;
  $("weekTotal").textContent = money(total);
  var note = weekOffset === 0 ? "This week" : weekOffset === -1 ? "Last week" : Math.abs(weekOffset) + " weeks ago";
  $("weekCount").textContent = note + " \u2022 " + plural(inWeek.length);

  var days = [];
  for (var i = 0; i < 7; i++) {
    var ds = fmt(addDays(ws, i));
    days.push([ds, sum(inWeek.filter(function (e) { return e.date === ds; }))]);
  }
  fillList($("weekDays"), days, function (r) {
    return linkRow(dayLabel(r[0]), r[1], function () { openDay(r[0]); });
  }, "");
  var byCat = {};
  inWeek.forEach(function (e) { byCat[e.category] = (byCat[e.category] || 0) + e.amount; });
  fillCats($("weekCats"), byCat, total, "No expenses this week.");
}

function renderHistory() {
  var month = $("histMonth").value || today().slice(0, 7);
  var inMonth = expenses.filter(function (e) { return e.date.slice(0, 7) === month; });
  var total = sum(inMonth);
  $("monthTotal").textContent = money(total);
  $("monthCount").textContent = monthLabel(month) + " \u2022 " + plural(inMonth.length);

  var byCat = {}, byDay = {}, byMonth = {};
  inMonth.forEach(function (e) {
    byCat[e.category] = (byCat[e.category] || 0) + e.amount;
    byDay[e.date] = (byDay[e.date] || 0) + e.amount;
  });
  expenses.forEach(function (e) {
    var m = e.date.slice(0, 7);
    byMonth[m] = (byMonth[m] || 0) + e.amount;
  });

  fillCats($("catList"), byCat, total, "No expenses this month.");
  fillList($("dayTotals"), newestFirst(byDay), function (r) {
    return linkRow(dayLabel(r[0]), r[1], function () { openDay(r[0]); });
  }, "No expenses this month.");
  fillList($("monthsList"), newestFirst(byMonth), function (r) {
    return linkRow(monthLabel(r[0]), r[1], function () {
      $("histMonth").value = r[0]; renderHistory();
    });
  }, "No expenses yet.");

  var d = $("histDate").value || today();
  var inDay = expenses.filter(function (e) { return e.date === d; })
    .sort(function (a, b) { return b.id - a.id; });
  $("dayTotal").textContent = money(sum(inDay));
  $("dayCount").textContent = dayLabel(d) + " \u2022 " + plural(inDay.length);
  fillList($("dayList"), inDay, buildRow, "No expenses on this day.");

  renderWeek();
}

/* ---------------- Export ---------------- */
function buildCSV() {
  var Q = String.fromCharCode(34);
  var rows = [["Date", "Description", "Category", "Amount (KSh)"]].concat(
    expenses.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id; })
      .map(function (e) { return [e.date, e.desc, e.category, e.amount]; })
  );
  return rows.map(function (r) {
    return r.map(function (v) {
      v = String(v);
      var special = v.indexOf(",") >= 0 || v.indexOf(Q) >= 0 || v.indexOf("\n") >= 0;
      return special ? Q + v.split(Q).join(Q + Q) + Q : v;
    }).join(",");
  }).join("\r\n");
}
function exportCSV() {
  var blob = new Blob(["\ufeff" + buildCSV()], { type: "text/csv;charset=utf-8" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url; a.download = "expenses-" + today() + ".csv";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

$("tabMonth").addEventListener("click", function () { showTab("month"); });
$("tabWeek").addEventListener("click", function () { showTab("week"); });
$("tabDay").addEventListener("click", function () { showTab("day"); });
$("histMonth").addEventListener("input", renderHistory);
$("histDate").addEventListener("input", renderHistory);
$("weekPrev").addEventListener("click", function () { weekOffset--; renderWeek(); });
$("weekNext").addEventListener("click", function () { if (weekOffset < 0) { weekOffset++; renderWeek(); } });
$("saveLimits").addEventListener("click", saveLimits);
$("exportBtn").addEventListener("click", exportCSV);

/* ---------------- Two pages: Record and History ---------------- */
var cameFromRecord = false;   // true while History was opened with the button

function route() {
  var onHistory = location.hash === "#history";
  if (!onHistory) cameFromRecord = false;
  $("pageRecord").hidden = onHistory;
  $("pageHistory").hidden = !onHistory;
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
Array.prototype.forEach.call(document.querySelectorAll(".go-history"), function (b) {
  b.addEventListener("click", function () { cameFromRecord = true; location.hash = "history"; });
});
Array.prototype.forEach.call(document.querySelectorAll(".go-record"), function (b) {
  b.addEventListener("click", function () {
    if (cameFromRecord) { cameFromRecord = false; history.back(); }   // keeps the phone back button tidy
    else location.hash = "record";
  });
});
route();

async function addExpense() {
  var desc = descEl.value.trim();
  var amount = parseFloat(amountEl.value);
  if (!desc) { errEl.textContent = "Enter what you spent on."; descEl.focus(); return; }
  if (!(amount > 0)) { errEl.textContent = "Enter an amount greater than 0."; amountEl.focus(); return; }
  errEl.textContent = ""; $("warn").textContent = "";
  var exp = { id: Date.now(), desc: desc, amount: amount, category: catEl.value, date: dateEl.value || today() };
  var warning = limitWarning(exp);
  $("addBtn").disabled = true;
  try {
    await setDoc(doc(db, "users", uid, "expenses", String(exp.id)), exp);
    $("warn").textContent = warning;
    descEl.value = ""; amountEl.value = ""; descEl.focus();
  } catch (err) {
    errEl.textContent = cloudError(err);
  } finally {
    $("addBtn").disabled = false;
  }
}

$("addBtn").addEventListener("click", addExpense);
[descEl, amountEl].forEach(function (el) {
  el.addEventListener("keydown", function (ev) { if (ev.key === "Enter") addExpense(); });
});
$("clearBtn").addEventListener("click", async function () {
  if (!confirm("Delete all expenses? This cannot be undone.")) return;
  try {
    for (var i = 0; i < expenses.length; i += 400) {
      var batch = writeBatch(db);
      expenses.slice(i, i + 400).forEach(function (e) {
        batch.delete(doc(db, "users", uid, "expenses", String(e.id)));
      });
      await batch.commit();
    }
  } catch (err) { errEl.textContent = cloudError(err); }
});


// One-time: move expenses saved on this device (before cloud sync) into the cloud
async function importLocal() {
  var key = "expenses-v1-" + uid;
  try {
    var raw = localStorage.getItem(key);
    var local = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(local) || !local.length) return;
    for (var i = 0; i < local.length; i += 400) {
      var batch = writeBatch(db);
      local.slice(i, i + 400).forEach(function (e) {
        batch.set(doc(db, "users", uid, "expenses", String(e.id)), e);
      });
      await batch.commit();
    }
    localStorage.removeItem(key);
  } catch (e) { /* keep local copy if the upload fails */ }
}

/* ---------------- Email login (Firebase Authentication) ---------------- */
var mode = "login";   // "login" or "signup"
var authMsg = $("authMsg");
var configured = firebaseConfig.apiKey && firebaseConfig.apiKey.indexOf("PASTE") === -1;
var auth = null;

function showAuth() { $("auth").hidden = false; $("app").hidden = true; }
function showApp()  { $("auth").hidden = true;  $("app").hidden = false; }

function setMode(m) {
  mode = m;
  var signup = m === "signup";
  $("authTitle").textContent = signup ? "Create account" : "Log in";
  $("authBtn").textContent = signup ? "Sign up" : "Log in";
  $("toggleMode").textContent = signup ? "Have an account? Log in" : "No account? Sign up";
  $("password").setAttribute("autocomplete", signup ? "new-password" : "current-password");
  authMsg.textContent = "";
}

function friendly(err) {
  var map = {
    "auth/invalid-email": "That email address is not valid.",
    "auth/missing-password": "Enter your password.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/email-already-in-use": "An account with this email already exists. Try logging in.",
    "auth/invalid-credential": "Wrong email or password.",
    "auth/user-not-found": "No account found with this email.",
    "auth/wrong-password": "Wrong email or password.",
    "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
    "auth/network-request-failed": "No internet connection. Check your network and try again.",
    "auth/unauthorized-domain": "This website address is not authorized in Firebase yet.",
    "auth/popup-blocked": "Your browser blocked the Google window. Allow pop-ups for this site and try again.",
    "auth/operation-not-allowed": "Google sign-in is not turned on in Firebase yet.",
    "auth/account-exists-with-different-credential": "An account already exists with this email. Log in with your email and password instead.",
    "auth/web-storage-unsupported": "This browser blocks something sign-in needs. Open the app in Chrome and try again."
  };
  return map[err && err.code] || "Something went wrong. Please try again.";
}

async function submitAuth() {
  if (!auth) return;
  var email = $("email").value.trim();
  var password = $("password").value;
  if (!email) { authMsg.textContent = "Enter your email address."; $("email").focus(); return; }
  if (!password) { authMsg.textContent = "Enter your password."; $("password").focus(); return; }
  authMsg.textContent = "";
  $("authBtn").disabled = true;
  try {
    if (mode === "signup") await createUserWithEmailAndPassword(auth, email, password);
    else await signInWithEmailAndPassword(auth, email, password);
    $("password").value = "";
  } catch (err) {
    authMsg.textContent = friendly(err);
  } finally {
    $("authBtn").disabled = false;
  }
}

async function googleSignIn() {
  if (!auth) return;
  authMsg.textContent = "";
  $("googleBtn").disabled = true;
  try {
    var provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });   // lets people pick which Google account
    await signInWithPopup(auth, provider);
  } catch (err) {
    var closed = err && (err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request");
    if (!closed) authMsg.textContent = friendly(err);
  } finally {
    $("googleBtn").disabled = false;
  }
}

async function resetPassword() {
  if (!auth) return;
  var email = $("email").value.trim();
  if (!email) { authMsg.textContent = "Type your email above, then tap Forgot password."; $("email").focus(); return; }
  try {
    await sendPasswordResetEmail(auth, email);
    authMsg.textContent = "Password reset email sent. Check your inbox (and spam).";
  } catch (err) {
    authMsg.textContent = friendly(err);
  }
}

$("authBtn").addEventListener("click", submitAuth);
$("googleBtn").addEventListener("click", googleSignIn);
$("password").addEventListener("keydown", function (ev) { if (ev.key === "Enter") submitAuth(); });
$("toggleMode").addEventListener("click", function () { setMode(mode === "login" ? "signup" : "login"); });
$("resetBtn").addEventListener("click", resetPassword);
$("logoutBtn").addEventListener("click", function () { if (auth) signOut(auth); });

dateEl.value = today(); resetHistoryInputs();

if (!configured) {
  showAuth();
  authMsg.textContent = "Firebase is not set up yet. Paste your settings into firebase-config.js.";
  $("authBtn").disabled = true;
  $("googleBtn").disabled = true;
} else {
  try {
    var fbApp = initializeApp(firebaseConfig);
    auth = getAuth(fbApp);
    db = getFirestore(fbApp);
    onAuthStateChanged(auth, async function (user) {
      if (unsubscribe) { unsubscribe(); unsubscribe = null; }
      if (unsubSettings) { unsubSettings(); unsubSettings = null; }
      if (user) {
        uid = user.uid;
        $("userEmail").textContent = user.email;
        dateEl.value = today(); resetHistoryInputs();
        showApp();
        await importLocal();
        unsubscribe = onSnapshot(expensesRef(), function (snap) {
          expenses = snap.docs.map(function (d) { return d.data(); });
          errEl.textContent = "";
          render();
        }, function (err) {
          errEl.textContent = cloudError(err);
        });
        unsubSettings = onSnapshot(doc(db, "users", uid, "settings", "budget"), function (snap) {
          applySettings(snap.exists() ? snap.data() : null);
        }, function () {});
      } else {
        uid = null;
        expenses = [];
        applySettings(null);
        render();
        showAuth();
      }
    });
  } catch (e) {
    showAuth();
    authMsg.textContent = "Could not start sign-in. Check firebase-config.js.";
  }
}

/* ---------------- Service worker (online-only, no caching) ---------------- */
if ("serviceWorker" in navigator) {
  var registerSW = function () { navigator.serviceWorker.register("sw.js").catch(function () {}); };
  if (document.readyState === "complete") registerSW();
  else window.addEventListener("load", registerSW);
}
