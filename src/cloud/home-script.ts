// Runs in the browser, on the home page. Each real Rule is a line, and the same lines draw what the page tells: a
// number, a heap of answers, two teams, the list. The scroll moves them from one drawing to the next.
// A line is { x, y, w, h } around its center, in pixels of the element it is drawn in, with a turn, an opacity (alpha),
// how far it is split into the four marks of its Rule (split), and whether it is the one the page follows (followed).
export const homeScript = String.raw`(() => {
  const one = (selector, root = document) => root.querySelector(selector);
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const still = document.documentElement.classList.contains("still");
  const clamp = (value, low = 0, high = 1) => Math.min(Math.max(value, low), high);
  const mix = (from, to, part) => from + (to - from) * part;
  const easeInOut = (part) => (part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2);
  const easeOut = (part) => 1 - (1 - part) ** 4;
  const boxOf = (element) => { const { left: x, top: y, width: w, height: h } = element.getBoundingClientRect(); return { x, y, w, h }; };
  const onScrollAndResize = (run) => { for (const event of ["scroll", "resize"]) addEventListener(event, run, { passive: true }); run(); };
  // The same numbers on every visit (mulberry32), so that the drawings never change.
  const randomFrom = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const NONE = 0, OLDER = 1, CURRENT = 2;
  const STATES = { none: NONE, older: OLDER, current: CURRENT };
  const rules = all(".row").map((row) => ({ row, sentence: one("p", row).textContent, marks: row.dataset.marks.split(" ").map((state) => STATES[state]) }));
  const COUNT = rules.length;
  const FOLLOWED = rules.findIndex(({ row }) => "followed" in row.dataset);
  const withFollowed = (lines, line) => [...lines.slice(0, FOLLOWED), line, ...lines.slice(FOLLOWED, COUNT - 1)];

  const BLUE = [34, 67, 214], WHITE = [255, 255, 255], INK = [13, 15, 20], GRAY = [139, 147, 163], LIGHT_BLUE = [112, 138, 255];
  const MARK_COLORS = { [NONE]: GRAY, [OLDER]: INK, [CURRENT]: BLUE };
  const rgb = (color) => "rgb(" + color.map(Math.round) + ")";

  const canvas = one("#lines");
  const sections = Object.fromEntries(["questions", "nobody", "agents", "teams", "turn", "change", "list", "your-code", "start"].map((id) => [id, document.getElementById(id)]));
  const halves = all(".half .slot"), teams = all(".slot", sections.teams);
  const openingBar = one("#opening-marks .marks"), pickedRule = one(".picked"), listSlot = one(".slot", sections.list);
  let width, height;
  const wide = () => width > 900;
  const pixelRatio = () => Math.min(devicePixelRatio || 1, 2);

  // A word as exactly count horizontal strokes, each a part of the word's width (x, w) and height (y).
  const strokes = {};
  const strokesOf = (text, count) => (strokes[text + count] ??= cutIntoStrokes(text, count));
  function cutIntoStrokes(text, count) {
    const size = 520;
    const paper = document.createElement("canvas");
    paper.width = size * text.length * 0.9 + 80;
    paper.height = size * 1.3;
    const pen = paper.getContext("2d", { willReadFrequently: true });
    pen.font = "500 " + size + "px 'Space Grotesk', Inter, sans-serif";
    let at = 30;
    for (const letter of text) {
      pen.fillText(letter, at, size * 1.02);
      at += pen.measureText(letter).width - size * 0.055;
    }
    const { data } = pen.getImageData(0, 0, paper.width, paper.height);
    const inked = (x, y) => data[(y * paper.width + x) * 4 + 3] > 127;
    let top = Infinity, bottom = 0, left = Infinity, right = 0;
    for (let y = 0; y < paper.height; y += 2) for (let x = 0; x < paper.width; x += 2) if (inked(x, y)) {
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      left = Math.min(left, x); right = Math.max(right, x);
    }
    const inkWidth = right - left, inkHeight = bottom - top;
    const cut = (rowCount) => {
      const found = [];
      for (let row = 0; row < rowCount; row++) {
        const y = Math.round(top + ((row + 0.5) * inkHeight) / rowCount);
        let start = -1;
        for (let x = left - 1; x <= right + 2; x++) {
          if (inked(x, y)) { if (start < 0) start = x; continue; }
          if (start >= 0 && x - start > 3) found.push({ x: (start - left) / inkWidth, w: (x - start) / inkWidth, y: (row + 0.5) / rowCount });
          start = -1;
        }
      }
      return found;
    };
    let rowCount = count, found = cut(rowCount);
    while (found.length > count && rowCount > 5) found = cut(--rowCount);
    // Too few strokes: the widest ones are split, which does not show.
    while (found.length < count) {
      const widest = found.reduce((best, stroke, i) => (stroke.w > found[best].w ? i : best), 0);
      const stroke = found[widest];
      stroke.w /= 2;
      found.splice(widest + 1, 0, { ...stroke, x: stroke.x + stroke.w });
    }
    return { found, rowCount, ratio: inkWidth / inkHeight };
  }
  // The word as large as the box allows, placed in the free room by the parts alignX and alignY.
  const wordIn = (box, text, count, alignX, alignY, thickness = 0.62) => {
    const { found, rowCount, ratio } = strokesOf(text, count);
    const w = Math.min(box.w, box.h * ratio), h = w / ratio;
    const x = (box.w - w) * alignX, y = (box.h - h) * alignY;
    return found.map((stroke) => ({ x: x + (stroke.x + stroke.w / 2) * w, y: y + stroke.y * h, w: stroke.w * w + 0.4, h: (h / rowCount) * thickness, turn: 0, alpha: 1 }));
  };

  // The small numbers of the opening: the less sure the answer, the more its lines drift.
  const numerals = all(".numeral").map((element, i) => ({ element, canvas: one("canvas", element), text: element.dataset.text, ...[{ drift: 0.13, count: 34, color: "#0d0f14" }, { drift: 0.07, count: 78, color: "#0d0f14" }, { drift: 0, count: 60, color: "#fff", thickness: 1.04 }][i] }));
  const DRIFT_SECONDS = 5;
  const drawNumeral = ({ element, canvas, text, drift, count, color, thickness }, seconds) => {
    const ratio = pixelRatio(), w = element.clientWidth, h = element.clientHeight;
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    const pen = canvas.getContext("2d");
    pen.scale(ratio, ratio);
    pen.fillStyle = color;
    const margin = drift * h * 0.7, random = randomFrom(7);
    // Slows down to a stop: text that keeps moving beside other text is hard to read past (WCAG 2.2.2).
    const drifted = (DRIFT_SECONDS / 2) * (1 - (1 - clamp(seconds / DRIFT_SECONDS)) ** 2);
    let row, offset;
    for (const line of wordIn({ w: w - margin * 2, h }, text, count, 1, 0.5, thickness)) {
      if (line.y !== row) {
        row = line.y;
        const lean = (random() - 0.5) * 2, speed = 0.5 + random();
        offset = drift * h * (lean * 0.65 + 0.35 * Math.sin(drifted * speed + random() * 6));
      }
      pen.fillRect(margin + line.x - line.w / 2 + offset, line.y - line.h / 2, line.w, line.h);
    }
  };

  const heapIn = (box, count, seed, top) => {
    const random = randomFrom(seed);
    return Array.from({ length: count }, (_, i) => {
      const part = i / count;
      const w = (60 + random() * 170) * clamp(width / 1100, 0.5, 1.25);
      const y = box.h - 6 - (box.h - top) * part ** 1.15 * (0.86 + random() * 0.14);
      const x = box.w * (0.5 + (random() - 0.5) * (1.12 - 0.32 * part));
      return { x, y, w, h: clamp(width / 260, 3, 6), turn: (random() - 0.5) * (0.25 + 0.7 * part), alpha: 1 };
    });
  };
  const followedLine = (x, y, turn) => ({ x, y, w: wide() ? 390 : 310, h: wide() ? 9 : 7, turn, alpha: 1, followed: 1 });
  const followedInHeap = (box, y) => followedLine(box.w * (wide() ? 0.7 : 0.52), y, 0.05);

  const scatteredAround = (box) => {
    const followed = wide() ? followedLine(Math.max(box.w * 0.76, box.w - 280), box.h * 0.3, -0.13) : followedLine(box.w * 0.5, box.h * 0.5, -0.13);
    const taken = all("h2, li", sections.questions).map(boxOf).map(({ x, y, w, h }) => [x - box.x - 26, y - box.y - 22, x - box.x + w + 26, y - box.y + h + 22]);
    taken.push([followed.x - followed.w / 2 - 20, followed.y - 86, followed.x + followed.w / 2 + 20, followed.y + 44]);
    const isFree = (line) => [-0.5, -0.25, 0, 0.25, 0.5].every((part) => {
      const x = line.x + Math.cos(line.turn) * line.w * part, y = line.y + Math.sin(line.turn) * line.w * part;
      return !taken.some(([left, top, right, bottom]) => x > left && x < right && y > top && y < bottom);
    });
    const random = randomFrom(11);
    const lines = Array.from({ length: COUNT - 1 }, () => {
      for (let attempt = 0; ; attempt++) {
        const line = { x: box.w * random(), y: box.h * (0.04 + 0.94 * random() ** 0.8), w: (40 + random() * 150) * clamp(width / 1100, 0.5, 1.3), h: clamp(width / 290, 2.5, 5), turn: (random() - 0.5) * 2.6, alpha: 1 };
        if (isFree(line)) return line;
        if (attempt === 59) return { ...line, alpha: 0 };
      }
    });
    return withFollowed(lines, followed);
  };

  // A table for the big companies; for the small teams, a page of text and the bubbles of a chat.
  const twoTeams = (box) => {
    const [big, small] = teams.map(boxOf).map((slot) => ({ ...slot, x: slot.x - box.x, y: slot.y - box.y }));
    const columns = 6, textLines = 11, bubbles = [0, 0, 1, 0, 1, 1, 0, 1, 0, 0];
    const cells = COUNT - textLines - bubbles.length, cellHeight = big.h / Math.ceil(cells / columns), cellWidth = big.w / columns - 6;
    const random = randomFrom(3), flat = { turn: 0, alpha: 1 };
    const table = Array.from({ length: cells }, (_, i) => ({ x: big.x + (i % columns) * (cellWidth + 6) + cellWidth / 2, y: big.y + (Math.floor(i / columns) + 0.5) * cellHeight, w: cellWidth, h: cellHeight * 0.62, ...flat }));
    const lineHeight = small.h / 13;
    const text = Array.from({ length: textLines }, (_, i) => {
      const w = small.w * 0.4 * (i === 0 ? 0.55 : i % 4 === 3 ? 0.5 : 0.86 + random() * 0.14);
      return { x: small.x + w / 2, y: small.y + (i + 0.6) * lineHeight, w, h: lineHeight * (i === 0 ? 0.5 : 0.26), ...flat };
    });
    const bubbleHeight = small.h / 10.4;
    const chat = bubbles.map((mine, i) => {
      const w = small.w * (0.16 + random() * 0.2);
      return { x: small.x + (mine ? small.w - w / 2 : small.w * 0.52 + w / 2), y: small.y + (i + 0.8) * bubbleHeight, w, h: bubbleHeight * 0.56, ...flat };
    });
    return [...table, ...text, ...chat];
  };

  // The number approved and the number in production, side by side.
  const HALF = Math.floor(COUNT / 2);
  const twoNumbers = (box, inProduction) => {
    const [approved, live] = halves.map(boxOf);
    const numberIn = (slot, text, count) => wordIn(slot, text, count, 0, 0.5).map((line) => ({ ...line, x: line.x + slot.x - box.x, y: line.y + slot.y - box.y }));
    const followed = { ...followedLine(live.x - box.x + live.w / 2, live.y - box.y, 0), alpha: 0 };
    return withFollowed([...numberIn(approved, "50", HALF), ...numberIn(live, inProduction, COUNT - 1 - HALF)], followed);
  };

  const codeWithRules = (box) => {
    const random = randomFrom(21);
    const columns = wide() ? 5 : 2, perColumn = Math.ceil(COUNT / columns), lineHeight = box.h / perColumn, columnWidth = box.w / columns;
    const ruleLines = [FOLLOWED, 71, 96, 119, 150];
    let indent = 0;
    return rules.map((_, i) => {
      indent = clamp(indent + [0, 0, 1, -1, 0, 1, -1][Math.floor(random() * 7)], 0, 4);
      const isRule = ruleLines.includes(i);
      const w = (columnWidth - 40) * (isRule ? 0.78 : 0.2 + random() * 0.5);
      return { x: Math.floor(i / perColumn) * columnWidth + indent * columnWidth * 0.055 + w / 2, y: ((i % perColumn) + 0.5) * lineHeight, w, h: lineHeight * (isRule ? 0.95 : 0.36), turn: 0, alpha: isRule ? 1 : 0.4 };
    });
  };

  // The drawings in the order the page tells them. Lines start towards a drawing when the top of its section (by) is at
  // the first part of the screen in enters, and arrive at the second. swing: how far they stray on the way out of it.
  const drawings = [
    { at: one("#opening-number"), swing: 1, draw: (box) => {
      const bar = boxOf(openingBar);
      return withFollowed(wordIn(box, "20.", COUNT - 1, wide() ? 1 : 0, 1, 0.6), { x: bar.x - box.x + bar.w / 2, y: bar.y - box.y + 11, w: bar.w, h: 22, turn: 0, alpha: 1, split: 1 });
    } },
    { at: one(".front", sections.questions), enters: [0.94, 0.08], entersNarrow: [0.6, 0.1], swing: 0.8, draw: scatteredAround },
    { at: one(".slot", sections.nobody), by: sections.nobody, enters: [0.94, 0.08], swing: 0.7, draw: (box) => withFollowed(heapIn(box, COUNT - 1, 5, box.h * 0.42).map((line) => ({ ...line, alpha: 0.38 })), followedInHeap(box, box.h * 0.47)) },
    { at: one(".slot", sections.agents), by: sections.agents, enters: [0.94, 0.08], swing: 0.3, draw: (box) => withFollowed(heapIn(box, COUNT - 1, 5, box.h * 0.62), followedInHeap(box, box.h * 0.74)) },
    { at: sections.teams.firstElementChild, by: sections.teams, enters: [0.8, 0.1], draw: twoTeams },
    { at: one(".slot", sections.turn), by: sections.turn, enters: [0.85, 0.12], draw: (box) => rules.map((_, i) => ({ x: box.w / 2, y: ((i + 0.5) * box.h) / COUNT, w: box.w, h: box.h / COUNT + 0.7, turn: 0, alpha: 1, split: 1 })) },
    { at: one(".front", sections.change), by: sections.change, enters: [0.94, 0.08], draw: (box) => twoNumbers(box, "20") },
    { at: listSlot, by: sections.list, enters: [0.94, 0.1], entersNarrow: [0.25, -0.2], draw: () => [] },
    { at: one(".slot", sections["your-code"]), by: sections["your-code"], enters: [0.8, 0.06], draw: codeWithRules },
    { at: one(":scope > .slot", sections.start), draw: (box) => wordIn(box, "Rulark", COUNT, 0.5, 1) },
  ];
  const AGENTS = 3, TEAMS = 4, TURN = 5, CHANGE = 6, LIST = 7;
  let drawn = [], deployedLines = [];

  // How far the page is between the drawings: 2.5 is halfway from the third to the fourth.
  const progress = () => drawings.slice(1).reduce((sum, { at, by = at, enters, entersNarrow }) => {
    const { top, height: tall } = by.getBoundingClientRect();
    if (!enters) return sum + clamp((height - top) / Math.max(tall, 1));
    const [from, to] = (!wide() && entersNarrow) || enters;
    return sum + clamp((height * from - top) / (height * (from - to)));
  }, 0);

  // The heap that keeps growing over the Rule the page follows.
  let extra = [];
  const ways = (() => { const random = randomFrom(99); return rules.map(() => ({ delay: random(), turn: random() - 0.5, side: random() - 0.5 })); })();

  // The canvas is part of the page: it scrolls with it, so the lines never trail the text, and holds still only while a
  // section is pinned. It is taller than the screen by a margin above and below, which a scroll uses up before the
  // next frame moves the canvas.
  let margin = 0, canvasHeight = 0, canvasTop = null, pins = [];
  const placeCanvas = (scroll) => {
    const pinned = pins.some(({ section, top, tall }) => { const box = section.getBoundingClientRect(); return box.top <= top + 0.5 && box.bottom >= top + tall - 0.5; });
    if (pinned) {
      canvas.style.position = "fixed";
      canvas.style.top = -margin + "px";
      canvasTop = null;
      return -margin;
    }
    if (canvasTop === null || Math.abs(scroll - margin - canvasTop) > margin * 0.55) {
      canvasTop = Math.round(Math.min(scroll - margin, document.body.offsetHeight - canvasHeight));
      canvas.style.position = "absolute";
      canvas.style.top = canvasTop + "px";
    }
    return canvasTop - scroll;
  };

  // Frames run only while something moves.
  let ready = false, running = false, changed = true;
  const wake = () => {
    if (!ready || running) return;
    running = true;
    requestAnimationFrame(frame);
  };
  const redraw = () => { changed = true; wake(); };
  const measure = () => {
    width = innerWidth;
    height = innerHeight;
    canvas.style.height = "";
    const screen = canvas.clientHeight;
    margin = Math.round(screen * (wide() ? 0.25 : 0.45));
    canvasHeight = screen + 2 * margin;
    canvas.style.height = canvasHeight + "px";
    canvas.width = width * pixelRatio();
    canvas.height = canvasHeight * pixelRatio();
    canvasTop = null;
    pins = all(".pinned > :last-child").filter((element) => getComputedStyle(element).position === "sticky").map((element) => ({ section: element.parentElement, top: parseFloat(getComputedStyle(element).top) || 0, tall: element.offsetHeight }));
    drawn = drawings.map(({ at, draw }) => draw(boxOf(at)));
    deployedLines = twoNumbers(boxOf(drawings[CHANGE].at), "50");
    extra = heapIn(boxOf(drawings[AGENTS].at), wide() ? 620 : 300, 41, 8);
    for (const numeral of numerals) drawNumeral(numeral, startedAt === undefined ? 0 : (performance.now() - startedAt) / 1000);
    redraw();
  };

  // The list: the lines around the picked Rule open up, and a filter closes the ones it leaves out.
  let listed = [], picked = 0, pickedNow = 0;
  const shown = rules.map(() => 1);
  const listLines = (box) => {
    const weights = rules.map((_, i) => shown[i] * (1 + (wide() ? 7 : 9) * Math.exp(-((i - pickedNow) ** 2) / 5) / (1 + Math.max(0, 24 - listed.length) * 0.6)));
    const unit = Math.min(box.h / weights.reduce((sum, weight) => sum + weight, 0), 56);
    const pixel = 1 / pixelRatio(), snap = (y) => Math.round((box.y + y) / pixel) * pixel - box.y;
    let y = 0;
    return weights.map((weight, i) => {
      const tall = weight * unit, top = snap(y), bottom = snap(y + tall);
      const h = Math.max(bottom - top - Math.max(pixel, tall * 0.3), tall > 0.5 ? pixel : 0);
      y += tall;
      return { x: box.w / 2, y: top + h / 2, w: box.w, h, turn: 0, alpha: clamp(shown[i] * 1.4), split: 1 };
    });
  };

  let deployed = false, deployedNow = 0;
  const changeLines = () => deployedNow === 0 ? drawn[CHANGE] : drawn[CHANGE].map((from, i) => {
    const to = deployedLines[i], place = i - (i > FOLLOWED) - HALF;
    if (i === FOLLOWED || place < 0) return from;
    const part = easeInOut(clamp(deployedNow * 1.8 - (place / HALF) * 0.8));
    return { ...to, x: mix(from.x, to.x, part), y: mix(from.y, to.y, part), w: mix(from.w, to.w, part) * (1 + Math.sin(part * Math.PI) * 0.35), h: mix(from.h, to.h, part) };
  });

  const overWhite = all("[data-lines=white]");
  const words = "main .front :is(h2, h3, p:not(.out-of-sight), li, a, summary, code, button), main :is(h2, p).front, .mark-names span, .key span";
  const range = document.createRange();
  const pointer = { x: 0, y: 0, at: -Infinity, strength: 0 };
  let now = 0, extraNow = 0, intro = still ? 1 : 0, startedAt, lastScroll;
  let underPointer = [];

  // Goes part of the way to its goal each frame, and all of it once the rest does not show.
  const approach = (value, goal, part, close) => (still || Math.abs(goal - value) < close ? goal : value + (goal - value) * part);

  const frame = (time) => {
    startedAt ??= time;
    const scroll = scrollY, seconds = (time - startedAt) / 1000, drifting = !still && seconds < DRIFT_SECONDS;
    if (drifting) for (const numeral of numerals) if (numeral.drift) drawNumeral(numeral, seconds);
    if (intro < 1) {
      intro = clamp(seconds / 1.5);
      changed = true;
      if (intro === 1) showChecks();
    }

    const before = [now, extraNow, deployedNow, pickedNow, ...shown].join();
    now = still ? Math.round(progress()) : approach(now, progress(), wide() ? 0.2 : 0.32, 0.0008);
    const agents = sections.agents.getBoundingClientRect();
    extraNow = approach(extraNow, still ? 1 : clamp((height * 0.55 - agents.top) / (agents.height - height * 0.75)), wide() ? 0.16 : 0.28, 0.001);
    deployedNow = approach(deployedNow, deployed ? 1 : 0, 0.045, 0.002);
    pickedNow = approach(pickedNow, picked, 0.22, 0.01);
    const isListed = new Set(listed);
    shown.forEach((value, i) => { shown[i] = approach(value, isListed.has(i) ? 1 : 0, 0.16, 0.002); });
    const pull = time - pointer.at < 160 ? 1 : 0;
    pointer.strength += (pull - pointer.strength) * (pull ? 0.15 : 0.05);
    const moving = changed || scroll !== lastScroll || pointer.strength >= 0.01 || before !== [now, extraNow, deployedNow, pickedNow, ...shown].join();
    changed = false;
    lastScroll = scroll;
    if (moving) draw();
    running = moving || drifting;
    if (running) requestAnimationFrame(frame);
  };

  function draw() {
    const top = placeCanvas(scrollY), bottom = top + canvasHeight, ratio = canvas.width / width;
    const pen = canvas.getContext("2d");
    pen.setTransform(ratio, 0, 0, ratio, 0, -top * ratio);
    pen.clearRect(0, top, width, canvasHeight);

    const whiteBoxes = overWhite.map((element) => element.getBoundingClientRect()).filter((box) => box.bottom > top - 200 && box.top < bottom + 200);
    const isOverWhite = (x, y) => whiteBoxes.some((box) => x >= box.left && x < box.right && y >= box.top && y < box.bottom);
    const index = Math.min(Math.floor(now), drawings.length - 1), part = now - index, next = Math.min(index + 1, drawings.length - 1);
    const fromBox = boxOf(drawings[index].at), toBox = boxOf(drawings[next].at);

    // The line of the followed Rule leaves the list and becomes the marks of the picked Rule.
    let gapInList = null;
    const linesOf = (drawing, box) => {
      if (drawing === CHANGE) return changeLines();
      if (drawing !== LIST) return drawn[drawing];
      const lines = listLines(box), bar = picked === FOLLOWED && one(".marks", pickedRule);
      if (bar) {
        const { x, y, w } = boxOf(bar);
        gapInList = lines[FOLLOWED];
        lines[FOLLOWED] = { x: x - box.x + w / 2, y: y - box.y + 11, w, h: 22, turn: 0, alpha: 1, split: 1 };
      }
      return lines;
    };
    const from = linesOf(index, fromBox), to = part > 0 ? linesOf(next, toBox) : from;

    const extraAlpha = 1 - Math.min(1, Math.abs(now - AGENTS) * 1.6);
    if (extraAlpha > 0) {
      const box = boxOf(drawings[AGENTS].at);
      pen.fillStyle = "#fff";
      extra.forEach((line, i) => {
        const fallen = clamp((extraNow * 1.12 - i / extra.length) * 9), left = 1 - easeOut(fallen);
        if (fallen === 0) return;
        pen.globalAlpha = 0.5 * extraAlpha * Math.min(1, fallen * 3);
        drawTurned(pen, box.x + line.x + left * line.turn * 160, box.y + line.y - left * height * 0.9, line.turn * (1 + left * 5), () => pen.fillRect(-line.w / 2, -line.h / 2, line.w, line.h));
      });
    }

    if (gapInList) {
      const box = boxOf(listSlot), bar = (box.w + 6) / 4;
      pen.globalAlpha = index === LIST ? 1 - clamp(part * 3) : clamp(part * 3 - 2);
      pen.fillStyle = rgb(BLUE);
      for (let i = 0; i < 4; i++) pen.fillRect(box.x + i * bar, box.y + gapInList.y - gapInList.h / 2, bar - 6, gapInList.h);
    }

    const buried = clamp(extraNow * 1.5 - 0.25) * clamp((now - 2.5) * 2) * clamp((3.9 - now) * 4);
    underPointer = [];
    const drawLine = (i) => {
      const a = from[i], b = to[i], way = ways[i];
      const moved = part <= 0 ? 0 : easeInOut(clamp(part * 1.55 - way.delay * 0.55)), stray = Math.sin(moved * Math.PI) * (drawings[index].swing ?? 0);
      let x = mix(fromBox.x + a.x, toBox.x + b.x, moved) + stray * way.side * width * 0.14;
      const y = mix(fromBox.y + a.y, toBox.y + b.y, moved);
      let w = mix(a.w, b.w, moved), alpha = mix(a.alpha, b.alpha, moved);
      const h = mix(a.h, b.h, moved), turn = mix(a.turn, b.turn, moved) + stray * way.turn * 1.6;
      const split = mix(a.split ?? 0, b.split ?? 0, moved), followed = mix(a.followed ?? 0, b.followed ?? 0, moved);
      if (intro < 1) {
        const arrived = easeOut(clamp(intro * 1.7 - (i / COUNT) * 0.7));
        x = mix(width * (way.delay < 0.5 ? -0.3 : 1.3), x, arrived);
        w = mix(width * 0.5, w, arrived);
        alpha *= arrived;
      }
      if (i === FOLLOWED) alpha *= 1 - buried;
      if (pointer.strength > 0.01 && split < 0.2 && now < 0.6) {
        const near = Math.exp(-((y - pointer.y) ** 2) / 2600 - (x - pointer.x) ** 2 / 52000) * pointer.strength;
        x += (x < pointer.x ? -1 : 1) * near * 34;
        w *= 1 - near * 0.12;
      }
      if (y < top - 120 || y > bottom + 120 || alpha < 0.01) return;
      if (now > 0.75 && now < 2.4 && alpha > 0.1) underPointer.push({ x, y, w, turn, rule: i });
      const white = isOverWhite(x, y), plain = white ? WHITE : BLUE;
      pen.globalAlpha = alpha;
      drawTurned(pen, x, y, turn, () => {
        if (split < 0.02) {
          pen.fillStyle = rgb(plain.map((value, channel) => mix(value, LIGHT_BLUE[channel], followed)));
          pen.fillRect(-w / 2, -h / 2, w, h);
          return;
        }
        const marks = index === TURN || (index === TEAMS && moved > 0.02) ? [CURRENT, CURRENT, CURRENT, CURRENT] : rules[i].marks;
        const gap = 6 * split, step = (w + gap) / 4, bar = step - gap;
        marks.forEach((mark, n) => {
          const left = -w / 2 + n * step, tall = mark === NONE ? mix(h, Math.min(h, 1.2), split) : h;
          pen.fillStyle = rgb(white ? WHITE : MARK_COLORS[mark].map((value, channel) => mix(BLUE[channel], value, split)));
          if (mark === OLDER && split > 0.5) for (let dash = 0; dash < bar; dash += 8) pen.fillRect(left + dash, -tall / 2, Math.min(5, bar - dash), tall);
          else pen.fillRect(left, -tall / 2, bar, tall);
        });
      });
    };
    rules.forEach((_, i) => { if (i !== FOLLOWED) drawLine(i); });
    drawLine(FOLLOWED);
    pen.globalAlpha = 1;
    clearBehindWords(pen, ratio, top, bottom);
  }

  function drawTurned(pen, x, y, turn, paint) {
    pen.save();
    pen.translate(x, y);
    pen.rotate(turn);
    paint();
    pen.restore();
  }

  // Lines fade out behind the words. Only the soft shadow of each box reaches the canvas: the box itself is far outside.
  function clearBehindWords(pen, ratio, top, bottom) {
    const away = 9999;
    pen.save();
    pen.globalCompositeOperation = "destination-out";
    pen.fillStyle = pen.shadowColor = "#000";
    pen.shadowBlur = 22 * ratio;
    pen.shadowOffsetX = away * ratio;
    for (const element of document.querySelectorAll(words)) {
      const box = element.getBoundingClientRect();
      if (!box.width || box.bottom < top || box.top > bottom) continue;
      if (element.matches("button, .button")) { pen.fillRect(box.left - away, box.top, box.width, box.height); continue; }
      const room = box.height > 60 ? 5 : 3;
      range.selectNodeContents(element);
      for (const line of range.getClientRects()) pen.fillRect(line.left - 4 - away, line.top - room, line.width + 8, line.height + room * 2);
    }
    pen.restore();
  }

  // The underline of "keeps going" starts when the phrase is in the upper half of the screen.
  const keepsGoing = one(".keeps-going");
  onScrollAndResize(() => keepsGoing.classList.toggle("gone", innerWidth > 900 && !still ? sections.nobody.getBoundingClientRect().top < -innerHeight * 0.05 : keepsGoing.getBoundingClientRect().bottom < innerHeight * 0.48));

  // The scattered lines are real Rules: the pointer reads them.
  const tip = one("#rule-tip");
  addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    if (!still && now < 0.6) {
      Object.assign(pointer, { x: event.clientX, y: event.clientY, at: performance.now() });
      wake();
    }
    let nearest, distance = 13;
    for (const { x, y, w, turn, rule } of underPointer) {
      const dx = event.clientX - x, dy = event.clientY - y;
      const along = clamp(dx * Math.cos(turn) + dy * Math.sin(turn), -w / 2, w / 2);
      const away = Math.hypot(dx - along * Math.cos(turn), dy - along * Math.sin(turn));
      if (away < distance) { distance = away; nearest = rule; }
    }
    const found = nearest !== undefined && nearest !== FOLLOWED;
    tip.classList.toggle("on", found);
    if (!found) return;
    tip.textContent = rules[nearest].sentence;
    const y = event.clientY > height * 0.7 ? event.clientY - tip.offsetHeight - 14 : event.clientY + 18;
    tip.style.transform = "translate(" + Math.min(event.clientX + 16, width - 360) + "px, " + y + "px)";
  }, { passive: true });
  addEventListener("scroll", () => tip.classList.remove("on"), { passive: true });

  const slider = one("input", sections.list), showAll = one(".show-all button"), rows = one("#rows");
  const pick = (rule) => {
    picked = rule;
    const place = listed.indexOf(rule), { sentence, row } = rules[rule];
    slider.value = place;
    slider.setAttribute("aria-valuetext", sentence);
    const open = document.createElement("div");
    open.classList.toggle("followed", rule === FOLLOWED);
    open.append(...[...row.children].map((child) => child.cloneNode(true)));
    const neighbor = (offset) => {
      const text = document.createElement("p");
      text.classList.toggle("far", Math.abs(offset) > 1);
      text.ariaHidden = "true";
      text.textContent = rules[listed[place + offset]]?.sentence ?? "\u00a0";
      return text;
    };
    pickedRule.replaceChildren(neighbor(-2), neighbor(-1), open, neighbor(1), neighbor(2));
    redraw();
  };
  const PRODUCTION = 2;
  const filters = [
    ["All", () => true],
    ["In production", ({ marks }) => marks[PRODUCTION] === CURRENT],
    ["Older version live", ({ marks }) => marks[PRODUCTION] === OLDER],
    ["Not live yet", ({ marks }) => marks[PRODUCTION] === NONE],
  ];
  const tabs = filters.map(([name, accepts]) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.textContent = name + " " + rules.filter(accepts).length;
    tab.addEventListener("click", () => filterBy(tab, accepts));
    return tab;
  });
  const filterBy = (chosen, accepts) => {
    for (const tab of tabs) tab.setAttribute("aria-pressed", tab === chosen);
    listed = rules.flatMap((rule, i) => (accepts(rule) ? [i] : []));
    rules.forEach((rule) => { rule.row.hidden = !accepts(rule); });
    slider.max = listed.length - 1;
    showAll.textContent = "Show all " + listed.length;
    pick(listed.includes(FOLLOWED) ? FOLLOWED : listed[0]);
  };
  one(".tabs").append(...tabs);
  filterBy(tabs[0], filters[0][1]);
  pickedNow = picked;
  slider.addEventListener("input", () => pick(listed[slider.value]));
  const pickAt = (event) => {
    const box = boxOf(listSlot), lines = listLines(box), distance = (i) => Math.abs(lines[i].y - event.clientY + box.y);
    const nearest = listed.reduce((best, i) => (distance(i) < distance(best) ? i : best));
    if (nearest !== picked) pick(nearest);
  };
  listSlot.addEventListener("pointermove", (event) => { if (event.pointerType === "mouse") pickAt(event); });
  listSlot.addEventListener("pointerdown", pickAt);
  showAll.addEventListener("click", () => {
    showAll.setAttribute("aria-expanded", rows.classList.toggle("open"));
    measure();
  });

  // A check leaves each finished step, floats, and lands in its bar, once the bars are on the screen.
  const openingMarks = one("#opening-marks"), turnSlot = one(".slot", sections.turn);
  const showChecks = () => {
    if (still) return;
    for (const [element, from] of [[openingMarks, 0.97], [turnSlot, 0.84]]) {
      const { top } = element.getBoundingClientRect();
      if (top > innerHeight) element.classList.add("waiting");
      else if (top < innerHeight * from && (element !== openingMarks || intro === 1)) element.classList.remove("waiting");
    }
  };
  if (!still) for (const element of [openingMarks, turnSlot]) element.classList.add("waiting");
  onScrollAndResize(showChecks);

  // The scroll takes the change through its stages. Without motion the page already tells all of them.
  const stageTexts = all(".stages p"), stageMarks = all(".stage-marks > div"), liveNumber = halves[1].firstElementChild;
  let stage;
  const showStage = () => {
    const { top, height: tall } = sections.change.getBoundingClientRect();
    const reached = Math.floor(clamp((-top / (tall - one(".front", sections.change).offsetHeight)) * 3, 0, 2.99));
    if (reached === stage) return;
    const justDone = reached > stage ? all(".marks > span", stageMarks[reached]).filter((mark, i) => mark.className === "current" && all(".marks > span", stageMarks[stage])[i].className !== "current") : [];
    all(".check", stageMarks[reached]).forEach((check) => check.classList.toggle("hops", justDone.includes(check.parentElement)));
    stageMarks.forEach((marks, i) => { marks.hidden = i !== reached; });
    // Only out of sight: who listens to the page does not scroll through the stages.
    stageTexts.forEach((text, i) => text.classList.toggle("out-of-sight", i !== reached));
    stage = reached;
    deployed = stage === 2;
    sections.change.classList.toggle("deployed", deployed);
    liveNumber.textContent = deployed ? "50" : "20";
    redraw();
  };
  if (!still) onScrollAndResize(showStage);

  const copy = one(".copy"), copyOutcome = one(".copy + [role=status]");
  copy.addEventListener("click", async () => {
    const copied = await navigator.clipboard.writeText(one("pre").textContent).then(() => true, () => false);
    copy.textContent = copyOutcome.textContent = copied ? "Copied. Paste it into your agent" : "Copy it from the box on this page";
  });

  const begin = () => {
    ready = true;
    measure();
    addEventListener("scroll", wake, { passive: true });
    // The page also grows without a scroll, such as when the commands at its end open.
    new ResizeObserver(redraw).observe(document.body);
    let waiting;
    addEventListener("resize", () => { clearTimeout(waiting); waiting = setTimeout(measure, 80); });
  };
  // Without its font the page still draws, in the next best one.
  const fontReady = document.fonts.load("500 40px 'Space Grotesk'", "20.Rulark?5");
  Promise.race([fontReady, new Promise((done) => setTimeout(done, 2500))]).then(begin, begin);
})();`;
