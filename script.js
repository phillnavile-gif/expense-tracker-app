import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signOut, sendPasswordResetEmail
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

function render() {
  var t = today(), month = t.slice(0, 7);
  $("tToday").textContent = money(sum(expenses.filter(function (e) { return e.date === t; })));
  $("tMonth").textContent = money(sum(expenses.filter(function (e) { return e.date.slice(0, 7) === month; })));
  $("tAll").textContent = money(sum(expenses));

  var list = $("list");
  list.innerHTML = "";
  expenses.slice().sort(function (a, b) {
    return a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id;
  }).forEach(function (e) {
    var li = document.createElement("li");
    var info = document.createElement("div"); info.className = "info";
    var b = document.createElement("b"); b.textContent = e.desc;
    var s = document.createElement("small"); s.textContent = e.category + " \u2022 " + e.date;
    info.appendChild(b); info.appendChild(s);
    var amt = document.createElement("span"); amt.className = "amt"; amt.textContent = money(e.amount);
    var del = document.createElement("button"); del.className = "del"; del.type = "button";
    del.textContent = "Delete"; del.setAttribute("aria-label", "Delete " + e.desc);
    del.addEventListener("click", async function () {
      try { await deleteDoc(doc(db, "users", uid, "expenses", String(e.id))); }
      catch (err) { errEl.textContent = cloudError(err); }
    });
    li.appendChild(info); li.appendChild(amt); li.appendChild(del);
    list.appendChild(li);
  });
  $("empty").hidden = expenses.length > 0;
  $("clearBtn").hidden = expenses.length === 0;
}

async function addExpense() {
  var desc = descEl.value.trim();
  var amount = parseFloat(amountEl.value);
  if (!desc) { errEl.textContent = "Enter what you spent on."; descEl.focus(); return; }
  if (!(amount > 0)) { errEl.textContent = "Enter an amount greater than 0."; amountEl.focus(); return; }
  errEl.textContent = "";
  var exp = { id: Date.now(), desc: desc, amount: amount, category: catEl.value, date: dateEl.value || today() };
  $("addBtn").disabled = true;
  try {
    await setDoc(doc(db, "users", uid, "expenses", String(exp.id)), exp);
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
    "auth/unauthorized-domain": "This website address is not authorized in Firebase yet."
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
$("password").addEventListener("keydown", function (ev) { if (ev.key === "Enter") submitAuth(); });
$("toggleMode").addEventListener("click", function () { setMode(mode === "login" ? "signup" : "login"); });
$("resetBtn").addEventListener("click", resetPassword);
$("logoutBtn").addEventListener("click", function () { if (auth) signOut(auth); });

dateEl.value = today();

if (!configured) {
  showAuth();
  authMsg.textContent = "Firebase is not set up yet. Paste your settings into firebase-config.js.";
  $("authBtn").disabled = true;
} else {
  try {
    var fbApp = initializeApp(firebaseConfig);
    auth = getAuth(fbApp);
    db = getFirestore(fbApp);
    onAuthStateChanged(auth, async function (user) {
      if (unsubscribe) { unsubscribe(); unsubscribe = null; }
      if (user) {
        uid = user.uid;
        $("userEmail").textContent = user.email;
        dateEl.value = today();
        showApp();
        await importLocal();
        unsubscribe = onSnapshot(expensesRef(), function (snap) {
          expenses = snap.docs.map(function (d) { return d.data(); });
          errEl.textContent = "";
          render();
        }, function (err) {
          errEl.textContent = cloudError(err);
        });
      } else {
        uid = null;
        expenses = [];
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
