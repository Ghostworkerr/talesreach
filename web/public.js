// The Herald and Most Wanted pages (task 3.8): fetch the public, read-only lists from the game
// server and draw them. Text from the server is always inserted as text, never as HTML.
(function () {
  "use strict";
  var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  var SERVER = local ? location.protocol + "//" + location.hostname + ":2567" : "https://talesreach-server.onrender.com";

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // The free server sleeps when nobody plays: keep trying for about a minute and a half.
  function load(path, done, box) {
    var tries = 0;
    (function go() {
      fetch(SERVER + path, { cache: "no-store" })
        .then(function (r) {
          if (!r.ok) throw new Error(String(r.status));
          return r.json();
        })
        .then(done)
        .catch(function () {
          tries += 1;
          if (tries < 12) return setTimeout(go, 8000);
          box.textContent = "";
          box.appendChild(el("p", "waking", "The realm is fast asleep right now. Please try again in a minute."));
        });
    })();
  }

  // ------------------------------------------------------------------ the Herald
  var news = document.getElementById("news");
  if (news) {
    var dateLine = document.getElementById("herald-date");
    if (dateLine) dateLine.textContent = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    load("/api/public/herald", function (data) {
      news.textContent = "";
      var items = (data && data.news) || [];
      if (!items.length) {
        news.appendChild(el("p", "waking", "All is quiet in the realm… for now. Be the first to make the news!"));
        return;
      }
      var lastDay = "";
      var list = null;
      items.forEach(function (n) {
        var d = new Date(n.at);
        var day = d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
        if (day !== lastDay) {
          lastDay = day;
          news.appendChild(el("h2", "day", day));
          list = el("ul", "news");
          news.appendChild(list);
        }
        var li = el("li", "news-" + String(n.kind).replace(/[^a-z]/g, ""));
        li.appendChild(el("time", "", d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })));
        li.appendChild(el("span", "", n.text));
        list.appendChild(li);
      });
    }, news);
  }

  // ------------------------------------------------------------------ the Great Houses (task 4.4)
  var houses = document.getElementById("houses");
  if (houses) {
    load("/api/public/houses", function (data) {
      houses.textContent = "";
      var list = (data && data.houses) || [];
      if (!list.length) {
        houses.appendChild(el("li", "waking", "No family has passed its line to an heir yet. Will yours be the first?"));
        return;
      }
      list.forEach(function (h) {
        var li = el("li", "house");
        li.appendChild(el("b", "", h.family));
        li.appendChild(el("span", "", " — generation " + h.gens + ", headed by " + h.head + " · prestige " + h.prestige));
        houses.appendChild(li);
      });
    }, houses);
  }

  // ------------------------------------------------------------------ Most Wanted
  var posters = document.getElementById("posters");
  if (posters) {
    load("/api/public/wanted", function (data) {
      posters.textContent = "";
      var list = (data && data.entries) || [];
      if (!list.length) {
        posters.appendChild(el("p", "waking", "No outlaws at large. The Watch is bored. (That could change tonight.)"));
        return;
      }
      list.forEach(function (w) {
        var card = el("article", "poster");
        card.id = "p-" + w.pid;
        card.appendChild(el("p", "title", "WANTED"));
        card.appendChild(el("p", "name", w.name));
        card.appendChild(el("p", "stars", w.stars > 0 ? "★".repeat(Math.min(5, w.stars)) : "— bounty only —"));
        card.appendChild(el("p", "reward", "Reward: " + w.bounty + " coins"));
        card.appendChild(el("p", "seen", w.online ? "Seen in the realm right now" : "Not seen lately"));
        var share = el("button", "button small", "📜 Share poster");
        share.type = "button";
        share.addEventListener("click", function () { sharePoster(w); });
        card.appendChild(share);
        posters.appendChild(card);
      });
      if (location.hash) {
        var target = document.getElementById(location.hash.slice(1));
        if (target) {
          target.classList.add("highlight");
          target.scrollIntoView({ block: "center" });
        }
      }
    }, posters);
  }

  /** Draw a poster picture and share it (phones) or download it (computers). */
  function sharePoster(w) {
    var c = document.createElement("canvas");
    c.width = 600;
    c.height = 800;
    var g = c.getContext("2d");
    g.fillStyle = "#e8d4a8";
    g.fillRect(0, 0, 600, 800);
    g.strokeStyle = "#6e4a2c";
    g.lineWidth = 14;
    g.strokeRect(22, 22, 556, 756);
    g.fillStyle = "#3a2614";
    g.textAlign = "center";
    g.font = "bold 110px Georgia, serif";
    g.fillText("WANTED", 300, 170);
    g.font = "28px Georgia, serif";
    g.fillText("by order of the Crossroads Watch", 300, 220);
    g.font = "bold 64px Georgia, serif";
    g.fillText(w.name, 300, 380, 520);
    g.fillStyle = "#a0281e";
    g.font = "64px Georgia, serif";
    g.fillText(w.stars > 0 ? "★".repeat(Math.min(5, w.stars)) : "", 300, 470);
    g.fillStyle = "#3a2614";
    g.font = "bold 46px Georgia, serif";
    g.fillText("REWARD", 300, 580);
    g.font = "bold 58px Georgia, serif";
    g.fillText(w.bounty + " coins", 300, 650);
    g.font = "24px Georgia, serif";
    g.fillText("talesreach · free browser MMORPG", 300, 735);
    var url = location.origin + "/wanted.html#p-" + w.pid;
    var text = w.name + " is wanted in Talesreach — " + w.bounty + " coins on their head!";
    c.toBlob(function (blob) {
      if (!blob) return;
      var file = new File([blob], "wanted-" + w.pid + ".png", { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: "Wanted: " + w.name, text: text + " " + url }).catch(function () {});
        return;
      }
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    }, "image/png");
  }
})();
