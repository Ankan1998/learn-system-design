/**
 * Dataflow player: boxes stay put, data moves between them.
 *
 * One script, no dependencies. A lesson supplies plain data: boxes on a grid
 * and an ordered list of steps. Messages use Mermaid's own arrow syntax, which
 * the lessons already use:
 *
 *   "app->>cache: GET user:42"        request
 *   "cache-->>app: nil"               reply (dashed in Mermaid)
 *   "db-xapp: timeout"                failure
 *   "n1->>n2,n3,n4: RequestVote"      one message to several boxes at once
 *   "client->>app *8: 1,000 requests" a burst
 *   "n1->>n1: append to log"          work inside one box
 *
 * Everything on screen is a pure function of (case, position), so stepping
 * back, seeking and replaying never drift out of sync.
 */
(() => {
  "use strict";

  const SVG = "http://www.w3.org/2000/svg";
  const HOME = document.currentScript ? new URL(".", document.currentScript.src).href : "";
  const TRAVEL = 1150; // ms for a message to cross a connection at normal speed
  const READ = 215; // ms per caption word while playing
  const NARROW = 560; // px: below this the picture runs top to bottom instead of left to right
  const SPEEDS = [0.5, 1, 1.5, 2];
  const ARROW = /^\s*([\w,\s]+?)\s*(-->>|->>|--x|-x|--\)|-\)|-->|->)\s*[+-]?\s*([\w,\s]+?)\s*(?:\*(\d+))?\s*:\s*(.*)$/;

  const ICONS = {
    client: "M3 5h18v11H3zM8 20h8M12 16v4",
    service: "M4 4h16v7H4zM4 13h16v7H4zM8 7.5h.01M8 16.5h.01",
    cache: "M13 3 5 14h6l-1 7 8-11h-6z",
    db: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
    queue: "M3 7h5v10H3zM9.5 7h5v10h-5zM16 7h5v10h-5z",
    worker: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1",
    node: "M12 3 20 7.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5",
    alert: "M12 4 3 20h18zM12 10v4M12 17h.01"
  };

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  const countWords = (s) => s.trim().split(/\s+/).length;
  const listOf = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const vec = (tag, attrs) => {
    const e = document.createElementNS(SVG, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  };

  /* ---------- reading a scene ---------- */

  /** "a->>b,c *3: text" becomes a list of moves that travel together. */
  function parseSend(text) {
    const m = ARROW.exec(text);
    if (!m) throw new Error(`Cannot read message: ${text}`);
    const ids = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
    const kind = m[2].includes("x") ? "bad" : m[2].startsWith("--") ? "res" : "req";
    const out = [];
    for (const from of ids(m[1])) for (const to of ids(m[3])) out.push({ from, to, kind, burst: +(m[4] || 1), label: m[5].trim() });
    return out;
  }

  /** Give every step an explicit list of moves with start and end times inside the step. */
  function prepare(scene) {
    const links = new Map();
    const bends = scene.bend || {};
    scene.works = [];
    for (const c of scene.cases) {
      for (const s of c.steps) {
        const parts = s.do == null ? [] : [].concat(s.do);
        s.moves = parts.flatMap((part, i) =>
          [].concat(part.par || part).flatMap(parseSend).map((m) => ({ ...m, t0: i / parts.length, t1: (i + 1) / parts.length }))
        );
        for (const m of s.moves) {
          for (const id of [m.from, m.to]) if (!scene.nodes[id]) throw new Error(`"${id}" is not a box in "${scene.title}"`);
          if (m.from === m.to) scene.works.push([m.from, m.label]);
          const key = [m.from, m.to].sort().join("~");
          if (m.from !== m.to && !links.has(key)) links.set(key, { a: key.split("~")[0], b: key.split("~")[1], bend: bends[key] || 0 });
        }
      }
    }
    scene.links = links;
    const at = Object.values(scene.nodes).map((n) => n.at || [0, 0]);
    scene.grid = scene.grid || [Math.max(...at.map((p) => p[0])) + 1, Math.max(...at.map((p) => p[1])) + 1];
    return scene;
  }

  /** Apply a patch such as {cache: {add: ["user:42"], note: "hit"}} to the state of the boxes. */
  function patch(state, change) {
    for (const id in change || {}) {
      const n = (state[id] = { store: [], ...state[id] });
      const { add, drop, ...rest } = change[id];
      Object.assign(n, rest);
      if (drop) n.store = n.store.filter((x) => !drop.includes(x.replace(/^~/, "")));
      if (add) n.store = [...n.store.filter((x) => !add.some((y) => y.replace(/^~/, "") === x.replace(/^~/, ""))), ...add];
    }
  }

  /* ---------- the player ---------- */

  class Player {
    constructor(host, scene, options = {}) {
      this.scene = prepare(structuredClone(scene));
      this.options = options;
      this.k = 0;
      this.pos = 0;
      this.speed = 1;
      this.answers = new Map();
      this.build(host);
      this.setCase(0);
      this.resize = new ResizeObserver(([entry]) => {
        const width = Math.round(entry.contentRect.width);
        if (width === this.width) return;
        this.width = width;
        requestAnimationFrame(() => {
          this.place();
          this.draw();
        });
      });
      this.resize.observe(this.stage);
      if (options.autoplay && !calm.matches) this.playWhenSeen();
    }

    get steps() {
      return this.scene.cases[this.k].steps;
    }

    build(host) {
      const s = this.scene;
      const root = (this.root = el("div", "df"));
      root.setAttribute("role", "group");
      root.setAttribute("aria-label", `Animated walk-through: ${s.title}`);
      root.tabIndex = -1;

      const top = el("div", "df-top");
      this.caseButtons = s.cases.map((c, i) => {
        const b = el("button", "df-case", c.name);
        b.type = "button";
        b.addEventListener("click", () => {
          this.setCase(i);
          this.next();
        });
        return b;
      });
      if (s.cases.length > 1) {
        const g = el("div", "df-cases");
        g.setAttribute("role", "group");
        g.setAttribute("aria-label", "Choose what happens");
        g.append(...this.caseButtons);
        top.append(g);
      }
      this.meters = {};
      if (s.meters) {
        const dl = el("dl", "df-meters");
        for (const id in s.meters) {
          const box = el("div");
          const dd = el("dd");
          box.append(el("dt", "", s.meters[id].label), dd);
          dl.append(box);
          this.meters[id] = dd;
        }
        top.append(dl);
      }

      this.stage = el("div", "df-stage");
      this.wires = vec("svg", { class: "df-wires", "aria-hidden": "true" });
      this.stage.append(this.wires);
      this.boxes = {};
      for (const id in s.nodes) {
        const n = s.nodes[id];
        const b = el("div", "df-node");
        if (n.kind === "key") b.dataset.key = "";
        const head = el("div", "df-head");
        const icon = vec("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
        icon.append(vec("path", { d: ICONS[n.kind] || ICONS.node }));
        head.append(icon, el("b", "", n.label));
        const badge = el("span", "df-badge");
        const note = el("div", "df-note");
        const store = el("div", "df-store");
        if (n.slots) store.style.minHeight = `${n.slots * 27 - 3}px`;
        else store.hidden = true;
        b.append(head, badge, note, store);
        this.stage.append(b);
        this.boxes[id] = { el: b, badge, note, store, ...n };
      }
      this.flight = el("div", "df-flight");
      this.tags = el("div", "df-tags");
      for (const layer of [this.flight, this.tags]) layer.setAttribute("aria-hidden", "true");
      this.stage.append(this.flight, this.tags);

      const text = el("div", "df-text");
      this.count = el("span", "df-count");
      this.say = el("p", "df-say");
      this.say.setAttribute("aria-live", "polite");
      this.askBox = el("div", "df-ask");
      text.append(this.count, this.say, this.askBox);

      const bar = el("div", "df-bar");
      const btn = (cls, label, fn) => {
        const b = el("button", cls, label);
        b.type = "button";
        b.addEventListener("click", fn);
        return b;
      };
      this.backBtn = btn("df-btn", "Back", () => this.back());
      this.nextBtn = btn("df-btn df-main", "Next", () => this.next());
      this.playBtn = btn("df-btn", "Play", () => this.toggle());
      this.seek = el("input", "df-seek");
      Object.assign(this.seek, { type: "range", min: 0, step: "any" });
      this.seek.setAttribute("aria-label", "Position in the walk-through");
      this.seek.addEventListener("input", () => {
        this.stop();
        this.show(+this.seek.value);
      });
      this.speedBtn = btn("df-btn df-speed", "1×", () => {
        this.speed = SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length];
        this.speedBtn.textContent = `${this.speed}×`;
        this.speedBtn.setAttribute("aria-label", `Speed ${this.speed} times. Press to change`);
      });
      this.speedBtn.setAttribute("aria-label", "Speed 1 times. Press to change");
      bar.append(this.backBtn, this.nextBtn, this.playBtn, this.seek, this.speedBtn);

      this.list = el("ol", "df-steps");
      const main = el("div", "df-mainside");
      main.append(top, this.stage, text, bar);
      root.append(main, this.list);
      root.addEventListener("keydown", (e) => this.key(e));
      host.replaceChildren(root);
    }

    setCase(k) {
      this.stop();
      this.k = k;
      this.pos = 0;
      this.shown = null;
      this.caseButtons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === k)));
      for (const id in this.meters) this.meters[id].previousSibling.textContent = (this.scene.cases[k].labels || {})[id] || this.scene.meters[id].label;
      this.seek.max = this.steps.length;
      // Boxes a case does not use stay out of the picture, and so do stores it never fills.
      const c = this.scene.cases[k];
      const changes = [c.start, ...c.steps.flatMap((s) => [s.first, s.set])].filter(Boolean);
      for (const id in this.boxes) {
        const b = this.boxes[id];
        b.el.hidden = (c.hide || []).includes(id);
        b.holds = changes.some((x) => x[id] && (x[id].add || x[id].store || x[id].drop));
        b.store.hidden = !b.slots || !b.holds;
      }
      this.list.replaceChildren(
        ...this.steps.map((s, i) => {
          const li = el("li");
          const b = el("button", "", s.title);
          b.type = "button";
          b.addEventListener("click", () => {
            this.stop();
            this.show(i);
            this.run(i + 1);
          });
          li.append(b);
          return li;
        })
      );
      this.place();
      this.show(0);
    }

    /* ----- geometry: grid units become real pixels, so text never shrinks ----- */

    place() {
      const W = this.stage.clientWidth;
      if (!W) return;
      const s = this.scene;
      const tall = (this.tall = W < NARROW);
      const [cols, rows] = tall ? s.gridTall || [s.grid[1], s.grid[0]] : s.grid;
      const rowH = tall ? s.rowTall || 122 : s.row || 140;
      const colW = W / cols;
      let H = s.ring ? 0 : rows * rowH;
      const boxW = clamp(colW * (tall ? 0.92 : 0.84), 74, s.boxWidth || 168);
      this.root.classList.toggle("is-small", s.ring ? tall : boxW < 104);
      for (const id in this.boxes) {
        const b = this.boxes[id];
        if (!s.ring) {
          const [c, r] = tall ? b.tall || [b.at[1], b.at[0]] : b.at;
          b.x = (c + 0.5) * colW;
          b.y = (r + 0.5) * rowH;
        }
        if (s.ring) Object.assign(b, this.onRing(b, W));
        b.el.style.width = b.kind === "key" ? "" : `${s.ring ? clamp(W * 0.2, 70, 116) : boxW * ((tall && b.wideTall) || b.wide || 1)}px`;
        b.el.style.left = `${b.x}px`;
        b.el.style.top = `${b.y}px`;
        b.w = b.el.offsetWidth / 2;
        b.h = b.el.offsetHeight / 2;
        H = Math.max(H, b.y + b.h + 12);
      }
      const probe = this.tags.appendChild(el("div", "df-work"));
      for (const [id, text] of s.works) {
        const b = this.boxes[id];
        probe.textContent = text;
        probe.style.maxWidth = `${this.workWidth(b)}px`;
        H = Math.max(H, b.y + b.h + probe.offsetHeight + 11);
      }
      probe.remove();
      this.stage.style.height = `${H}px`;
      this.wires.setAttribute("viewBox", `0 0 ${W} ${H}`);
      this.wires.replaceChildren();
      if (s.ring) this.wires.append((this.arcs = vec("g", { class: "df-arcs" })));
      this.wires.append((this.base = vec("g", {})));
      this.connect();
      this.hot = vec("g", {});
      this.wires.append(this.hot);
      this.shown = null;
    }

    connect() {
      if (this.scene.ring) return;
      const seen = [...this.scene.links.values()].filter((l) => !this.boxes[l.a].el.hidden && !this.boxes[l.b].el.hidden);
      this.base.replaceChildren(...seen.map((l) => vec("path", { class: "df-wire", d: this.curve(l.a, l.b).d(0, 1) })));
    }

    /** Text inside a box can wrap on a phone. When a box changes size, its connections are redrawn to meet it. */
    fit() {
      let changed = false;
      for (const id in this.boxes) {
        const b = this.boxes[id];
        const h = b.el.offsetHeight / 2;
        if (Math.abs(h - b.h) > 1) (b.h = h), (changed = true);
      }
      if (changed) this.connect();
    }

    /** Position on a ring: 0 degrees is at the top and angles grow clockwise. Keys sit just inside the circle. */
    onRing(b, W) {
      const R = Math.min(W * 0.35, this.scene.ring);
      this.circle = { cx: W / 2, cy: R + 40, R, inner: b.kind === "key" ? R * (this.tall ? 0.46 : 0.6) : R };
      const [x, y] = this.ringPoint(b.deg, this.circle.inner);
      return { x, y, r: this.circle.inner };
    }

    ringPoint(deg, r) {
      const a = (deg * Math.PI) / 180;
      return [this.circle.cx + r * Math.sin(a), this.circle.cy - r * Math.cos(a)];
    }

    /** From a key out to the ring, then clockwise to the server that owns it. */
    clockwise(a, b) {
      const A = this.boxes[a];
      const B = this.boxes[b];
      const { R } = this.circle;
      const turn = (((B.deg - A.deg) % 360) + 360) % 360;
      const stop = Math.max(turn - (Math.min(B.w, B.h * 1.5) / R) * 57.3, turn * 0.5);
      const p0 = this.ringPoint(A.deg, A.r + 16);
      const p1 = this.ringPoint(A.deg, R);
      const at = (t) => (t < 0.2 ? [p0[0] + ((p1[0] - p0[0]) * t) / 0.2, p0[1] + ((p1[1] - p0[1]) * t) / 0.2] : this.ringPoint(A.deg + (stop * (t - 0.2)) / 0.8, R));
      return {
        at,
        d: (from, to) => `M${Array.from({ length: 33 }, (_, i) => at((to * i) / 32).join(" ")).join("L")}`,
        angle: A.deg + stop
      };
    }

    /** Colour every stretch of the ring, and every key, by the server that owns it. */
    paintRing(state) {
      const live = (id) => !["off", "gone"].includes((state[id] || {}).tone);
      const servers = Object.keys(this.boxes).filter((id) => this.boxes[id].kind !== "key" && live(id)).sort((x, y) => this.boxes[x].deg - this.boxes[y].deg);
      this.arcs.replaceChildren(
        ...servers.map((id, i) => {
          const from = this.boxes[servers.at(i - 1)].deg;
          const turn = (((this.boxes[id].deg - from) % 360) + 360) % 360 || 360;
          const pts = Array.from({ length: 41 }, (_, k) => this.ringPoint(from + (turn * k) / 40, this.circle.R).join(" "));
          return vec("path", { class: `df-arc c${this.boxes[id].hue}`, d: `M${pts.join("L")}` });
        })
      );
      for (const id in this.boxes) {
        const b = this.boxes[id];
        const owner = b.kind === "key" ? servers.find((x) => this.boxes[x].deg >= b.deg) || servers[0] : id;
        b.el.classList.add(`c${this.boxes[owner].hue}`);
      }
    }

    /** Work labels are a little wider than their box, but never leave the stage. */
    workWidth(b) {
      return Math.min(b.w * 2 + 12, 2 * Math.min(b.x, this.stage.clientWidth - b.x) - 2);
    }

    /** A connection between two boxes, starting and ending at their edges. */
    curve(a, b) {
      const A = this.boxes[a];
      const B = this.boxes[b];
      const link = this.scene.links.get([a, b].sort().join("~"));
      const bend = (link ? link.bend : 0) * (a < b ? 1 : -1) * (this.tall ? -1 : 1);
      const mx = (A.x + B.x) / 2 - (B.y - A.y) * bend;
      const my = (A.y + B.y) / 2 + (B.x - A.x) * bend;
      const edge = (n, tx, ty) => {
        const dx = tx - n.x || 1e-6;
        const dy = ty - n.y || 1e-6;
        const f = Math.min((n.w + 5) / Math.abs(dx), (n.h + 5) / Math.abs(dy), 0.98); // the target here is the midpoint, so just short of 1
        return [n.x + dx * f, n.y + dy * f];
      };
      const p0 = edge(A, mx, my);
      const p2 = edge(B, mx, my);
      const mix = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      const p1 = bend ? [mx, my] : mix(p0, p2, 0.5);
      const at = (t) => mix(mix(p0, p1, t), mix(p1, p2, t), t);
      return {
        at,
        d: (from, to) => {
          const q = mix(p0, p1, to);
          const e = at(to);
          return `M${p0[0]} ${p0[1]}Q${q[0]} ${q[1]} ${e[0]} ${e[1]}`;
        },
        angle: (Math.atan2(p2[1] - p1[1], p2[0] - p1[0]) * 180) / Math.PI
      };
    }

    /* ----- drawing one moment ----- */

    show(pos) {
      this.pos = clamp(pos, 0, this.steps.length);
      this.draw();
    }

    draw() {
      if (!this.hot) return;
      const N = this.steps.length;
      const cur = this.pos === 0 ? -1 : Math.ceil(this.pos) - 1; // step on screen
      const p = cur < 0 ? 0 : this.pos - cur; // its progress, 0 to 1
      const done = p >= 1;
      const key = `${this.k}/${cur}/${done}`;
      if (key !== this.shown) {
        this.paintState(cur, done);
        this.fit();
        if (!this.shown || this.shown.split("/")[1] !== String(cur)) this.launch(cur);
        this.shown = key;
      }
      for (const f of this.flying) f.update(p, done);
      this.seek.value = this.pos;
      this.seek.style.setProperty("--done", `${(this.pos / N) * 100}%`);
      this.backBtn.disabled = this.pos === 0;
      this.nextBtn.disabled = this.pos >= N && !this.timer;
      this.playBtn.textContent = this.playing ? "Pause" : this.pos >= N ? "Replay" : "Play";
    }

    /** What every box holds once the first `cur` steps have happened. */
    stateAt(cur, done) {
      const c = this.scene.cases[this.k];
      const state = {};
      const meters = { ...(c.meter || {}) };
      patch(state, c.start);
      for (let i = 0; i <= cur; i++) {
        patch(state, this.steps[i].first);
        if (i < cur || done) {
          patch(state, this.steps[i].set);
          Object.assign(meters, this.steps[i].meter);
        }
      }
      return { state, meters };
    }

    paintState(cur, done) {
      const { state, meters } = this.stateAt(cur, done);
      const step = this.steps[cur];
      const busy = new Set(step ? [...step.moves.flatMap((m) => [m.from, m.to]), ...[step.first, step.set].flatMap((x) => Object.keys(x || {}).filter((id) => Object.values(x[id]).some(Boolean)))] : []);
      for (const id in this.boxes) {
        const b = this.boxes[id];
        const v = state[id] || {};
        b.el.className = `df-node${v.tone ? ` is-${v.tone}` : ""}${busy.has(id) ? " is-live" : busy.size ? " is-aside" : ""}`;
        b.badge.textContent = v.badge || "";
        b.note.textContent = v.note || b.sub || "\u00a0";
        if (b.slots && b.holds) {
          const held = (v.store || []).map((t) => el("span", t.startsWith("~") ? "df-chip is-dim" : "df-chip", t.replace(/^~/, "")));
          b.store.replaceChildren(...(held.length ? held : [el("span", "df-chip is-empty", "empty")]));
        }
      }
      if (this.scene.ring) this.paintRing(state);
      for (const id in this.meters) {
        const m = this.scene.meters[id];
        const v = meters[id];
        const text = typeof v === "number" ? v.toLocaleString("en-US") : v;
        const next = v == null ? m.blank || "0" : m.unit ? `${text} ${m.unit}` : text;
        if (this.meters[id].textContent !== next) this.meters[id].textContent = next;
        this.meters[id].classList.toggle("is-hot", m.warn != null && +v >= m.warn);
      }
      this.count.textContent = step ? `Step ${cur + 1} of ${this.steps.length}` : `${this.steps.length} steps. Press Next to begin.`;
      const line = step ? (step.phase ? `${step.phase}. ${step.say}` : step.say) : this.scene.cases[this.k].intro || this.scene.intro || "Press Play to watch, or Next to go one step at a time.";
      if (this.say.textContent !== line) this.say.textContent = line;
      if (!this.asking) this.askBox.replaceChildren(...this.verdict(cur));
      [...this.list.children].forEach((li, i) => {
        li.className = i < cur || (i === cur && done) ? "is-done" : "";
        li.firstChild.setAttribute("aria-current", i === cur ? "step" : "false");
      });
    }

    /** Create the moving labels, the lit part of each connection and the resting tags for one step. */
    launch(cur) {
      this.flight.replaceChildren();
      this.tags.replaceChildren();
      this.hot.replaceChildren();
      const W = this.stage.clientWidth;
      const moves = cur < 0 ? [] : this.steps[cur].moves;
      this.flying = moves.map((m) => {
        const local = (p) => clamp((p - m.t0) / (m.t1 - m.t0), 0, 1);
        if (m.from === m.to) {
          const n = this.boxes[m.from];
          const w = el("div", "df-work");
          w.append(el("i"), el("span", "", m.label));
          w.style.left = `${n.x}px`;
          w.style.top = `${n.y + n.h + 7}px`;
          w.style.maxWidth = `${this.workWidth(n)}px`;
          this.tags.append(w);
          return { update: (p) => w.style.setProperty("--done", `${local(p) * 100}%`) };
        }
        const c = this.scene.ring ? this.clockwise(m.from, m.to) : this.curve(m.from, m.to);
        const lit = vec("path", { class: `df-lit is-${m.kind}`, d: "" });
        const tip = vec("path", { class: `df-tip is-${m.kind}`, d: "M-11 -7 1 0-11 7z", style: "opacity:0" });
        this.hot.append(lit, tip);
        const ring = this.scene.ring ? ` is-ring c${this.boxes[m.to].hue}` : ""; // on a ring the key itself travels
        if (ring) for (const x of [lit, tip]) x.classList.add("is-ring");
        const token = el("div", `df-token is-${m.kind}${ring}`, m.label);
        const tag = el("div", `df-tag is-${m.kind}`, m.label);
        const dots = Array.from({ length: m.burst - 1 }, () => el("i", `df-dot is-${m.kind}`));
        this.flight.append(...dots, token);
        this.tags.append(tag);
        const half = token.offsetWidth / 2;
        const put = (node, t, pad) => {
          const [x, y] = c.at(t);
          node.style.transform = `translate(${clamp(x, pad, W - pad)}px, ${y}px) translate(-50%, -50%)`;
        };
        put(tag, 0.5, half + 4);
        const end = c.at(1);
        tip.setAttribute("transform", `translate(${end[0]} ${end[1]}) rotate(${c.angle})`);
        return {
          update: (p, done) => {
            const t = ease(local(p));
            const on = p > m.t0 || (m.t0 === 0 && p > 0);
            const landed = local(p) >= 1;
            lit.setAttribute("d", on ? c.d(0, Math.max(t, 0.001)) : "");
            tip.style.opacity = landed ? 1 : 0;
            tag.classList.toggle("is-on", landed && !ring);
            token.style.opacity = on && !landed ? clamp(Math.min(t, 1 - t) * 14, 0.15, 1) : 0;
            put(token, t, half + 4);
            dots.forEach((dot, i) => {
              const u = clamp(ease(clamp(local(p) * 1.35 - (i + 1) * 0.05, 0, 1)), 0, 1);
              dot.style.opacity = u > 0 && u < 1 ? 1 : 0;
              put(dot, u, 6);
            });
          }
        };
      });
    }

    /* ----- moving through time ----- */

    /** Animate from the current position to `target`, then stop or keep playing. */
    run(target, then) {
      cancelAnimationFrame(this.raf);
      if (calm.matches) {
        this.show(target);
        if (then) then();
        return;
      }
      let last = null;
      const parts = Math.max(1, new Set((this.steps[target - 1] || { moves: [] }).moves.map((m) => m.t0)).size);
      const tick = (now) => {
        if (last != null) this.show(Math.min(target, this.pos + ((now - last) * this.speed) / (TRAVEL * (parts > 1 ? parts * 0.8 : 1))));
        last = now;
        if (this.pos < target) this.raf = requestAnimationFrame(tick);
        else {
          this.raf = 0;
          this.draw();
          if (then) then();
        }
      };
      this.raf = requestAnimationFrame(tick);
    }

    play() {
      if (this.pos >= this.steps.length) this.show(0);
      let skip = this.asking; // pressing Play while a question is open means "skip it"
      this.asking = false;
      this.playing = true;
      const go = () => {
        const target = Math.floor(this.pos + 1e-6) + 1;
        if (!this.playing) return;
        if (this.steps[target - 1].ask && !skip && !this.answers.has(`${this.k}/${target - 1}`)) {
          this.stop();
          return this.ask(target - 1, true);
        }
        skip = false;
        this.run(target, () => {
          if (target >= this.steps.length) return this.stop();
          const rest = Math.max(700, countWords(this.steps[target - 1].say) * READ - TRAVEL);
          this.timer = setTimeout(() => {
            this.timer = 0;
            go();
          }, rest / this.speed);
        });
      };
      go();
      this.draw();
    }

    stop() {
      this.playing = false;
      this.asking = false;
      cancelAnimationFrame(this.raf);
      clearTimeout(this.timer);
      this.raf = this.timer = 0;
      if (this.hot) this.draw();
    }

    toggle() {
      if (this.playing) this.stop();
      else this.play();
    }

    next() {
      const pending = this.asking;
      if (this.raf) this.show(Math.ceil(this.pos)); // finish the step in progress first
      this.stop();
      const i = Math.floor(this.pos + 1e-6);
      if (i >= this.steps.length) return;
      const step = this.steps[i];
      if (step.ask && !pending && !this.answers.has(`${this.k}/${i}`)) return this.ask(i);
      this.run(i + 1);
    }

    back() {
      this.stop();
      this.show(Math.ceil(this.pos) - 1);
    }

    playWhenSeen() {
      const io = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          io.disconnect();
          if (this.pos === 0) this.play();
        },
        { threshold: 0.5 }
      );
      io.observe(this.stage);
    }

    /* ----- predict before you look ----- */

    ask(i, resume) {
      const q = this.steps[i].ask;
      this.asking = true;
      const row = el("div", "df-options");
      q.options.forEach((text, n) => {
        const b = el("button", "df-option", text);
        b.type = "button";
        b.addEventListener("click", () => {
          this.answers.set(`${this.k}/${i}`, n);
          this.asking = false;
          this.shown = null;
          if (resume) this.play();
          else this.run(i + 1);
        });
        row.append(b);
      });
      this.askBox.replaceChildren(el("p", "df-q", q.q), row);
      row.firstChild.focus({ preventScroll: true });
    }

    verdict(cur) {
      const n = this.answers.get(`${this.k}/${cur}`);
      if (n == null) return [];
      const q = this.steps[cur].ask;
      const right = n === q.answer;
      const p = el("p", `df-verdict ${right ? "is-right" : "is-wrong"}`);
      p.append(el("b", "", right ? "Right. " : `You said “${q.options[n]}”. `), q.why);
      return [p];
    }

    key(e) {
      if (e.target.matches("input, select, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
      const onButton = e.target.matches("button");
      const act = {
        ArrowRight: () => this.next(),
        ArrowLeft: () => this.back(),
        Home: () => (this.stop(), this.show(0)),
        End: () => (this.stop(), this.show(this.steps.length)),
        " ": onButton ? null : () => this.toggle(),
        k: () => this.toggle()
      }[e.key];
      if (!act) return;
      e.preventDefault();
      act();
    }

    destroy() {
      this.stop();
      this.resize.disconnect();
      this.root.remove();
    }
  }

  /* ---------- turning a lesson's existing Mermaid sequence diagram into a scene ---------- */

  const clean = (s) => s.replace(/<br\s*\/?>/gi, " ").replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "").replace(/\s+/g, " ").trim();
  const brief = (s) => {
    const cut = s.split(/\s*[([{]/)[0].trim() || s;
    return cut.length > 24 ? `${cut.slice(0, 23).trimEnd()}…` : cut;
  };
  const guessKind = (s) =>
    /\b(db|database|postgres|mysql|store|storage|cassandra|spanner)\b/i.test(s) ? "db"
    : /\b(cache|redis|memcached)\b/i.test(s) ? "cache"
    : /\b(queue|kafka|topic|broker|bus)\b/i.test(s) ? "queue"
    : /\b(client|browser|user|app|mobile)\b/i.test(s) ? "client"
    : /\b(worker|consumer)\b/i.test(s) ? "worker"
    : /\b(node|replica|leader|follower)\b/i.test(s) ? "node"
    : "service";

  function readSequence(src) {
    const names = new Map();
    const root = [];
    const stack = [root];
    const use = (id) => names.has(id) || names.set(id, id);
    for (const raw of src.split("\n")) {
      const line = raw.trim();
      let m;
      if (!line || line === "sequenceDiagram" || line.startsWith("%%") || /^(autonumber|activate|deactivate)\b/.test(line)) continue;
      if ((m = /^(?:participant|actor)\s+(\w+)(?:\s+as\s+(.*))?$/.exec(line))) names.set(m[1], clean(m[2] || m[1]));
      else if ((m = /^note\s+(?:over|left of|right of)\s+[\w,\s]+:\s*(.*)$/i.exec(line))) stack.at(-1).push({ note: clean(m[1]) });
      else if ((m = /^(alt|opt|loop|par|critical|break|rect)\b\s*(.*)$/.exec(line))) {
        const block = { type: m[1], branches: [{ name: clean(m[2]), items: [] }] };
        stack.at(-1).push(block);
        stack.push(block.branches[0].items);
        block.depth = stack.length;
      } else if ((m = /^(else|and|option)\b\s*(.*)$/.exec(line))) {
        stack.pop();
        const block = stack.at(-1).at(-1);
        block.branches.push({ name: clean(m[2]), items: [] });
        stack.push(block.branches.at(-1).items);
      } else if (line === "end") stack.pop();
      else if ((m = ARROW.exec(line))) {
        use(m[1]);
        use(m[3]);
        stack.at(-1).push({ from: m[1], to: m[3], arrow: m[2], text: clean(m[5]) });
      }
    }
    return { names, root };
  }

  /** An "alt" block is a choice, so each branch becomes a case the learner can pick. */
  function branchesOf(items, name) {
    const i = items.findIndex((x) => x.type === "alt");
    const flat = (list) => list.flatMap((x) => (x.branches ? x.branches.flatMap((b) => flat(b.items)) : [x]));
    if (i < 0) return [{ name, items: flat(items) }];
    return items[i].branches.map((b) => ({ name: b.name || name, items: [...flat(items.slice(0, i)), ...flat(b.items), ...flat(items.slice(i + 1))] }));
  }

  /** Neighbouring messages that clearly happen together (same sender, or replies to the same box) share a step. */
  function stepsOf(items, names) {
    const groups = [];
    let phase = null;
    for (const m of items) {
      if (m.note != null) {
        if (phase) groups.push({ phase, list: [] });
        phase = m.note;
        continue;
      }
      const g = groups.at(-1);
      const f = g && g.list[0];
      const self = m.from === m.to;
      const reply = m.arrow.startsWith("--");
      const joins =
        f && !phase && f.arrow === m.arrow && (f.from === f.to) === self &&
        (self ? f.text === m.text && g.list.every((x) => x.from !== m.from)
        : f.from === m.from && f.text === m.text && g.list.every((x) => x.to !== m.to) ? true
        : reply && f.to === m.to && g.list.every((x) => x.from !== m.from));
      if (joins) g.list.push(m);
      else {
        groups.push({ phase, list: [m] });
        phase = null;
      }
    }
    if (phase) groups.push({ phase, list: [] });
    const label = (id) => names.get(id);
    return groups.map(({ phase: ph, list }) => {
      if (!list.length) return { title: ph, say: `${ph}.` };
      const f = list[0];
      const same = list.every((x) => x.text === f.text);
      const froms = listOf([...new Set(list.map((x) => label(x.from)))]);
      const tos = listOf([...new Set(list.map((x) => label(x.to)))]);
      const say =
        f.from === f.to ? `${froms}: ${f.text}.`
        : !same ? `${list.map((x) => `${label(x.from)} answers “${x.text}”`).join(", ")}.`
        : f.arrow.startsWith("--") ? `${froms} ${list.length > 1 && f.to === list[1].to ? "answer" : "answers"} “${f.text}”.`
        : `${froms} sends “${f.text}” to ${tos}.`;
      const bad = (t) => /\b(no|fail\w*|error|roll ?back|abort\w*|timeout|reject\w*|crash\w*)\b/i.test(t);
      return {
        title: same ? brief(f.text) : list.map((x) => brief(x.text)).join(", "),
        phase: ph || undefined,
        say,
        do: [{ par: list.map((x) => `${x.from}${x.from !== x.to && bad(x.text) ? "-x" : x.arrow}${x.to}: ${x.from === x.to ? x.text : brief(x.text)}`) }]
      };
    });
  }

  function fromMermaid({ sources, ...meta }) {
    const names = new Map();
    const cases = sources.flatMap(({ src, name }) => {
      const parsed = readSequence(src);
      parsed.names.forEach((v, k) => names.set(k, v));
      return branchesOf(parsed.root, name).map((b) => ({ name: b.name, steps: stepsOf(b.items, parsed.names) }));
    });
    // Layout: a box that talks to all others becomes the hub; otherwise boxes sit in reading order.
    const ids = [...names.keys()];
    const near = new Map(ids.map((id) => [id, new Set()]));
    for (const c of cases) for (const s of c.steps) for (const d of s.do || []) for (const t of d.par) {
      const [m] = parseSend(t);
      if (m.from !== m.to) near.get(m.from).add(m.to), near.get(m.to).add(m.from);
    }
    const hub = ids.length > 2 ? ids.find((id) => near.get(id).size === ids.length - 1) : null;
    const nodes = {};
    ids.forEach((id) => {
      const others = ids.filter((x) => x !== hub);
      const k = others.indexOf(id);
      const at = hub ? (id === hub ? [0, (others.length - 1) / 2] : [2, k]) : [k * 1.35, ids.length > 3 && k % 2 ? 1 : 0];
      nodes[id] = { label: names.get(id), kind: guessKind(names.get(id)), at };
    });
    return { ...meta, nodes, cases, row: meta.row || 150 };
  }

  /* ---------- mounting ---------- */

  function mount(host, scene, options) {
    return new Player(host, scene.sources ? fromMermaid(scene) : scene, options);
  }

  /**
   * <p class="dataflow" data-scene="caching"><a href="...">Watch this lesson move</a></p>
   * On GitHub the link stays a link. On the site this script replaces it with the player
   * as soon as it comes near the screen.
   */
  function autoMount(root = document) {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          io.unobserve(e.target);
          fetch(`${HOME}scenes/${e.target.dataset.scene}.json`)
            .then((r) => r.json())
            .then((scene) => mount(e.target, scene))
            .catch((err) => console.error("dataflow:", err)); // the placeholder's own text stays readable
        }
      },
      { rootMargin: "400px" }
    );
    root.querySelectorAll(".dataflow[data-scene]").forEach((n) => io.observe(n));
  }

  window.Dataflow = { mount, fromMermaid, autoMount };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => autoMount());
  else autoMount();
})();
