(function(){
  var KEY = "expenses-v1";
  var expenses = [];

  function load(){
    try { var raw = localStorage.getItem(KEY); expenses = raw ? JSON.parse(raw) : []; }
    catch(e){ expenses = []; }
    if (!Array.isArray(expenses)) expenses = [];
  }
  function save(){
    try { localStorage.setItem(KEY, JSON.stringify(expenses)); } catch(e){}
  }

  function today(){
    var d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0,10);
  }
  function money(n){
    return "KSh " + n.toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
  }
  function sum(arr){ return arr.reduce(function(t,e){ return t + e.amount; }, 0); }

  var $ = function(id){ return document.getElementById(id); };
  var descEl=$("desc"), amountEl=$("amount"), dateEl=$("date"), catEl=$("cat"), errEl=$("err");

  function render(){
    var t = today(), month = t.slice(0,7);
    $("tToday").textContent = money(sum(expenses.filter(function(e){ return e.date === t; })));
    $("tMonth").textContent = money(sum(expenses.filter(function(e){ return e.date.slice(0,7) === month; })));
    $("tAll").textContent = money(sum(expenses));

    var list = $("list");
    list.innerHTML = "";
    expenses.slice().sort(function(a,b){
      return a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id;
    }).forEach(function(e){
      var li = document.createElement("li");
      var info = document.createElement("div"); info.className = "info";
      var b = document.createElement("b"); b.textContent = e.desc;
      var s = document.createElement("small"); s.textContent = e.category + " \u2022 " + e.date;
      info.appendChild(b); info.appendChild(s);
      var amt = document.createElement("span"); amt.className = "amt"; amt.textContent = money(e.amount);
      var del = document.createElement("button"); del.className = "del"; del.type = "button";
      del.textContent = "Delete"; del.setAttribute("aria-label","Delete " + e.desc);
      del.addEventListener("click", function(){
        expenses = expenses.filter(function(x){ return x.id !== e.id; });
        save(); render();
      });
      li.appendChild(info); li.appendChild(amt); li.appendChild(del);
      list.appendChild(li);
    });
    $("empty").hidden = expenses.length > 0;
    $("clearBtn").hidden = expenses.length === 0;
  }

  function add(){
    var desc = descEl.value.trim();
    var amount = parseFloat(amountEl.value);
    if (!desc){ errEl.textContent = "Enter what you spent on."; descEl.focus(); return; }
    if (!(amount > 0)){ errEl.textContent = "Enter an amount greater than 0."; amountEl.focus(); return; }
    errEl.textContent = "";
    expenses.push({ id: Date.now(), desc: desc, amount: amount,
      category: catEl.value, date: dateEl.value || today() });
    save(); render();
    descEl.value = ""; amountEl.value = ""; descEl.focus();
  }

  $("addBtn").addEventListener("click", add);
  [descEl, amountEl].forEach(function(el){
    el.addEventListener("keydown", function(ev){ if (ev.key === "Enter") add(); });
  });
  $("clearBtn").addEventListener("click", function(){
    if (confirm("Delete all expenses? This cannot be undone.")){ expenses = []; save(); render(); }
  });

  dateEl.value = today();
  load(); render();
})();

// Register the service worker so the app can be installed and work offline
if ("serviceWorker" in navigator) {
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  });
}