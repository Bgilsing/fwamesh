// Mesh activity charts, from data/activity.json (written by the activity-stats service).
// Plain SVG, no library. Each chart hides itself if the data file is missing.
(function () {
  var NS = "http://www.w3.org/2000/svg";
  var TZ = "America/Indiana/Indianapolis";
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  function el(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function esc(t) { var d = document.createElement("div"); d.textContent = t; return d.innerHTML; }
  function fmt(n) { return Number(n).toLocaleString(); }
  function parts(iso) { var p = iso.split("-"); return { y: +p[0], m: +p[1] - 1, d: +p[2] }; }
  function short(iso) { var p = parts(iso); return MONTHS[p.m] + " " + p.d; }
  function long(iso) {
    var p = parts(iso), wd = new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay();
    return WEEKDAYS[wd] + ", " + MONTHS[p.m] + " " + p.d;
  }
  function localDate(isoTime) {
    try { return new Date(isoTime).toLocaleDateString("en-CA", { timeZone: TZ }); } catch (e) { return ""; }
  }
  function ago(iso) {
    var m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    var h = Math.round(m / 60); if (h < 48) return h + " h ago";
    return Math.round(h / 24) + " days ago";
  }
  // Clean axis maximum and tick step for a data maximum.
  function niceScale(max, ticks) {
    max = Math.max(max, 1);
    var raw = max / ticks, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), step;
    var f = raw / mag;
    step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
    return { max: Math.ceil(max / step) * step, step: step };
  }
  function tick(v) { return v >= 10000 ? (v / 1000) + "K" : fmt(v); }
  // Column with a 4px rounded top and a square base.
  function colPath(x, y, w, h, round) {
    if (h <= 0) return "";
    var r = round ? Math.min(4, w / 2, h) : 0;
    return "M" + x + "," + (y + h) + "V" + (y + r) + (r ? "Q" + x + "," + y + " " + (x + r) + "," + y : "") +
      "H" + (x + w - r) + (r ? "Q" + (x + w) + "," + y + " " + (x + w) + "," + (y + r) : "") + "V" + (y + h) + "Z";
  }

  // Draws the axes for `days` into box (a .viz element) and wires up hover/keyboard.
  // spec: { height, max, label, draw(ctx), tip(i) -> html }
  function chart(box, days, spec) {
    var width = Math.max(260, Math.round(box.getBoundingClientRect().width));
    var height = spec.height;
    var m = { t: 10, r: spec.right || 12, b: 24, l: 44 };
    var pw = width - m.l - m.r;
    // On narrow screens keep bars readable by showing only the most recent days.
    var keep = Math.max(7, Math.floor(pw / 5));
    var off = Math.max(0, days.length - keep);
    var shown = days.slice(off);
    var n = shown.length, band = pw / n;
    var scale = niceScale(spec.max(shown, off), 4);
    var ph = height - m.t - m.b;
    var ctx = {
      days: shown, off: off, n: n, band: band, m: m, pw: pw, ph: ph,
      x: function (i) { return m.l + i * band; },
      cx: function (i) { return m.l + (i + 0.5) * band; },
      y: function (v) { return m.t + ph - (v / scale.max) * ph; },
      bar: Math.max(1, Math.min(24, band - 2))
    };

    box.innerHTML = "";
    var svg = el("svg", { viewBox: "0 0 " + width + " " + height, width: width, height: height, role: "img",
      "aria-label": spec.label + (off ? " (last " + n + " days shown)" : ""), tabindex: "0", "class": "viz-svg" }, box);
    var grid = el("g", { "class": "viz-grid" }, svg);
    for (var v = 0; v <= scale.max + 1e-9; v += scale.step) {
      var gy = Math.round(ctx.y(v)) + 0.5;
      el("line", { x1: m.l, x2: width - m.r, y1: gy, y2: gy }, grid);
      el("text", { x: m.l - 8, y: gy + 4, "text-anchor": "end", "class": "viz-tick" }, grid).textContent = tick(v);
    }
    // Date labels about 64px apart, anchored to the newest day.
    var every = Math.max(1, Math.ceil(64 / band));
    for (var i = n - 1; i >= 0; i -= every) {
      var tx = Math.min(Math.max(ctx.cx(i), m.l + 18), width - m.r - 18);
      el("text", { x: tx, y: height - 6, "text-anchor": "middle", "class": "viz-tick" }, grid).textContent = short(shown[i].date);
    }

    var hover = el("rect", { y: m.t, height: ph, width: band, "class": "viz-hover", visibility: "hidden" }, svg);
    spec.draw(svg, ctx);
    var cross = spec.crosshair ? el("line", { y1: m.t, y2: m.t + ph, "class": "viz-cross", visibility: "hidden" }, svg) : null;
    var hit = el("rect", { x: m.l, y: 0, width: pw, height: height, fill: "transparent" }, svg);

    var tip = document.createElement("div");
    tip.className = "viz-tip";
    tip.hidden = true;
    box.appendChild(tip);

    var cur = -1;
    function show(i) {
      cur = Math.max(0, Math.min(n - 1, i));
      if (cross) {
        cross.setAttribute("x1", ctx.cx(cur)); cross.setAttribute("x2", ctx.cx(cur));
        cross.setAttribute("visibility", "visible");
      } else {
        hover.setAttribute("x", ctx.x(cur)); hover.setAttribute("visibility", "visible");
      }
      if (spec.onShow) spec.onShow(cur);
      tip.innerHTML = spec.tip(cur, ctx);
      tip.hidden = false;
      var tw = tip.offsetWidth, px = ctx.cx(cur) * box.clientWidth / width;
      var left = px + 14 + tw > box.clientWidth ? px - 14 - tw : px + 14;
      tip.style.left = Math.max(0, left) + "px";
    }
    function hide() {
      cur = -1; tip.hidden = true; hover.setAttribute("visibility", "hidden");
      if (cross) cross.setAttribute("visibility", "hidden");
      if (spec.onShow) spec.onShow(-1);
    }
    function at(ev) {
      var r = svg.getBoundingClientRect();
      return Math.floor(((ev.clientX - r.left) * width / r.width - m.l) / band);
    }
    hit.addEventListener("pointermove", function (ev) { show(at(ev)); });
    hit.addEventListener("pointerdown", function (ev) { show(at(ev)); });
    hit.addEventListener("pointerleave", function (ev) { if (ev.pointerType === "mouse") hide(); });
    svg.addEventListener("keydown", function (ev) {
      var step = { ArrowLeft: -1, ArrowRight: 1, Home: -1e6, End: 1e6 }[ev.key];
      if (step === undefined) { if (ev.key === "Escape") hide(); return; }
      ev.preventDefault();
      show(cur < 0 ? n - 1 : cur + step);
    });
    svg.addEventListener("blur", hide);
    return ctx;
  }

  function onResize(fn) {
    var last = 0;
    window.addEventListener("resize", function () {
      var w = window.innerWidth;
      if (w === last) return;
      last = w; clearTimeout(fn.t); fn.t = setTimeout(fn, 150);
    });
  }

  // ---- Packets per day (hero) ----
  function packetsChart(d) {
    var box = document.getElementById("viz-packets");
    var startDay = d.start ? localDate(d.start) : "", last = d.days.length - 1;
    var partial = function (i) { return i === last || d.days[i].date === startDay; };
    // Trailing 7-day average over complete days only.
    var avg = d.days.map(function (_, i) {
      var sum = 0, k = 0;
      for (var j = i; j > i - 7 && j >= 0; j--) { if (partial(j)) break; sum += d.days[j].packets; k++; }
      return k === 7 ? sum / 7 : null;
    });
    var complete = d.days.filter(function (_, i) { return !partial(i); });
    var peak = complete.reduce(function (a, b) { return b.packets > a.packets ? b : a; }, complete[0] || d.days[0]);
    document.getElementById("viz-packets-sub").textContent = complete.length
      ? "Busiest day so far: " + long(peak.date) + " with " + fmt(peak.packets) + " packets." : "";
    document.getElementById("viz-packets-avg").hidden = !avg.some(function (a) { return a != null; });

    chart(box, d.days, {
      height: 200,
      label: "Unique packets per day. Today so far: " + fmt(d.days[last].packets) + ".",
      max: function (days) { return Math.max.apply(null, days.map(function (x) { return x.packets; })); },
      draw: function (svg, c) {
        var g = el("g", {}, svg);
        c.days.forEach(function (day, i) {
          var x = c.cx(i) - c.bar / 2, y = c.y(day.packets);
          el("path", { d: colPath(x, y, c.bar, c.y(0) - y, true),
            "class": "viz-bar" + (partial(i + c.off) ? " partial" : "") }, g);
        });
        var pts = [];
        c.days.forEach(function (_, i) {
          var a = avg[i + c.off];
          if (a != null) pts.push(c.cx(i) + "," + c.y(a).toFixed(1));
        });
        if (pts.length > 1) el("polyline", { points: pts.join(" "), "class": "viz-avg" }, svg);
      },
      tip: function (i, c) {
        var k = i + c.off, day = d.days[k], a = avg[k];
        return "<b>" + long(day.date) + (k === last ? " (so far)" : partial(k) ? " (partial)" : "") + "</b>" +
          "<div>" + fmt(day.packets) + " packets</div>" +
          (a != null ? '<div class="viz-tip-muted">7-day average ' + fmt(Math.round(a)) + "</div>" : "") +
          '<div class="viz-tip-muted">heard ' + fmt(day.receptions) + " times by observers</div>";
      }
    });
    document.getElementById("viz-packets-updated").textContent = "Updated " + ago(d.generated) + ".";
  }

  // ---- Node growth ----
  var ROLES = [
    { key: "repeater", label: "Repeaters", cls: "s1" },
    { key: "companion", label: "Companions", cls: "s2" },
    { key: "room", label: "Room servers", cls: "s3" }
  ];
  function growthChart(d) {
    var box = document.getElementById("viz-growth");
    var rows = d.nodes;
    if (!rows || !rows.length) return false;
    var lastRow = rows[rows.length - 1];
    var total = function (r) { return r.repeater + r.companion + r.room; };
    document.getElementById("viz-growth-sub").textContent =
      fmt(total(lastRow)) + " nodes heard since " + long(rows[0].date).replace(/^\w+, /, "") + ".";
    var dots = [], gc;
    chart(box, rows, {
      height: 220, right: 118, crosshair: true,
      label: "Cumulative nodes discovered, by role. Now: " + ROLES.map(function (r) { return fmt(lastRow[r.key]) + " " + r.label.toLowerCase(); }).join(", ") + ".",
      max: function (days) { return Math.max.apply(null, days.map(function (x) { return x.repeater; }).concat(days.map(function (x) { return x.companion; }))); },
      draw: function (svg, c) {
        ROLES.forEach(function (r) {
          var pts = c.days.map(function (row, i) { return c.cx(i) + "," + c.y(row[r.key]).toFixed(1); });
          el("polyline", { points: pts.join(" "), "class": "viz-line " + r.cls }, svg);
          var ly = c.y(c.days[c.n - 1][r.key]);
          el("circle", { cx: c.cx(c.n - 1), cy: ly, r: 4, "class": "viz-dot " + r.cls }, svg);
          r.ly = ly;
        });
        // End labels; nudge apart only when they would overlap.
        var lab = ROLES.slice().sort(function (a, b) { return a.ly - b.ly; });
        for (var i = 1; i < lab.length; i++) lab[i].ly = Math.max(lab[i].ly, lab[i - 1].ly + 14);
        lab.forEach(function (r) {
          el("text", { x: c.cx(c.n - 1) + 10, y: r.ly + 4, "class": "viz-end" }, svg).textContent =
            fmt(c.days[c.n - 1][r.key]) + " " + r.label.toLowerCase();
        });
        dots = ROLES.map(function (r) { return el("circle", { r: 4, "class": "viz-dot " + r.cls, visibility: "hidden" }, svg); });
        gc = c;
      },
      onShow: function (i) {
        dots.forEach(function (dot, k) {
          if (i < 0) return dot.setAttribute("visibility", "hidden");
          dot.setAttribute("cx", gc.cx(i)); dot.setAttribute("cy", gc.y(gc.days[i][ROLES[k].key]));
          dot.setAttribute("visibility", "visible");
        });
      },
      tip: function (i, c) {
        var row = c.days[i];
        return "<b>" + long(row.date) + "</b>" + ROLES.map(function (r) {
          return '<div><i class="viz-key ' + r.cls + '"></i>' + r.label + " <span>" + fmt(row[r.key]) + "</span></div>";
        }).join("") + '<div class="viz-tip-muted">' + fmt(total(row)) + " nodes in all</div>";
      }
    });
    return true;
  }

  // ---- Traffic mix ----
  var TYPE_CLS = { messages: "s1", adverts: "s2", requests: "s3", routing: "s4", control: "s5", other: "s6" };
  var TYPE_HELP = {
    messages: "chat in channels and direct messages",
    adverts: "nodes announcing themselves",
    requests: "logins, status requests, replies and delivery receipts",
    routing: "path discovery and traces",
    control: "discovery pings and responses",
    other: "everything else"
  };
  function mixChart(d) {
    var box = document.getElementById("viz-mix");
    var groups = d.typeGroups;
    var used = groups.filter(function (g) { return d.days.some(function (x) { return x.types[g.key] > 0; }); });
    document.getElementById("viz-mix-legend").innerHTML = used.map(function (g) {
      return '<li title="' + esc(TYPE_HELP[g.key] || "") + '"><i class="viz-key ' + TYPE_CLS[g.key] + '"></i>' + esc(g.label) + "</li>";
    }).join("");
    var tot = {}, all = 0;
    d.days.forEach(function (x) { used.forEach(function (g) { tot[g.key] = (tot[g.key] || 0) + x.types[g.key]; all += x.types[g.key]; }); });
    var top = used.slice().sort(function (a, b) { return tot[b.key] - tot[a.key]; })[0];
    document.getElementById("viz-mix-sub").textContent = top && all
      ? top.label + " traffic makes up " + Math.round(100 * tot[top.key] / all) + "% of all packets so far (" + TYPE_HELP[top.key] + ")." : "";

    chart(box, d.days, {
      height: 220,
      label: "Packets per day by type: " + used.map(function (g) { return g.label; }).join(", ") + ". Full numbers in the table below.",
      max: function (days) { return Math.max.apply(null, days.map(function (x) { return x.packets; })); },
      draw: function (svg, c) {
        c.days.forEach(function (day, i) {
          var x = c.cx(i) - c.bar / 2, base = c.y(0), segs = used.filter(function (g) { return day.types[g.key] > 0; });
          segs.forEach(function (g, k) {
            var h = c.y(0) - c.y(day.types[g.key]);
            var top = base - h;
            // A 2px surface gap separates each segment from the one below; it comes out of the upper segment.
            el("path", { d: colPath(x, top, c.bar, Math.max(0, h - (k ? 2 : 0)), k === segs.length - 1),
              "class": "viz-seg " + TYPE_CLS[g.key] }, svg);
            base = top;
          });
        });
      },
      tip: function (i, c) {
        var day = c.days[i];
        return "<b>" + long(day.date) + (i + c.off === d.days.length - 1 ? " (so far)" : "") + "</b>" +
          used.slice().reverse().map(function (g) {
            var v = day.types[g.key];
            return '<div><i class="viz-key ' + TYPE_CLS[g.key] + '"></i>' + esc(g.label) + " <span>" + fmt(v) +
              (day.packets ? " · " + Math.round(100 * v / day.packets) + "%" : "") + "</span></div>";
          }).join("") + '<div class="viz-tip-muted">' + fmt(day.packets) + " packets</div>";
      }
    });

    // Table view: newest day first.
    var head = "<tr><th>Day</th>" + used.map(function (g) { return "<th>" + esc(g.label) + "</th>"; }).join("") + "<th>Total</th></tr>";
    var body = d.days.slice().reverse().map(function (x) {
      return "<tr><td>" + short(x.date) + "</td>" + used.map(function (g) { return "<td>" + fmt(x.types[g.key]) + "</td>"; }).join("") +
        "<td><b>" + fmt(x.packets) + "</b></td></tr>";
    }).join("");
    document.getElementById("viz-mix-table").innerHTML = "<thead>" + head + "</thead><tbody>" + body + "</tbody>";
  }

  function render(d) {
    // Unhide first: charts size themselves to their container's width.
    document.getElementById("activity").hidden = false;
    document.getElementById("activity-more").hidden = false;
    packetsChart(d);
    var grew = growthChart(d);
    document.getElementById("viz-growth-card").hidden = !grew;
    mixChart(d);
  }

  fetch("data/activity.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw 0; return r.json(); })
    .then(function (d) {
      if (!d.days || !d.days.length) return;
      render(d);
      onResize(function () { render(d); });
    })
    .catch(function () {});
})();
