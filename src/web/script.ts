// Runs in the browser, on every page. Every journey also works without it.

// In the head, before the first paint: the theme and dates the person chose, and that the page can count on the script.
// A page that says neither, such as the sign-in page, takes the ones of the last page that did, unless someone else
// signed in since.
export const headScript = `document.documentElement.classList.add("scripted"); try { const { dataset } = document.documentElement; if (dataset.owner) { if (localStorage.owner !== dataset.owner) { localStorage.removeItem("theme"); localStorage.removeItem("dates"); } localStorage.owner = dataset.owner; } for (const key of ["theme", "dates"]) { if (dataset[key] === undefined) dataset[key] = localStorage[key] || ""; else localStorage[key] = dataset[key]; } } catch {}`;

export const pageScript = `(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  // Storage can be blocked by the browser's settings; the page then works without what it keeps.
  const store = {
    get: (key) => { try { return sessionStorage.getItem(key); } catch { return null; } },
    set: (key, value) => { try { sessionStorage.setItem(key, value); } catch {} },
    remove: (key) => { try { sessionStorage.removeItem(key); } catch {} },
  };

  const format = new Intl.DateTimeFormat(document.documentElement.dataset.dates === "browser" ? undefined : "en", { dateStyle: "medium", timeStyle: "short" });
  const writeTimes = (root) => { for (const time of all("time[datetime]", root)) time.textContent = format.format(new Date(time.dateTime)); };
  writeTimes();

  // The way this person reads the pending change on this page, kept as the last one they used.
  // One write at a time, so that the last choice is the one kept. One that could not be kept still holds on this page.
  let kept = Promise.resolve();
  document.addEventListener("change", (event) => {
    const { name, value } = event.target;
    if (name !== "change-view") return;
    document.documentElement.dataset.changeView = value;
    kept = kept.then(() => fetch("/preferences/last-change-view", { method: "POST", body: new URLSearchParams({ lastChangeView: value }), keepalive: true }).catch(() => {}));
  });

  // A theme chosen in this browser before it was kept as a preference shows as chosen.
  const theme = $("[name=theme]");
  if (theme) theme.value = document.documentElement.dataset.theme || "system";

  // What someone typed, and what they chose, stay in this browser only until they sign out, from whichever page.
  $("form[action='/sign-out']")?.addEventListener("submit", () => { try { sessionStorage.clear(); localStorage.removeItem("theme"); localStorage.removeItem("dates"); } catch {} });

  const menu = $(".menu");
  if (menu) {
    document.addEventListener("click", (event) => { if (!menu.contains(event.target)) menu.open = false; });
    menu.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      menu.open = false;
      $("summary", menu).focus();
    });
  }

  // A menu of the filters closes like the settings menu. The list's contents are replaced while the person searches.
  const openMenus = () => all(".picker[open]");
  document.addEventListener("click", (event) => { for (const picker of openMenus()) if (!picker.contains(event.target)) picker.open = false; });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    for (const picker of openMenus()) {
      if (picker.contains(event.target)) $("summary", picker).focus();
      picker.open = false;
    }
  });
  // Tabbing out closes it too. A click on one of its links can leave focus nowhere, so that does not count.
  document.addEventListener("focusout", (event) => { for (const picker of openMenus()) if (picker.contains(event.target) && event.relatedTarget && !picker.contains(event.relatedTarget)) picker.open = false; });

  const filterSize = new ResizeObserver(([bar]) => document.documentElement.style.setProperty("--filters", bar.target.offsetHeight + "px"));
  const watchFilters = () => {
    filterSize.disconnect();
    const bar = $(".filterbar");
    if (!bar) return;
    // Set at once, so a link to a Rule in the list scrolls it clear of a bar that takes two lines.
    document.documentElement.style.setProperty("--filters", bar.offsetHeight + "px");
    filterSize.observe(bar);
  };
  watchFilters();

  // The outcome was shown; reloading the page or sharing its address must not show it again.
  const message = $(".message[data-url]");
  if (message) history.replaceState(history.state, "", message.dataset.url);

  // An outcome stays until the person does something else. No time limit, so there is as long as they need to read it.
  const toast = $(".toast");
  if (toast) {
    const dismiss = $(".dismiss", toast);
    const listening = new AbortController();
    const close = () => {
      listening.abort();
      // Removing what has the focus would send the keyboard back to the top of the page.
      if (toast.contains(document.activeElement)) $("#rule")?.focus({ preventScroll: true });
      toast.remove();
    };
    const elsewhere = (event) => { if (!toast.contains(event.target)) close(); };
    // A wheel or swipe counts even on a page with nothing to scroll.
    for (const type of ["pointerdown", "focusin", "wheel", "touchmove"]) document.addEventListener(type, elsewhere, { signal: listening.signal, passive: true });
    // The other ways of scrolling, keys and the scrollbar, end here. Two frames on, past the scrolls of the page's own arrival.
    requestAnimationFrame(() => requestAnimationFrame(() => document.addEventListener("scroll", elsewhere, { signal: listening.signal, capture: true, passive: true })));
    dismiss.hidden = false;
    dismiss.addEventListener("click", close);
    // A scroll key moves nothing while the outcome, which is over the page, has the focus. Closing hands the focus to
    // the Rule, which that same press then scrolls.
    const closing = ["Escape", "PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"];
    toast.addEventListener("keydown", (event) => { if (closing.includes(event.key) || (event.key === " " && !dismiss.contains(event.target))) close(); });
  }

  // What was typed in a Rule's form stays until it is saved, so an expired session or a closed form does not lose it.
  const draftKey = (form) => "draft:" + new URL(form.action).pathname + ":" + (form.dataset.question || "");
  const sent = $("#index") && store.get("sent");
  if (sent) store.remove("sent");
  const saved = message && !message.classList.contains("refused");
  if (sent && saved) store.remove(sent);
  const keepDrafts = (root) => {
    for (const details of all(".action", root)) {
      const form = $("form", details);
      const text = $("textarea", form);
      const summary = $("summary", details);
      const key = draftKey(form);
      const close = () => {
        details.open = false;
        summary.focus();
      };
      const cancel = $("[data-cancel]", form);
      cancel.hidden = false;
      cancel.addEventListener("click", () => {
        text.value = "";
        store.remove(key);
        close();
      });
      summary.addEventListener("click", () => requestAnimationFrame(() => { if (details.open) text.focus({ preventScroll: details.closest(".bar") !== null }); }));
      const versions = all("[type=radio]", form);
      form.addEventListener("input", () => store.set(key, JSON.stringify({ text: text.value, version: versions.find((v) => v.checked)?.value })));
      form.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
      form.addEventListener("submit", () => store.set("sent", key));
      const draft = !text.value && JSON.parse(store.get(key));
      if (!draft) continue;
      text.value = draft.text;
      // A version that is no longer offered leaves the choice open, instead of moving the question to another one.
      if (draft.version) for (const v of versions) v.checked = v.value === draft.version;
      // Opens again only what the person sent and Rulark did not save; an open form hides Approve.
      if (key === sent) for (let el = details; el; el = el.parentElement.closest("details")) el.open = true;
    }
  };
  keepDrafts();

  // Every Rule's page has the same shape, so another one than the last read in this tab slides in. The narrow list
  // hides the Rule, which then was not read.
  const slideIn = () => {
    const rule = $("#rule");
    if (!rule?.dataset.rule || !rule.offsetParent) return;
    const last = store.get("rule");
    if (last && last !== rule.dataset.rule) rule.classList.add("entered");
    store.set("rule", rule.dataset.rule);
  };
  slideIn();
  // Going back can show a page without running this again.
  addEventListener("pageshow", (event) => { const id = $("#rule")?.dataset.rule; if (event.persisted && id) store.set("rule", id); });

  const search = $(".find");
  const box = search && $("[name=q]", search);
  if (box) {
    // A placeholder cut off mid-word says nothing, so a narrow box gets a short one; the aria-label keeps the full name.
    const longHint = box.placeholder;
    const ruler = document.createElement("canvas").getContext("2d");
    const fitHint = () => {
      const style = getComputedStyle(box);
      ruler.font = style.font;
      const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      box.placeholder = ruler.measureText(longHint).width > room ? "Find" : longHint;
    };
    new ResizeObserver(fitHint).observe(box);
    // The web font can arrive after the first measure, and it does not resize the box.
    document.fonts.ready.then(fitHint);
  }

  // Set by the citations, and called around the Rule's replacement.
  let closeCitations, leaveCited, fromCited;
  // Citations. The one view of a cited Rule shows below the line of the citation or in a panel, as the person prefers.
  // What is open lives in the history entry, so the browser's back button returns to the Rule shown before, then closes.
  const links = () => all("main a.cite").filter((link) => !link.closest(".cited, .cite-preview"));
  const template = (id) => $("template[data-cited='" + id + "']");
  const panel = () => document.documentElement.dataset.citedRule === "panel";
  const make = (tag, attributes, text) => {
    const made = Object.assign(document.createElement(tag), attributes);
    if (text) made.textContent = text;
    return made;
  };
  let openCard; // { card, link, ids }
  let switching; // what arrives once the history is back at its first entry for a cited Rule
  let quiet; // the citation that gets the focus back, without a preview

  // Before the first word of the next line, so the line that holds the citation stays whole.
  const insertBelow = (card, link) => {
    const block = link.closest("h1, p, li");
    const rects = link.getClientRects();
    const bottom = rects[rects.length - 1].bottom;
    const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    texts.currentNode = link;
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      if (link.contains(text) || text.parentElement.closest(".hidden-text")) continue;
      for (const word of text.data.matchAll(/\\S+/g)) {
        range.setStart(text, word.index);
        range.setEnd(text, word.index + 1);
        if (range.getBoundingClientRect().top < bottom - 2) continue;
        let next = text.parentElement === block ? text.splitText(word.index) : text.parentElement;
        while (next.parentElement !== block) next = next.parentElement;
        // An element that starts on the citation's line stays whole, with the card after it.
        return next.nodeType === 1 && next.getClientRects()[0].top < bottom - 2 ? next.after(card) : next.before(card);
      }
    }
    block.append(card);
  };

  // Keeps the citation where it is on the screen while what is above it changes.
  const holding = (link, change) => {
    const before = link.getBoundingClientRect().top;
    change();
    const moved = link.getBoundingClientRect().top - before;
    const scroller = link.closest(".read");
    if (scroller && getComputedStyle(scroller).overflowY !== "visible") scroller.scrollTop += moved;
    else scrollBy(0, moved);
  };

  const remove = () => {
    const { card, link } = openCard;
    const block = card.parentElement;
    card.remove();
    block.normalize();
    if (block.matches("h1")) block.removeAttribute("aria-label");
    document.documentElement.classList.remove("cited-panel");
    link.setAttribute("aria-expanded", "false");
    openCard = undefined;
  };

  const placeCard = () => {
    const { card, link } = openCard;
    if (panel()) {
      document.documentElement.classList.add("cited-panel");
      return $("main").append(card);
    }
    const block = link.closest("h1, p, li");
    // The heading keeps the sentence as its name while the card is inside it.
    if (block.matches("h1")) block.setAttribute("aria-label", block.textContent);
    insertBelow(card, link);
  };

  const render = (state) => {
    const link = state && links()[state.at];
    const id = state?.cited.at(-1);
    if (!link || !template(id)) {
      if (!openCard) return;
      const { link: from, card } = openCard;
      const held = card.contains(document.activeElement) || document.activeElement === document.body || document.activeElement === from;
      holding(from, remove);
      // An entry with a state was left by a swap of Rules, which keeps restoring the scroll itself.
      if (!history.state) history.scrollRestoration = "auto";
      if (held && document.activeElement !== from) {
        quiet = from;
        from.focus({ preventScroll: true });
      }
      return;
    }
    const card = make("div", { className: "cited " + (panel() ? "panel" : "below"), tabIndex: -1 });
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Cited Rule " + id);
    const controls = make("div", { className: "cited-controls" });
    if (state.cited.length > 1) {
      const back = make("button", { type: "button", className: "button small" }, "Back to " + state.cited.at(-2));
      back.dataset.citedBack = "";
      controls.append(back);
    }
    const close = make("button", { type: "button", className: "button small" }, "Close");
    close.dataset.citedClose = "";
    close.setAttribute("aria-label", "Close " + id);
    controls.append(close);
    card.append(template(id).content.cloneNode(true), controls);
    holding(link, () => {
      if (openCard) remove();
      openCard = { card, link, ids: state.cited };
      placeCard();
      link.setAttribute("aria-expanded", "true");
    });
    card.focus({ preventScroll: true });
  };

  const push = (state) => {
    history.scrollRestoration = "manual";
    history.pushState(state, "");
    render(state);
  };
  // Shows the card the history entry holds, then the Rule pressed in the preview of its citation, if any.
  const arrive = ({ state, next }) => {
    render(state);
    if (next) push({ cited: [...state.cited, next], at: state.at });
  };
  const closeCited = () => history.go(-openCard.ids.length);
  const openCited = (link, next) => {
    const state = { cited: [link.dataset.cite], at: links().indexOf(link) };
    if (!openCard) {
      push(state);
      if (next) push({ cited: [...state.cited, next], at: state.at });
      return;
    }
    if (openCard.link === link) return closeCited();
    // Another citation on the page takes the place of the open one, in the same history entry.
    if (openCard.ids.length === 1) {
      history.replaceState(state, "");
      return arrive({ state, next });
    }
    // Going back takes a while, so what follows happens once the browser is there.
    switching = { state, next };
    history.go(1 - openCard.ids.length);
  };
  // Goes back to the entry the page had before a Rule was cited on it, showing nothing on the way, so that what opens
  // next leaves no entry of a cited Rule behind.
  let leaving, left;
  leaveCited = () => leaving ??= new Promise((done) => {
    left = done;
    history.go(-history.state.cited.length);
  });
  addEventListener("popstate", (event) => {
    if (left) {
      event.stopImmediatePropagation();
      left();
      leaving = left = undefined;
      return;
    }
    fromCited = !!openCard;
    const target = switching;
    switching = undefined;
    if (!target) return render(event.state?.cited ? event.state : null);
    history.replaceState(target.state, "");
    arrive(target);
  });
  // A page loaded again shows no cited Rule, so it goes back to the entry from before one, keeping its own address.
  if (history.state?.cited) {
    const here = location.href;
    leaveCited().then(() => history.replaceState(history.state, "", here));
  }

  // The Rule is about to be replaced, with the citation that holds what is open.
  closeCitations = () => {
    switching = undefined;
    hide();
    if (openCard) remove();
  };

  // The preview of a mouse or the keyboard: the same view, without controls.
  let preview, previewOf, showing, hiding;
  const hide = () => {
    clearTimeout(showing);
    clearTimeout(hiding);
    preview?.remove();
    preview = previewOf = undefined;
  };
  const beside = () => {
    const at = previewOf.getBoundingClientRect();
    preview.style.left = Math.max(8, Math.min(at.left, innerWidth - preview.offsetWidth - 8)) + "px";
    preview.style.top = (at.bottom + preview.offsetHeight + 4 > innerHeight && at.top > preview.offsetHeight + 4 ? at.top - preview.offsetHeight - 2 : at.bottom + 2) + "px";
  };
  const showPreview = (link) => {
    hide();
    if (link.getAttribute("aria-expanded") === "true" || !template(link.dataset.cite) || link.closest(".cite-preview")) return;
    previewOf = link;
    preview = make("div", { className: "cite-preview" });
    preview.setAttribute("role", "region");
    preview.setAttribute("aria-label", "Preview of " + link.dataset.cite);
    preview.append(template(link.dataset.cite).content.cloneNode(true));
    $("main").append(preview);
    beside();
  };
  document.addEventListener("pointerover", (event) => {
    if (event.pointerType !== "mouse") return;
    if (preview?.contains(event.target) || event.target === previewOf) return clearTimeout(hiding);
    const link = event.target.closest("a.cite");
    if (link) showing = setTimeout(() => showPreview(link), 150);
  });
  document.addEventListener("pointerout", (event) => {
    if (event.pointerType !== "mouse" || !event.target.closest("a.cite, .cite-preview")) return;
    clearTimeout(showing);
    if (previewOf && previewOf !== document.activeElement) hiding = setTimeout(hide, 250);
  });
  document.addEventListener("focusin", (event) => {
    if (event.target === quiet) return void (quiet = undefined);
    if (event.target.matches?.("a.cite:focus-visible")) showPreview(event.target);
  });
  document.addEventListener("focusout", (event) => { if (event.target === previewOf) hiding = setTimeout(hide, 250); });
  // A scroll can come after the focus, as from the Tab that brought the citation into view: the preview of the focus follows it.
  document.addEventListener("scroll", (event) => {
    if (!preview || preview.contains(event.target)) return;
    if (previewOf === document.activeElement) beside();
    else hide();
  }, { capture: true, passive: true });

  document.addEventListener("click", (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (event.target.closest("[data-cited-close]")) return closeCited();
    if (event.target.closest("[data-cited-back]")) return history.back();
    const link = event.target.closest("a.cite");
    if (!link || !template(link.dataset.cite)) return;
    event.preventDefault();
    if (openCard?.card.contains(link)) {
      hide();
      return push({ cited: [...openCard.ids, link.dataset.cite], at: links().indexOf(openCard.link) });
    }
    if (preview?.contains(link)) {
      const from = previewOf;
      hide();
      return openCited(from, link.dataset.cite);
    }
    hide();
    openCited(link);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (preview) return hide();
    if (openCard && !event.target.closest(".action, .menu, .picker, .toast")) closeCited();
  });
  // Another width breaks the lines elsewhere, and another view hides the citation.
  addEventListener("resize", () => {
    hide();
    if (!openCard || panel()) return;
    const { card, link } = openCard;
    const block = card.parentElement;
    // Taking the card out drops the focus inside it.
    const focused = card.contains(document.activeElement) && document.activeElement;
    card.remove();
    block.normalize();
    insertBelow(card, link);
    if (focused) focused.focus({ preventScroll: true });
  });
  document.addEventListener("change", (event) => { if (openCard && event.target.name === "change-view") closeCited(); });

  const index = $("#index");
  if (!index) return;
  // The place in the list is kept for the same filters only; a list narrowed differently starts at its top.
  const listed = () => {
    const query = new URLSearchParams(location.search);
    for (const name of ["result", "about", "archived"]) query.delete(name);
    return "index-scroll?" + query;
  };
  index.scrollTop = Number(store.get(listed()));
  addEventListener("pagehide", () => store.set(listed(), String(index.scrollTop)));
  const current = all("[aria-current=page]", index);
  const inView = (row) => {
    const { top, bottom } = row.getBoundingClientRect();
    const frame = index.getBoundingClientRect();
    return top >= frame.top + 40 && bottom <= frame.bottom;
  };
  if (current.length && !current.some(inView)) current[0].scrollIntoView({ block: "center" });

  // The Rules picked to archive together, and the reason, stay while the person searches or opens a Rule.
  const several = () => $("#archive");
  const picks = () => all("[name=id]", index).filter((box) => box.checked).map((box) => box.value);
  const showCount = () => {
    const count = picks().length;
    $("[data-count]", index).textContent = count === 1 ? "1 selected Rule" : count + " selected Rules";
  };
  const markOf = (id) => all("[name=textSeen]", index).find((input) => input.value.startsWith(id + ":"));
  const seenOf = (ids) => ids.flatMap((id) => markOf(id)?.value ?? []);
  const keepPicks = () => {
    store.set("picks", JSON.stringify({ ids: picks(), seen: seenOf(picks()), text: $("textarea", several()).value, roles: rolesThen, space: several().dataset.space }));
    showCount();
  };
  const rolesNow = () => several().dataset.roles.split(" ");
  // The roles the person had when these Rules were picked.
  let rolesThen = rolesNow();
  const sayUnpicked = (text) => {
    const unpicked = $("[data-unpicked]", index);
    unpicked.textContent = text;
    unpicked.hidden = !text;
  };
  // Leaves out the Rules that the person can no longer archive because they lost a role, and names them. One that needs another
  // role because it changed, as when someone approved it, is still sent, and Rulark refuses.
  const withoutLost = (ids) => {
    const now = rolesNow();
    const lostRole = rolesThen.some((role) => !now.includes(role));
    // On a narrow screen the open Rule hides the list, so the next page with the list says it.
    if (lostRole && !index.offsetParent) return ids;
    rolesThen = now;
    // A refusal already named them.
    if (!lostRole || $(".refused", several())) return ids;
    const barred = several().dataset.barred.split(" ");
    const lost = ids.filter((id) => barred.includes(id));
    if (!lost.length) return ids;
    sayUnpicked("No longer selected, because you do not have the role to archive " + (lost.length === 1 ? "it: " : "them: ") + lost.join(", "));
    $("[data-unpicked]", index).scrollIntoView({ block: "nearest" });
    $("#found").textContent = $("[data-unpicked]", index).textContent;
    return ids.filter((id) => !lost.includes(id));
  };
  const restorePicks = ({ ids: before, seen = [], text }) => {
    const form = several();
    const ids = withoutLost(before);
    for (const box of all("[name=id]", index)) box.checked = ids.includes(box.value);
    const shown = all("[name=id]", index).map((box) => box.value);
    // A refusal already named the Rules that cannot be archived, and the person starts again without them.
    const kept = $(".refused", form) ? ids.filter((id) => form.dataset.archivable.split(" ").includes(id)) : ids;
    // One the list does not show, because of the search or because it can no longer be archived, is still sent, so
    // Rulark refuses instead of archiving only the others.
    for (const id of kept.filter((id) => !shown.includes(id))) {
      const wrap = Object.assign(document.createElement("span"), { className: "pick", hidden: true });
      wrap.append(Object.assign(document.createElement("input"), { type: "checkbox", name: "id", value: id, checked: true }));
      form.append(wrap);
    }
    // A picked Rule keeps the mark of when it was picked, however often the list loads, until a refusal names it.
    const told = (form.dataset.changed ?? "").split(" ");
    for (const mark of seen) {
      const id = mark.slice(0, mark.indexOf(":"));
      if (!kept.includes(id) || told.includes(id)) continue;
      const input = markOf(id);
      if (!input) form.append(Object.assign(document.createElement("input"), { type: "hidden", name: "textSeen", value: mark }));
      else {
        input.dataset.loaded ??= input.value;
        input.value = mark;
      }
    }
    $("textarea", form).value = text;
    keepPicks();
  };
  const keptPicks = () => JSON.parse(store.get("picks"));
  // Picks of another space stay out: this list has none of those Rules, and they would be archived from here.
  const stored = keptPicks()?.space === several().dataset.space ? keptPicks() : null;
  // A Rule just archived with the form on its own page is no longer picked.
  if (stored && saved) stored.ids = stored.ids.filter((id) => sent !== "draft:/rules/" + id + "/archive:");
  if (stored) {
    rolesThen = stored.roles ?? rolesThen;
    restorePicks(stored);
  }
  else showCount();
  index.addEventListener("input", (event) => {
    // Picked again, a Rule counts as read as the list shows it now.
    const { name, checked, value } = event.target;
    const mark = name === "id" && !checked ? markOf(value) : undefined;
    if (mark?.dataset.loaded) mark.value = mark.dataset.loaded;
    keepPicks();
    // The bar is hidden until a Rule is picked, and a screen reader announces only a region that was already there.
    if (event.target.name === "id") $("#found").textContent = $("[data-count]", index).textContent + " to archive";
  });
  index.addEventListener("submit", () => store.set("sent", "picks"));
  index.addEventListener("click", (event) => { if (event.target.closest("[data-clear]")) store.remove("picks"); });
  // Going back can show the page as it was left, with picks, or roles, that changed since then.
  addEventListener("pageshow", (event) => {
    const wentBack = event.persisted || performance.getEntriesByType("navigation")[0]?.type === "back_forward";
    if (wentBack && keptPicks()?.ids.length) location.replace(location.pathname + location.search);
    else if (event.persisted) restorePicks({ ids: [], text: "" });
  });

  // Opening a Rule changes only the Rule: the list stays where it is (RULARK-294). Where anything goes wrong, the browser loads the page itself.
  const main = $("main");
  let opening;
  // The address of what the page shows.
  let shown = location.pathname + location.search;
  // A full load restores the scroll itself again; this page stops that once it swaps Rules.
  addEventListener("pagehide", () => { history.scrollRestoration = "auto"; });
  // The page asked for when the finger or the button went down, for the click that follows.
  let early;
  const load = (href) => {
    const asked = new AbortController();
    return { href, asked, at: Date.now(), page: fetch(href, { signal: asked.signal }).then(async (response) => ({ ok: response.ok, url: response.url, text: await response.text() })) };
  };
  const markCurrent = (path) => {
    const rows = all(".row", index);
    for (const row of rows) new URL(row.href).pathname === path ? row.setAttribute("aria-current", "page") : row.removeAttribute("aria-current");
    return rows.filter((row) => row.hasAttribute("aria-current"));
  };
  // Where each entry of the history was scrolled to when it was left, and the entry on the page.
  const scrolls = new Map();
  let at = history.state?.at ?? 0;
  // A wide screen scrolls the Rule inside its own pane, a narrow one scrolls the page.
  const place = () => [scrollY, $("#rule").scrollTop];
  const show = async (href, { push, scroll = [0, 0] }) => {
    opening?.asked.abort();
    const mine = early?.href === href && Date.now() - early.at < 3000 ? early : load(href);
    early = undefined;
    opening = mine;
    stopSearch();
    const path = new URL(href).pathname;
    markCurrent(path);
    try {
      const { ok, url, text } = await mine.page;
      if (opening !== mine) return;
      const page = new DOMParser().parseFromString(text, "text/html");
      const pane = $(".pane", page);
      // Another page, as when the session ended, or a refusal: the browser shows it as it is.
      if (!ok || !pane || !$("#index", page) || new URL(url).pathname !== path) return leave(href, push);
      if (push && history.state?.cited) {
        await leaveCited();
        // A search made over the cited Rule changed only its entry.
        history.replaceState(history.state, "", shown);
        if (opening !== mine) return;
      }
      opening = undefined;
      // The person may have typed while the Rule was on its way.
      stopSearch();
      // A second tap must not land on Approve of a Rule that just came (the bar arms after a moment).
      $(".bar", pane)?.classList.add("just-acted");
      if (push && href !== location.href) {
        // From here on this script puts the scroll back, since the browser would do it before the page it belongs to shows.
        history.scrollRestoration = "manual";
        scrolls.set(at, place());
        history.replaceState({ at }, "");
        at = Date.now();
        history.pushState({ at }, "", href);
      }
      shown = location.pathname + location.search;
      $(".skip")?.remove();
      const skip = $(".skip", page);
      if (skip) $(".app").prepend(skip);
      document.title = page.title;
      main.className = $("main", page).className;
      writeTimes(pane);
      closeCitations();
      $(".pane").replaceWith(pane);
      // Read before the list moves, which resets its scroll and drops its focus.
      const held = index.contains(document.activeElement) ? document.activeElement : null;
      const top = index.scrollTop;
      // What waits comes before the list at the app's own address, and after it everywhere else. The list is moved only
      // when that changes, because a moved list scrolls back to its top.
      const after = main.classList.contains("home");
      if (after !== (pane.nextElementSibling === index)) main.insertBefore(index, after ? null : pane);
      // The list comes with the Rule, as the two are now: rows, groups, marks and what the person may archive.
      const list = $("#index", page);
      writeTimes(list);
      replaceList(list, location.pathname + location.search);
      index.scrollTop = top;
      const marked = markCurrent(path);
      // The list's new elements are not the ones that had the focus.
      if (held) {
        let same;
        if (held.matches("a.row")) {
          // A Rule with a change that waits has a row in two groups.
          const group = held.closest(".group").classList[1];
          const rows = all("a.row", index).filter((row) => row.pathname === held.pathname);
          same = rows.find((row) => row.closest(".group").classList[1] === group) ?? rows[0];
        } else same = $(held.matches("a") ? '[href="' + held.getAttribute("href") + '"]' : held.id ? "#" + held.id : '[name="' + held.name + '"][value="' + held.value + '"]', index);
        same?.focus({ preventScroll: true });
      }
      // How a change that waits opens is what the fetched page says.
      const view = page.documentElement.dataset.changeView;
      if (view) document.documentElement.dataset.changeView = view;
      else delete document.documentElement.dataset.changeView;
      keepDrafts(pane);
      slideIn();
      scrollTo(0, scroll[0]);
      $("#rule").scrollTop = scroll[1];
      if (marked.length && !marked.some(inView) && index.offsetParent) marked[0].scrollIntoView({ block: "nearest" });
      // The button that was pressed, as Next Rule, is gone: the Rule takes the focus, and Tab goes on from its start.
      if (document.activeElement === document.body) $("#rule").focus({ preventScroll: true });
      $("#found").textContent = $("#rule").getAttribute("aria-label") + " opened";
      // The pane was asked for with this address, which a search since then may have left behind.
      searchAgain(href);
    } catch (error) {
      if (error.name !== "AbortError") leave(href, push);
    }
  };
  // A search still under way would put its own Rule's address back.
  const stopSearch = () => { clearTimeout(waiting); request?.abort(); };
  // What the list was last searched for. Asked again when the box says something else than the list or the pane.
  const queryOf = (url) => new URL(url).searchParams.get("q") ?? "";
  let searched = queryOf(location.href);
  const searchAgain = (pane = location.href) => {
    const typed = box.value.trim();
    if (typed !== searched.trim() || typed !== queryOf(pane).trim()) box.dispatchEvent(new Event("input"));
  };
  // On Back and Forward the address is already the one to show, so it is loaded again.
  const leave = (href, push) => (push ? location.assign(href) : location.reload());
  const opens = (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
    const link = event.target.closest?.("a.row, a.next");
    return link && new URL(link.href).origin === location.origin ? link : undefined;
  };
  document.addEventListener("pointerdown", (event) => {
    const link = opens(event);
    if (link) early = load(link.href);
  });
  // A finger that goes on to scroll the list opens nothing.
  document.addEventListener("pointercancel", () => { early?.asked.abort(); early = undefined; });
  document.addEventListener("click", (event) => {
    const link = opens(event);
    if (!link) return;
    event.preventDefault();
    show(link.href, { push: true });
  });
  addEventListener("popstate", (event) => {
    // An entry of an open cited Rule is the citations' to show. One of another page than the one shown is loaded first,
    // and its state is not one of this script's.
    const cited = event.state?.cited;
    // The entries under a cited Rule's are of the same page, but do not have the search made since.
    if (fromCited && location.pathname === shown.split("?")[0]) history.replaceState(history.state, "", shown);
    if (cited && location.pathname + location.search === shown) return;
    // A link within the page adds an entry with no state of this script's.
    if (event.state && !cited) {
      if (!opening) scrolls.set(at, place());
      at = event.state.at ?? 0;
    }
    // A link within the page, such as to the Rule, shows nothing new, and neither does Forward after a Back that had not
    // loaded yet: what was on its way is dropped.
    if (location.pathname + location.search === shown) {
      if (opening) {
        opening.asked.abort();
        opening = undefined;
        // A search started meanwhile was for the address that Back left.
        stopSearch();
        markCurrent(location.pathname);
        box.value = queryOf(location.href);
        searchAgain();
      }
      return;
    }
    // Back past a search: the box says what the address says, and the list is searched again once the Rule shows.
    box.value = queryOf(location.href);
    show(location.href, { push: false, scroll: scrolls.get(at) });
  });

  addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    box.select();
  });
  // Narrows the list while the person types; the Rule they are reading stays open.
  let waiting;
  let request;
  // Puts another list in place of this one, with what the person picked in it.
  const replaceList = (found, cancel) => {
    const picked = { ids: picks(), seen: seenOf(picks()), text: $("textarea", several()).value };
    const said = $("[data-unpicked]", index).textContent;
    index.replaceChildren(...found.childNodes);
    watchFilters();
    sayUnpicked(said);
    restorePicks(picked);
    $("[data-clear]", index).href = cancel;
  };
  box.addEventListener("input", () => {
    // On a narrow screen the open Rule hides the list; Enter then shows what was found.
    if (!index.offsetParent) return;
    clearTimeout(waiting);
    request?.abort();
    waiting = setTimeout(async () => {
      const url = new URL(location.href);
      const fields = new URLSearchParams(new FormData(search));
      if (!box.value.trim()) fields.delete("q");
      url.search = fields;
      const open = $("#rule").dataset.rule;
      request = new AbortController();
      try {
        const response = await fetch(open ? "/rules/" + open + url.search : url, { signal: request.signal });
        const page = new DOMParser().parseFromString(await response.text(), "text/html");
        const found = $("#index", page);
        // Without a list, as when the session ended, the page the server wants to show takes over.
        if (!found) return location.assign(url);
        // The list came from a Rule's page; Cancel stays on the page the person is on.
        replaceList(found, location.pathname + url.search);
        index.scrollTop = 0;
        // On a narrow screen the page is what scrolls the list.
        scrollTo(0, 0);
        // The open Rule's forms and links carry the filter too.
        for (const form of all(".pane form")) {
          for (const old of all("[name=q]", form)) old.remove();
          if (fields.has("q")) form.append(Object.assign(document.createElement("input"), { type: "hidden", name: "q", value: fields.get("q") }));
        }
        for (const back of all(".back")) back.href = $(".back", page)?.href ?? back.href;
        const position = $(".position");
        if (position) position.textContent = $(".position", page)?.textContent ?? "";
        // Updated in place, so it keeps the focus of who already moved on to it.
        const next = $(".next");
        const nextFound = $(".next", page);
        if (next && nextFound) {
          for (const name of ["href", "aria-label"]) next.setAttribute(name, nextFound.getAttribute(name));
        } else if (nextFound) $(".actions")?.append(nextFound);
        else if (next) {
          if (next === document.activeElement) box.focus();
          next.remove();
        }
        searched = queryOf(url);
        history.replaceState(history.state, "", url);
        // Until the Rule that Back asked for arrives, the address is not the one of the pane on the page.
        if (shown.split("?")[0] === location.pathname) shown = location.pathname + location.search;
        const rules = new Set(all(".row", index).map((row) => new URL(row.href).pathname)).size;
        const unpicked = $("[data-unpicked]", index).textContent;
        const heard = [rules === 1 ? "1 Rule found" : rules + " Rules found", $("[data-elsewhere]", index)?.textContent, unpicked];
        $("#found").textContent = heard.filter(Boolean).join(". ");
      } catch (error) {
        if (error.name !== "AbortError") search.requestSubmit();
      }
    }, 150);
  });
})();`;
