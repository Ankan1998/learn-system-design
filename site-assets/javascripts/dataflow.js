/**
 * Dataflow player: boxes stay put, data moves between them.
 *
 * One script, no dependencies. scripts/build_docs.py puts a lesson's flow.json
 * into its page, as JSON inside a <div class="dataflow">, and this script turns
 * that block into the player. scripts/update_flows.py checks every flow.json, so
 * a broken scene fails the build, not the reader.
 *
 * A scene is plain data:
 *
 *   title, idea      heading of the animation, and one line about it for the gallery
 *   grid, gridTall   [columns, rows] on a wide screen, and on a phone
 *   row, rowTall     height of one row in pixels
 *   ring             radius of a circle to put the boxes on, instead of a grid
 *   nodes            id: { label, kind (icon), sub, at: [column, row], tall: [column, row],
 *                          wideTall (how much wider on a phone), slots, slotsTall (room for items),
 *                          gauge: { max, unit }; on a ring instead: deg, hue (1 to 5), and for
 *                          keys depth, depthTall (how far from the centre, 0 to 1) }
 *   meters           id: { label, unit, blank, warn }
 *   bend, bendTall   "a~b": how far the line between two boxes curves
 *   cases            the "what if" choices, each a list of steps
 *
 * A case has a name, an intro, the start state, its steps, and a closing "why"
 * question. Optional: layout (its own grid, rows, positions and boxWidth, and narrow,
 * the width in pixels below which it uses the phone positions), panels (labelled frames
 * around some of the boxes, to compare two designs), axis (a time line).
 *
 * A step has a title, a caption ("say") and any of these:
 *
 *   do      messages, in Mermaid's arrow notation, which the lessons already use:
 *             "app->>cache: GET user:42"        request
 *             "cache-->>app: nil"               reply
 *             "db-xapp: timeout"                failure
 *             "n1->>n2,n3,n4: RequestVote"      one message to several boxes at once
 *             "client->>app *8: 1,000 requests" a burst
 *             "n1->>n1: append to log"          work inside one box
 *           A list plays one after the other; a list inside the list plays together.
 *   first   what changes in the boxes as the step begins
 *   set     what changes once the messages have landed
 *   meter   new values of the counters, once the messages have landed
 *   time    where the time line stands at the end of the step
 *   ask     a question to answer before the step plays: { q, options, answer, why }
 *
 * A box can change its note, badge, tone (good, bad, off, gone, or plain for a key
 * whose server is not known yet), store (add, drop) and level (the filling of its
 * gauge, which glides during the step).
 *
 * Everything on screen is a pure function of (case, position), so stepping
 * back, seeking and replaying never drift out of sync.
 */
(() => {
  "use strict";

  const SVG = "http://www.w3.org/2000/svg";
  const TRAVEL = 1150; // ms for a message to cross a connection at normal speed
  const READ = 215; // ms per caption word while playing
  const NARROW = 640; // px: below this the picture runs top to bottom instead of left to right
  const SPEEDS = [0.5, 1, 1.5, 2];
  const ARROW = /^\s*([\w,\s]+?)\s*(-->>|->>|-x)\s*([\w,\s]+?)\s*(?:\*(\d+))?\s*:\s*(.*)$/;

  const ICONS = {
    client: "M3 5h18v11H3zM8 20h8M12 16v4",
    service: "M4 4h16v7H4zM4 13h16v7H4zM8 7.5h.01M8 16.5h.01",
    cache: "M13 3 5 14h6l-1 7 8-11h-6z",
    db: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
    queue: "M3 7h5v10H3zM9.5 7h5v10h-5zM16 7h5v10h-5z",
    worker: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1",
    node: "M12 3 20 7.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5",
    alert: "M12 4 3 20h18zM12 10v4M12 17h.01",
    bucket: "M5 9h14l-1.6 11H6.6zM6.5 9a5.5 5.5 0 0 1 11 0",
    breaker: "M3 12h4M17 12h4M7 8h10v8H7z",
    lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
    globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3.6 4 3.6 14 0 18M12 3c-3.6 4-3.6 14 0 18",
    clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3.5 2",
    user: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20.5c.4-4 3.4-6 7.5-6s7.1 2 7.5 6",
    phone: "M7 2.5h10v19H7zM10.5 18.5h3",
    balancer: "M3 12h5M8 12l6-7h7M8 12h13M8 12l6 7h7",
    gateway: "M4 21V4h16v17M9 21V10h6v11M2 21h20",
    cloud: "M7 18.5a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 11a3.8 3.8 0 0 1-.5 7.5z",
    doc: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
    folder: "M3 6h7l2 2.5h9V20H3z",
    log: "M4 5h16M4 9.7h16M4 14.3h16M4 19h9",
    chart: "M4 3v17h17M8.5 16v-4M13 16V7M17.5 16v-6.5",
    search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.3 15.3 21 21",
    shield: "M12 3l8 3v5.5c0 4.8-3.2 8-8 9.5-4.8-1.5-8-4.7-8-9.5V6z",
    secret: "M7.5 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM11 12h10v3.5M17 12v2.5",
    chip: "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
    video: "M3 5h18v14H3zM10 9v6l5-3z",
    bell: "M6 17v-6a6 6 0 0 1 12 0v6M4 17h16M10.5 20.5h3",
    mail: "M3 6h18v13H3zM3 7l9 7 9-7",
    card: "M3 5.5h18v13H3zM3 10h18M6.5 15h4",
    cart: "M3 4h2.5l2.5 11h10l2-7.5H6.3M9 19.5h.01M17 19.5h.01",
    pin: "M12 21.5c4.3-4.8 6.5-8.3 6.5-11.5a6.5 6.5 0 1 0-13 0c0 3.2 2.2 6.7 6.5 11.5zM12 7.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6",
    car: "M3.5 17v-4l2.2-6h12.6l2.2 6v4zM3.5 13h17M7 17v2.5M17 17v2.5"
  };

  const INK = document.createElement("canvas").getContext("2d"); // measures words that are not on screen yet
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  const swap = ([a, b]) => [b, a];
  const countWords = (s) => s.trim().split(/\s+/).length;
  const bare = (s) => s.replace(/^~/, ""); // "~order 789" is an item shown as hidden or not final
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  /**
   * Set a text a little smaller, if `need` pixels do not fit into `room`. That happens where the web
   * font comes late or not at all: the bold Arial that stands in for it is 6% wider.
   */
  const squeeze = (e, need, room) => {
    if (need > room) e.style.fontSize = `${parseFloat(getComputedStyle(e).fontSize) * Math.max(0.8, (room / need) * 0.98)}px`;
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
    const kind = m[2] === "-x" ? "bad" : m[2] === "-->>" ? "res" : "req";
    const out = [];
    for (const from of ids(m[1])) for (const to of ids(m[3])) out.push({ from, to, kind, burst: +(m[4] || 1), label: m[5].trim() });
    return out;
  }

  /**
   * Give every step its list of moves, with start and end times inside the step, and every case
   * the lines it draws and the boxes it uses. A box that a case never touches stays out of the picture.
   */
  function prepare(scene) {
    for (const c of scene.cases) {
      const used = new Set(scene.ring ? Object.keys(scene.nodes) : Object.keys(c.start || {}));
      c.links = new Map();
      c.works = [];
      for (const s of c.steps) {
        const parts = s.do == null ? [] : [].concat(s.do);
        s.moves = parts.flatMap((part, i) => [].concat(part).flatMap(parseSend).map((m) => ({ ...m, t0: i / parts.length, t1: (i + 1) / parts.length })));
        for (const m of s.moves) {
          used.add(m.from).add(m.to);
          if (m.from === m.to) c.works.push([m.from, m.label]);
          else c.links.set([m.from, m.to].sort().join("~"), [m.from, m.to].sort());
        }
        for (const change of [s.first, s.set]) for (const id in change || {}) used.add(id);
      }
      for (const id of used) if (!scene.nodes[id]) throw new Error(`"${id}" is not a box in "${scene.title}"`);
      c.used = used;
      // When the time line stands still, a step ends at the time the one before it did.
      if (c.axis) c.times = c.steps.reduce((t, s) => [...t, s.time ?? t.at(-1)], [c.axis.from || 0]);
    }
    return scene;
  }

  /** Apply a patch such as {cache: {add: ["user:42"], note: "hit"}} to the state of the boxes. */
  function patch(state, change) {
    for (const id in change || {}) {
      const n = (state[id] = { store: [], ...state[id] });
      const { add, drop, ...rest } = change[id];
      Object.assign(n, rest);
      if (drop) n.store = n.store.filter((x) => !drop.includes(bare(x)));
      // An item that is there already keeps its place, so "~order 789" only changes how it looks.
      for (const y of add || []) n.store = n.store.some((x) => bare(x) === bare(y)) ? n.store.map((x) => (bare(x) === bare(y) ? y : x)) : [...n.store, y];
    }
  }

  /* ---------- the player ---------- */

  class Player {
    constructor(host, scene) {
      this.scene = prepare(structuredClone(scene));
      this.pos = 0;
      this.speed = 1;
      this.answers = new Map(); // "case/step" -> the option the reader chose
      this.compared = new Set(); // cases whose closing answer has been opened
      this.reached = this.scene.cases.map(() => -1); // the furthest step the reader has seen in each case
      this.build(host);
      this.setCase(0);

      const again = () => (this.place(), this.draw());
      this.resize = new ResizeObserver(() => {
        if (this.stage.clientWidth === this.width) return;
        requestAnimationFrame(again);
      });
      this.resize.observe(this.stage);
      // Boxes are measured, so a web font that arrives late means measuring again.
      if (document.fonts) document.fonts.addEventListener("loadingdone", again);
      this.view = new IntersectionObserver(([e]) => {
        if (!e.isIntersecting && this.playing) this.stop();
        document.body.classList.toggle("df-on-screen", e.isIntersecting);
      });
      this.view.observe(this.root);
    }

    get steps() {
      return this.case.steps;
    }

    build(host) {
      const s = this.scene;
      const root = (this.root = el("div", "df"));
      root.setAttribute("role", "group");
      root.setAttribute("aria-label", `Animated walk-through: ${s.title}`);
      root.tabIndex = -1; // a click on the picture makes the keys work

      const button = (cls, label, act) => {
        const b = el("button", cls, label);
        b.type = "button";
        b.addEventListener("click", act);
        return b;
      };

      const top = el("div", "df-top");
      this.caseButtons = s.cases.map((c, i) => button("df-case", c.name, () => this.setCase(i)));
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
          this.meters[id] = { box, dd };
        }
        top.append(dl);
      }

      this.stage = el("div", "df-stage");
      this.stage.setAttribute("role", "img");
      this.frames = el("div", "df-frames");
      this.wires = vec("svg", { class: "df-wires", "aria-hidden": "true" });
      this.stage.append(this.frames, this.wires);
      this.boxes = {};
      for (const id in s.nodes) {
        const n = s.nodes[id];
        const b = el("div", "df-node");
        if (n.kind === "key") b.dataset.key = "";
        const head = el("div", "df-head");
        const icon = vec("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
        icon.append(vec("path", { d: ICONS[n.kind] || ICONS.node }));
        const name = el("b", "", n.label);
        head.append(icon, name);
        const badge = el("span", "df-badge");
        const note = el("div", "df-note");
        const gauge = el("div", "df-gauge");
        const [fill, read] = [el("i"), el("span")];
        gauge.append(fill, read);
        const store = el("div", "df-store");
        b.append(head, badge, note, gauge, store);
        this.stage.append(b);
        this.boxes[id] = { el: b, name, badge, note, gauge, fill, read, store };
      }
      this.flight = el("div", "df-flight");
      this.tags = el("div", "df-tags");
      this.stage.append(this.flight, this.tags);
      this.axis = el("div", "df-axis");
      this.axis.setAttribute("aria-hidden", "true"); // the captions name the times

      const text = (this.text = el("div", "df-text"));
      this.count = el("span", "df-count");
      this.say = el("p", "df-say");
      this.say.setAttribute("aria-live", "polite");
      text.append(this.count, this.say);

      const bar = el("div", "df-bar");
      this.backBtn = button("df-btn", "Back", () => this.back());
      this.nextBtn = button("df-btn df-main", "Next", () => this.next());
      this.playBtn = button("df-btn", "Play", () => this.toggle());
      this.seek = el("input", "df-seek");
      Object.assign(this.seek, { type: "range", min: 0, step: "any" });
      this.seek.setAttribute("aria-label", "Position in the walk-through");
      this.seek.addEventListener("input", () => {
        this.stop();
        this.show(+this.seek.value);
      });
      this.speedBtn = button("df-btn df-speed", "", () => this.setSpeed(SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length]));
      this.setSpeed(1);
      bar.append(this.backBtn, this.nextBtn, this.playBtn, this.seek, this.speedBtn);

      // Questions open below the controls, so the buttons never move under the reader's finger.
      this.tell = el("div", "df-tell");
      this.tell.setAttribute("aria-live", "polite");
      this.askBox = el("div", "df-ask");
      this.list = el("ol", "df-steps");
      const main = el("div", "df-mainside");
      main.append(top, this.stage, this.axis, text, bar, this.tell, this.askBox);
      root.append(main, this.list);
      root.addEventListener("keydown", (e) => this.key(e));
      host.replaceChildren(root);
    }

    setSpeed(speed) {
      this.speed = speed;
      this.speedBtn.textContent = `${speed}×`;
      this.speedBtn.setAttribute("aria-label", `Speed ${speed} times. Press to change`);
    }

    setCase(k) {
      if (this.case) this.stop();
      const c = (this.case = this.scene.cases[k]);
      this.k = k;
      this.pos = 0;
      this.caseButtons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === k)));
      const counted = [c, ...c.steps].flatMap((x) => Object.keys(x.meter || {}));
      for (const id in this.meters) this.meters[id].box.hidden = !counted.includes(id);
      const changes = [c.start, ...c.steps.flatMap((s) => [s.first, s.set])].filter(Boolean);
      const touches = (id, ...keys) => changes.some((x) => x[id] && keys.some((key) => key in x[id]));
      for (const id in this.boxes) {
        const b = this.boxes[id];
        b.el.hidden = !c.used.has(id);
        b.store.hidden = !(b.holds = !!this.scene.nodes[id].slots && touches(id, "add", "drop", "store"));
        b.gauge.hidden = !(b.gauged = touches(id, "level"));
        b.note.hidden = !this.scene.nodes[id].sub && !touches(id, "note");
      }
      this.stage.setAttribute("aria-label", `Diagram: ${[...c.used].map((id) => this.scene.nodes[id].label).join(", ")}`);
      this.frames.replaceChildren(...(c.panels || []).map((p) => el("div", "df-panel", p.label)));
      this.buildAxis();
      this.seek.max = this.steps.length;
      this.list.replaceChildren(
        ...this.steps.map((s, i) => {
          const li = el("li");
          const b = el("button");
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

    /** No word of a name is broken in two. A hyphen is a fine place for a new line. */
    keepWhole(name) {
      name.style.fontSize = "";
      const text = name.firstChild;
      const longest = Math.max(0, ...[...text.data.matchAll(/[^\s-]+-?/g)].map((word) => {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        const parts = [...range.getClientRects()];
        return parts.length > 1 ? parts.reduce((sum, r) => sum + r.width, 0) : 0;
      }));
      squeeze(name, longest, name.clientWidth);
    }

    /** Where a box sits, in grid units. A case may move it, and a phone has its own positions. */
    spot(id) {
      const own = this.case.layout || {};
      const node = this.scene.nodes[id];
      const moved = (own.at || {})[id];
      const at = moved || node.at;
      return !this.tall ? at : (own.tall || {})[id] || (!moved && node.tall) || swap(at);
    }

    place() {
      const W = (this.width = this.stage.clientWidth);
      if (!W) return;
      const s = this.scene;
      const own = this.case.layout || {};
      const tall = (this.tall = W < (own.narrow || NARROW));
      const wide = own.grid || s.grid || [1, 0];
      const [cols] = !tall ? wide : own.gridTall || (!own.grid && s.gridTall) || swap(wide);
      const rowH = tall ? own.rowTall || s.rowTall || 122 : own.row || s.row || 140;
      const colW = W / cols;
      const boxW = (!tall && own.boxWidth) || clamp(colW * (tall ? 0.92 : 0.84), Math.min(74, colW - 4), 168);
      this.root.classList.toggle("is-small", s.ring ? tall : boxW < 144);
      this.root.classList.toggle("is-tiny", W < 300);

      const shown = Object.keys(this.boxes).filter((id) => !this.boxes[id].el.hidden).map((id) => [id, this.boxes[id], s.nodes[id]]);
      for (const [id, b, n] of shown) {
        if (s.ring) Object.assign(b, this.onRing(n, W));
        else [b.x, b.y] = this.spot(id).map((v, i) => (v + 0.5) * (i ? rowH : colW));
        b.el.style.width = n.kind === "key" ? "" : `${s.ring ? clamp(W * 0.2, 66, 116) : boxW * ((tall && (own.wideTall || {})[id]) || (tall && n.wideTall) || 1)}px`;
        b.el.style.left = `${b.x}px`;
        b.store.style.minHeight = `${((tall && n.slotsTall) || n.slots || 0) * 27 - 3}px`;
        this.keepWhole(b.name);
        b.w = b.el.offsetWidth / 2;
        b.most = 0;
      }

      // A box can grow while a case plays, so the stage gets the height of its tallest moment.
      for (let i = -1; i < this.steps.length; i++) {
        for (const done of [false, true]) {
          this.paintBoxes(this.stateAt(i, done).state);
          for (const [, b] of shown) b.most = Math.max(b.most, b.el.offsetHeight / 2);
        }
      }
      for (const [, b] of shown) b.h = b.most;
      const frames = (this.case.panels || []).map((p) => {
        const held = p.holds.map((id) => this.boxes[id]);
        const side = (of) => Math.max(...held.map(of));
        return { left: Math.max(1, -side((b) => b.w - b.x) - 12), right: Math.min(W - 1, side((b) => b.x + b.w) + 12), top: -side((b) => b.most - b.y) - 38, bottom: side((b) => b.y + b.most) + 12 };
      });
      for (const f of frames) (f.top = Math.min(...frames.map((x) => x.top))), (f.bottom = Math.max(...frames.map((x) => x.bottom))); // side by side, so equally tall
      // No empty strip above the highest box, only room for its badge.
      const lift = s.ring ? 0 : Math.min(...shown.map(([, b]) => b.y - b.most - 16), ...frames.map((f) => f.top - 2));
      for (const [, b] of shown) b.el.style.top = `${(b.y -= lift)}px`;
      frames.forEach((f, i) => Object.assign(this.frames.children[i].style, { left: `${f.left}px`, top: `${f.top - lift}px`, width: `${f.right - f.left}px`, height: `${f.bottom - f.top}px` }));
      let H = Math.max(...shown.map(([, b]) => b.y + b.most + 8), ...frames.map((f) => f.bottom - lift + 2));
      const probe = this.tags.appendChild(el("div", "df-work"));
      for (const [id, words] of this.case.works) {
        const b = this.boxes[id];
        probe.textContent = words;
        probe.style.maxWidth = `${this.workWidth(b)}px`;
        H = Math.max(H, b.y + b.most + probe.offsetHeight + 11);
      }
      probe.remove();
      this.stage.style.height = `${H}px`;

      // The words in a time line fit their bar once it has its full length.
      const { axis } = this.case;
      for (const { bar, a, b } of this.spans) {
        const words = bar.firstChild;
        words.style.fontSize = "";
        const { fontWeight, fontSize, fontFamily } = getComputedStyle(words);
        INK.font = `${fontWeight} ${fontSize} ${fontFamily}`;
        squeeze(words, INK.measureText(words.textContent).width, (bar.parentNode.clientWidth * (b - a)) / (axis.to - (axis.from || 0)) - 13);
      }

      // The caption keeps the height of its longest text, so the controls below it stay put.
      const line = this.text.appendChild(el("p", "df-say df-probe"));
      line.setAttribute("aria-hidden", "true");
      this.say.style.minHeight = `${Math.max(...[-1, ...this.steps.keys()].map((i) => ((line.textContent = this.caption(i)), line.offsetHeight)))}px`;
      line.remove();

      this.wires.setAttribute("viewBox", `0 0 ${W} ${H}`);
      this.wires.replaceChildren();
      if (s.ring) this.wires.append((this.arcs = vec("g", { class: "df-arcs" })));
      this.wires.append((this.base = vec("g", {})), (this.hot = vec("g", {})));
      this.connect();
      this.shown = null;
    }

    connect() {
      if (this.scene.ring) return;
      this.lines = [...this.case.links.values()].map((ends) => [ends, vec("path", { class: "df-wire", d: this.curve(...ends).d(1) })]);
      this.base.replaceChildren(...this.lines.map(([, line]) => line));
      this.hideLines();
    }

    /** A box that is not there (yet) has no lines either. */
    hideLines() {
      for (const [ends, line] of this.lines) line.style.display = ends.some((id) => ((this.now || {})[id] || {}).tone === "gone") ? "none" : "";
    }

    /** Text inside a box can wrap. When a box changes size, its connections are redrawn to meet it. */
    fit() {
      let changed = false;
      for (const id in this.boxes) {
        const b = this.boxes[id];
        const h = b.el.offsetHeight / 2;
        if (Math.abs(h - b.h) > 1) (b.h = h), (changed = true);
      }
      if (changed) this.connect();
    }

    /** Position on a ring: 0 degrees is at the top and angles grow clockwise. Keys sit inside the circle. */
    onRing(n, W) {
      const R = Math.min(W * (this.tall ? 0.38 : 0.35), this.scene.ring);
      this.circle = { cx: W / 2, cy: R + 16, R };
      const r = n.kind === "key" ? R * ((this.tall ? n.depthTall : n.depth) || 0.6) : R;
      const [x, y] = this.ringPoint(n.deg, r);
      return { x, y, r, deg: n.deg };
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
      const inside = ([x, y]) => Math.abs(x - B.x) < B.w + 6 && Math.abs(y - B.y) < B.h + 6;
      let stop = turn;
      while (stop > 0 && inside(this.ringPoint(A.deg + stop, R))) stop -= 0.5;
      if (stop <= 0) return this.curve(a, b); // the server sits right beside the key
      const p0 = this.ringPoint(A.deg, A.r + 16);
      const p1 = this.ringPoint(A.deg, R);
      const at = (t) => (t < 0.2 ? [p0[0] + ((p1[0] - p0[0]) * t) / 0.2, p0[1] + ((p1[1] - p0[1]) * t) / 0.2] : this.ringPoint(A.deg + (stop * (t - 0.2)) / 0.8, R));
      return {
        at,
        d: (to) => `M${Array.from({ length: 33 }, (_, i) => at((to * i) / 32).join(" ")).join("L")}`,
        length: ((stop / 57.3) * R) / 0.8,
        angle: A.deg + stop
      };
    }

    /** Colour every stretch of the ring, and every key, by the server that owns it. */
    paintRing(state) {
      const { nodes } = this.scene;
      const live = (id) => !["off", "gone"].includes((state[id] || {}).tone);
      const servers = Object.keys(nodes).filter((id) => nodes[id].kind !== "key" && live(id)).sort((x, y) => nodes[x].deg - nodes[y].deg);
      this.arcs.replaceChildren(
        ...servers.map((id, i) => {
          const from = nodes[servers.at(i - 1)].deg;
          const turn = (((nodes[id].deg - from) % 360) + 360) % 360 || 360;
          const pts = Array.from({ length: 41 }, (_, k) => this.ringPoint(from + (turn * k) / 40, this.circle.R).join(" "));
          return vec("path", { class: `df-arc c${nodes[id].hue}`, d: `M${pts.join("L")}` });
        })
      );
      for (const id in nodes) {
        if ((state[id] || {}).tone === "plain") continue; // its server has not been found yet
        const owner = nodes[id].kind === "key" ? servers.find((x) => nodes[x].deg >= nodes[id].deg) || servers[0] : id;
        this.boxes[id].el.classList.add(`c${nodes[owner].hue}`);
      }
    }

    /** Work labels are a little wider than their box, but never leave the stage. */
    workWidth(b) {
      return Math.min(b.w * 2 + 12, 2 * Math.min(b.x, this.width - b.x) - 2);
    }

    /** A connection between two boxes, starting and ending at their edges. */
    curve(a, b) {
      const A = this.boxes[a];
      const B = this.boxes[b];
      const { bend: bends = {}, bendTall } = this.scene;
      const line = [a, b].sort().join("~");
      const bend = (this.tall ? (bendTall ? bendTall[line] : -bends[line]) || 0 : bends[line] || 0) * (a < b ? 1 : -1);
      const mx = (A.x + B.x) / 2 - (B.y - A.y) * bend;
      const my = (A.y + B.y) / 2 + (B.x - A.x) * bend;
      const edge = (n, tx, ty) => {
        const dx = tx - n.x || 1e-6;
        const dy = ty - n.y || 1e-6;
        const f = Math.min((n.w + 5) / Math.abs(dx), (n.h + 5) / Math.abs(dy), 1);
        return [n.x + dx * f, n.y + dy * f];
      };
      const p0 = bend ? edge(A, mx, my) : edge(A, B.x, B.y);
      const p2 = bend ? edge(B, mx, my) : edge(B, A.x, A.y);
      const mix = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      const p1 = bend ? [mx, my] : mix(p0, p2, 0.5);
      const at = (t) => mix(mix(p0, p1, t), mix(p1, p2, t), t);
      return {
        at,
        d: (to) => `M${p0.join(" ")}Q${mix(p0, p1, to).join(" ")} ${at(to).join(" ")}`,
        length: Math.hypot(p2[0] - p0[0], p2[1] - p0[1]),
        angle: (Math.atan2(p2[1] - p1[1], p2[0] - p1[0]) * 180) / Math.PI
      };
    }

    /* ----- time line ----- */

    buildAxis() {
      const { axis } = this.case;
      this.axis.hidden = !axis;
      this.spans = [];
      if (!axis) return this.axis.replaceChildren();
      const from = axis.from || 0;
      const part = (t) => `${((t - from) / (axis.to - from)) * 100}%`;
      const row = (label, cls, ...content) => {
        const track = el("div", cls);
        track.append(...content);
        return [el("span", "df-lane", label), track];
      };
      this.clock = el("span", "df-clock");
      const lanes = axis.rows.flatMap(({ label, spans }) =>
        row(label, "df-track", ...spans.map(([a, b, words, tone]) => {
          const bar = el("div", `df-span is-${tone}`);
          bar.append(el("span", "", words));
          bar.style.left = part(a);
          this.spans.push({ bar, a, b });
          return bar;
        }))
      );
      const ticks = [];
      for (let t = from; t <= axis.to; t += axis.every) {
        const tick = el("span", "", String(t));
        tick.style.left = part(t);
        ticks.push(tick);
      }
      this.axis.replaceChildren(...row(`Time (${axis.unit})`, "df-now", this.clock), ...lanes, ...row("", "df-ticks", ...ticks));
      this.setTime = (now) => {
        this.axis.style.setProperty("--now", part(now));
        this.clock.textContent = `${Math.round(now)} ${axis.unit}`;
        for (const { bar, a, b } of this.spans) {
          bar.hidden = now <= a;
          bar.style.width = part(from + clamp(now, a, b) - a);
        }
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
      const cur = this.pos === 0 ? -1 : Math.ceil(this.pos) - 1; // the step on screen
      const p = cur < 0 ? 0 : this.pos - cur; // its progress, 0 to 1
      const done = p >= 1;
      const key = `${cur}/${done}`;
      if (key !== this.shown) {
        this.paint(cur, done);
        this.fit();
        if (!this.shown || this.shown.split("/")[0] !== String(cur)) this.launch(cur);
        this.shown = key;
      }
      for (const f of this.flying) f(p, done);
      if (this.case.axis) this.setTime(cur < 0 ? this.case.times[0] : this.case.times[cur] + (this.case.times[cur + 1] - this.case.times[cur]) * p);
      const end = this.pos >= N;
      this.seek.value = this.pos;
      this.seek.style.setProperty("--done", `${(this.pos / N) * 100}%`);
      this.seek.setAttribute("aria-valuetext", cur < 0 ? "Before the first step" : `Step ${cur + 1} of ${N}: ${this.steps[cur].title}`);
      // Buttons that cannot do anything stay focusable, so the keyboard never loses its place.
      this.backBtn.setAttribute("aria-disabled", String(this.pos === 0));
      this.nextBtn.setAttribute("aria-disabled", String(end && this.k === this.scene.cases.length - 1));
      this.nextBtn.textContent = end && this.k < this.scene.cases.length - 1 ? "Next case" : "Next";
      this.playBtn.textContent = this.playing ? "Pause" : end ? "Replay" : "Play";
    }

    /** What every box holds once the first `cur` steps have happened. */
    stateAt(cur, done) {
      const state = {};
      const meters = { ...this.case.meter };
      patch(state, this.case.start);
      for (let i = 0; i <= cur; i++) {
        patch(state, this.steps[i].first);
        if (i < cur || done) {
          patch(state, this.steps[i].set);
          Object.assign(meters, this.steps[i].meter);
        }
      }
      return { state, meters };
    }

    caption(cur) {
      const step = this.steps[cur];
      return !step ? this.case.intro : step.phase ? `${step.phase}. ${step.say}` : step.say;
    }

    paintBoxes(state, busy = new Set()) {
      for (const id in this.boxes) {
        const b = this.boxes[id];
        const v = state[id] || {};
        b.el.className = `df-node${v.tone ? ` is-${v.tone}` : ""}${busy.has(id) ? " is-live" : busy.size ? " is-aside" : ""}`;
        b.badge.textContent = v.badge || "";
        b.note.textContent = v.note || this.scene.nodes[id].sub || "\u00a0";
        b.note.classList.toggle("is-state", !!v.note);
        if (b.gauged) this.fillGauge(id, v, v.level);
        if (b.holds) {
          const held = (v.store || []).map((t) => el("span", t.startsWith("~") ? "df-chip is-dim" : "df-chip", bare(t)));
          b.store.replaceChildren(...(held.length ? held : [el("span", "df-chip is-empty", "empty")]));
          for (const chip of held) squeeze(chip, chip.scrollWidth - 12, chip.clientWidth - 12); // without its padding
        }
      }
      if (this.scene.ring && this.arcs) this.paintRing(state);
    }

    fillGauge(id, v, level) {
      const b = this.boxes[id];
      const { max, unit } = { ...this.scene.nodes[id].gauge, ...v.gauge };
      b.gauge.classList.toggle("is-unset", level == null);
      if (level == null) return;
      b.fill.style.width = `${clamp(level / max, 0, 1) * 100}%`;
      const words = `${Math.round(level)} ${unit}`;
      if (b.read.textContent !== words) b.read.textContent = words;
    }

    paint(cur, done) {
      const { state, meters } = this.stateAt(cur, done);
      const step = this.steps[cur];
      const changed = step ? [step.first, step.set].flatMap((x) => Object.keys(x || {}).filter((id) => Object.values(x[id]).some((v) => v || v === 0))) : [];
      this.paintBoxes(state, new Set(step ? [...step.moves.flatMap((m) => [m.from, m.to]), ...changed] : []));
      this.now = state;
      if (this.lines) this.hideLines();
      for (const id in this.meters) {
        const m = this.scene.meters[id];
        const v = meters[id];
        const words = typeof v === "number" ? v.toLocaleString("en-US") : v;
        const next = v == null ? m.blank || "0" : m.unit ? `${words} ${m.unit}` : words;
        const { dd } = this.meters[id];
        if (dd.textContent !== next) dd.textContent = next;
        dd.classList.toggle("is-hot", m.warn != null && +v >= m.warn);
      }
      this.count.textContent = step ? `Step ${cur + 1} of ${this.steps.length}` : `${this.steps.length} steps. Press Next to begin.`;
      const line = this.caption(cur);
      if (this.say.textContent !== line) this.say.textContent = line;
      if (!this.asking) {
        this.tell.replaceChildren(...this.verdict(cur));
        this.askBox.replaceChildren(...(done && cur === this.steps.length - 1 ? this.closing() : []));
      }
      this.paintList(cur, done);
    }

    /** The list of steps. From the next open question on it keeps the titles back, since they would give the answer away. */
    paintList(cur, done) {
      const reached = (this.reached[this.k] = Math.max(this.reached[this.k], cur));
      const open = this.steps.findIndex((s, i) => s.ask && i > reached && !this.answers.has(`${this.k}/${i}`));
      [...this.list.children].forEach((li, i) => {
        const b = li.firstChild;
        const veiled = open >= 0 && i >= open;
        const words = !veiled ? this.steps[i].title : i === open ? "Guess first" : "…";
        if (b.textContent !== words) b.textContent = words;
        if (veiled) b.setAttribute("aria-label", `Step ${i + 1}, ${i === open ? "a question comes first" : "not shown yet"}`);
        else b.removeAttribute("aria-label");
        li.className = i < cur || (i === cur && done) ? "is-done" : "";
        if (i === cur) b.setAttribute("aria-current", "step");
        else b.removeAttribute("aria-current");
      });
    }

    /** Create the moving labels, the lit part of each connection and the resting tags for one step. */
    launch(cur) {
      this.flight.replaceChildren();
      this.tags.replaceChildren();
      this.hot.replaceChildren();
      const W = this.width;
      const { ring } = this.scene;
      const [before, after] = [false, true].map((done) => this.stateAt(cur, done).state);
      this.glides = false;
      this.flying = [];
      for (const id in this.boxes) {
        if (!this.boxes[id].gauged) continue;
        const [a, z] = [before[id] || {}, after[id] || {}];
        if (a.level == null || z.level == null || a.level === z.level || JSON.stringify(a.gauge) !== JSON.stringify(z.gauge)) continue;
        this.glides = true;
        this.flying.push((p, done) => this.fillGauge(id, a, done ? z.level : a.level + (z.level - a.level) * p));
      }
      const moves = cur < 0 ? [] : this.steps[cur].moves;
      const end = Math.max(...moves.map((m) => m.t1));
      const line = (m) => [m.from, m.to].sort().join("~");
      const labels = [];
      const fixed = Object.values(this.boxes).filter((b) => !b.el.hidden).map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h, slack: 8 }));
      for (const m of moves) {
        const local = (p) => clamp((p - m.t0) / (m.t1 - m.t0), 0, 1);
        if (m.from === m.to) {
          const n = this.boxes[m.from];
          const w = el("div", "df-work");
          w.append(el("i"), el("span", "", m.label));
          w.style.left = `${n.x}px`;
          w.style.top = `${n.y + n.h + 7}px`;
          w.style.maxWidth = `${this.workWidth(n)}px`;
          this.tags.append(w);
          const passing = m.t1 < end; // it makes room for the messages that follow
          if (!passing) fixed.push({ x: n.x, y: n.y + n.h + 7 + w.offsetHeight / 2, w: w.offsetWidth / 2, h: w.offsetHeight / 2, slack: 2 });
          this.flying.push((p) => {
            w.style.setProperty("--done", `${local(p) * 100}%`);
            w.hidden = passing && p > m.t1;
          });
          continue;
        }
        const c = ring ? this.clockwise(m.from, m.to) : this.curve(m.from, m.to);
        const lit = vec("path", { class: `df-lit is-${m.kind}${ring ? " is-ring" : ""}`, d: "" });
        const tip = vec("path", { class: `df-tip is-${m.kind}${ring ? " is-ring" : ""}`, d: "M-13 -8 2 0-13 8z", style: "opacity:0" });
        this.hot.append(lit, tip);
        // On a ring the key itself travels, in the colour of the server it belongs to.
        const token = el("div", `df-token is-${m.kind}${ring ? ` is-ring c${this.scene.nodes[m.to].hue}` : ""}`, m.label);
        const tag = el("div", `df-tag is-${m.kind}`, m.label);
        const dots = Array.from({ length: m.burst - 1 }, () => el("i", `df-dot is-${m.kind}`));
        this.flight.append(...dots, token);
        this.tags.append(tag);
        const half = token.offsetWidth / 2;
        const put = (node, t, pad) => {
          const [x, y] = c.at(t);
          node.style.transform = `translate(${clamp(x, pad, W - pad)}px, ${y}px) translate(-50%, -50%)`;
        };
        const answer = moves.find((x) => x.t0 >= m.t1 && line(x) === line(m)); // it takes over this line and the place of its label
        const short = 1 - Math.min(9 / c.length, 0.5); // the head of the arrow covers the rest
        labels.push({ tag, token, at: c.at, words: m.label, t0: m.t0, until: answer ? answer.t0 : 1, w: tag.offsetWidth / 2, h: tag.offsetHeight / 2 });
        tip.setAttribute("transform", `translate(${c.at(1).join(" ")}) rotate(${c.angle})`);
        this.flying.push((p) => {
          const t = ease(local(p));
          const on = p > m.t0 || (m.t0 === 0 && p > 0);
          const landed = local(p) >= 1;
          const answered = answer && p > answer.t0;
          lit.setAttribute("d", on && !answered ? c.d(Math.max(t * short, 0.001)) : "");
          tip.style.opacity = landed && !answered ? 1 : 0;
          tag.classList.toggle("is-on", landed && !ring && !answered);
          token.style.opacity = on && !landed ? clamp(Math.min(t, 1 - t) * 14, 0.15, 1) : 0;
          put(token, t, half + 4);
          dots.forEach((dot, i) => {
            const u = clamp(ease(clamp(local(p) * 1.35 - (i + 1) * 0.05, 0, 1)), 0, 1);
            dot.style.opacity = u > 0 && u < 1 ? 1 : 0;
            put(dot, u, 6);
          });
        });
      }
      this.settle(labels, fixed);
    }

    /**
     * Lay each resting label on its line where it covers neither a box nor another label. Lines that
     * carry the same message at the same time share one label when there is no room for one each.
     */
    settle(labels, fixed) {
      const spot = (set, t) => {
        const at = set.map((l) => l.at(t));
        const [x, y] = [0, 1].map((i) => at.reduce((sum, q) => sum + q[i], 0) / at.length);
        return { x: clamp(x, set[0].w + 4, this.width - set[0].w - 4), y, w: set[0].w, h: set[0].h, slack: 2 };
      };
      const covered = (a, others) =>
        others.reduce((sum, b) => {
          const dx = a.w + b.w - Math.abs(a.x - b.x);
          const dy = a.h + b.h - Math.abs(a.y - b.y);
          return dx > b.slack && dy > b.slack / 2 ? sum + Math.min(dx, 2 * a.w) * Math.min(dy, 2 * a.h) : sum;
        }, 0);
      const placed = [];
      for (const l of labels) {
        if (l.gone) continue;
        const same = labels.filter((x) => x.words === l.words && x.t0 === l.t0);
        const alone = same.map((x) => spot([x], 0.5));
        const share = alone.some((a, i) => covered(a, alone.slice(i + 1)));
        const set = share ? same : [l];
        if (share) for (const x of same) if (x !== l) (x.gone = true), x.tag.remove();
        const others = [...fixed, ...placed.filter((x) => x.until > l.t0 && l.until > x.t0)];
        const lay = () => [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74].map((t) => spot(set, t)).reduce((a, b) => (covered(b, others) < covered(a, others) ? b : a));
        let best = lay();
        if (!this.scene.ring && others.some((b) => best.w + b.w - Math.abs(best.x - b.x) > Math.max(8, b.slack * 1.5) && best.h + b.h - Math.abs(best.y - b.y) > Math.max(4, b.slack * 0.75))) {
          for (const e of [l.tag, l.token]) e.classList.add("is-tight");
          Object.assign(l, { w: l.tag.offsetWidth / 2, h: l.tag.offsetHeight / 2 });
          best = lay();
        }
        l.tag.style.transform = `translate(${best.x}px, ${best.y}px) translate(-50%, -50%)`;
        placed.push({ ...best, t0: l.t0, until: l.until });
      }
    }

    /* ----- moving through time ----- */

    /** Several messages in a row need longer than one, and a step without any is mostly waiting. */
    lengthOf(step) {
      const parts = new Set(step.moves.map((m) => m.t0)).size;
      if (parts) return TRAVEL * (parts > 1 ? parts * 0.8 : 1);
      return TRAVEL * (this.glides || step.time != null ? 1.5 : 0.5);
    }

    /** Move from the current position to `target`, then stop or keep playing. */
    run(target, then) {
      const step = this.steps[target - 1];
      const finish = () => {
        this.moving = false;
        this.draw();
        if (then) then();
      };
      this.moving = true;
      if (calm.matches) {
        // Without gliding, a step jumps from message to message.
        const marks = [...new Set(step.moves.map((m) => m.t1))].filter((t) => target - 1 + t > this.pos + 1e-6);
        const hop = () => {
          this.show(target - 1 + (marks.shift() ?? 1));
          if (marks.length) this.timer = setTimeout(hop, 900 / this.speed);
          else finish();
        };
        return hop();
      }
      let last = null;
      const tick = (now) => {
        if (last == null) this.show(Math.max(this.pos, target - 1 + 1e-4)); // enter the step, so its length is known
        else this.show(Math.min(target, this.pos + ((now - last) * this.speed) / this.lengthOf(step)));
        last = now;
        if (this.pos < target) this.raf = requestAnimationFrame(tick);
        else finish();
      };
      this.raf = requestAnimationFrame(tick);
    }

    play() {
      if (this.pos >= this.steps.length) this.show(0);
      let skip = this.asking; // pressing Play while a question is open means "skip it"
      this.asking = false;
      this.playing = true;
      this.say.setAttribute("aria-live", "off"); // a screen reader follows steps, not a film
      const go = () => {
        const target = Math.floor(this.pos + 1e-6) + 1;
        if (!this.playing) return;
        if (!skip && this.asks(target - 1)) {
          this.stop();
          return this.ask(target - 1, true);
        }
        skip = false;
        this.run(target, () => {
          if (target >= this.steps.length) return this.stop();
          const rest = Math.max(700, countWords(this.caption(target - 1)) * READ - TRAVEL);
          this.timer = setTimeout(go, rest / this.speed);
        });
      };
      go();
      this.draw();
    }

    stop() {
      if (this.asking) this.shown = null; // paint again without the open question
      this.playing = this.asking = this.moving = false;
      this.say.setAttribute("aria-live", "polite");
      cancelAnimationFrame(this.raf);
      clearTimeout(this.timer);
      this.draw();
    }

    toggle() {
      if (this.playing) this.stop();
      else this.play();
    }

    next() {
      const pending = this.asking;
      if (this.moving) this.show(Math.ceil(this.pos)); // finish the step in progress first
      this.stop();
      const i = Math.floor(this.pos + 1e-6);
      if (i >= this.steps.length) {
        if (this.k < this.scene.cases.length - 1) this.setCase(this.k + 1);
        return;
      }
      if (!pending && this.asks(i)) return this.ask(i);
      this.run(i + 1);
    }

    back() {
      this.stop();
      this.show(Math.ceil(this.pos) - 1);
    }

    /* ----- predict before you look, explain afterwards ----- */

    /** A question only makes sense before its step has begun, and only once. */
    asks(i) {
      return this.steps[i].ask && this.pos <= i + 1e-6 && !this.answers.has(`${this.k}/${i}`);
    }

    ask(i, resume) {
      const q = this.steps[i].ask;
      this.asking = true;
      const row = el("div", "df-options");
      q.options.forEach((words, n) => {
        const b = el("button", "df-option", words);
        b.type = "button";
        b.addEventListener("click", () => {
          this.answers.set(`${this.k}/${i}`, n);
          this.asking = false;
          this.shown = null;
          (resume ? this.playBtn : this.nextBtn).focus({ preventScroll: true });
          if (resume) this.play();
          else this.run(i + 1);
        });
        row.append(b);
      });
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", q.q);
      this.tell.replaceChildren();
      this.askBox.replaceChildren(el("p", "df-lead", "Before you look"), el("p", "df-q", q.q), row);
      row.firstChild.focus({ preventScroll: true });
      this.askBox.scrollIntoView({ block: "nearest", behavior: calm.matches ? "auto" : "smooth" });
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

    /** Explaining a thing in your own words teaches more than reading it once more. */
    closing() {
      const { why } = this.case;
      if (!why) return [];
      const open = this.compared.has(this.k);
      const answer = el("p", "df-answer", why.a);
      answer.hidden = !open;
      const b = el("button", "df-option", "Compare with an answer");
      b.type = "button";
      b.setAttribute("aria-expanded", String(open));
      b.addEventListener("click", () => {
        answer.hidden = !answer.hidden;
        b.setAttribute("aria-expanded", String(!answer.hidden));
        if (!answer.hidden) this.compared.add(this.k);
      });
      return [el("p", "df-lead", "In your own words"), el("p", "df-q", why.q), b, answer];
    }

    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const act = {
        ArrowRight: () => this.next(),
        ArrowLeft: () => this.back(),
        Home: () => (this.stop(), this.show(0)),
        End: () => (this.stop(), this.show(this.steps.length)),
        " ": e.target.matches("button, input") ? null : () => this.toggle(),
        k: () => this.toggle()
      }[e.key];
      if (!act) return;
      e.preventDefault();
      act();
    }
  }

  /* ---------- mounting ---------- */

  function mount(host, scene) {
    const player = new Player(host, scene);
    Dataflow.players.push(player);
    return player;
  }

  /** The scene sits in the page itself, so there is nothing to fetch and page and data always match. */
  function mountAll() {
    for (const host of document.querySelectorAll(".dataflow")) {
      const data = host.querySelector('script[type="application/json"]');
      if (!data) continue;
      try {
        mount(host, JSON.parse(data.textContent));
      } catch (err) {
        console.error("dataflow:", err); // the steps stay readable as text below
      }
    }
  }

  const Dataflow = (window.Dataflow = { mount, players: [] });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountAll);
  else mountAll();
})();
