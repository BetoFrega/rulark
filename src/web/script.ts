// Runs in the browser, on every page. Every journey also works without it.

// In the head, before the first paint: the theme the person chose, and that the page can count on the script.
export const headScript = `document.documentElement.classList.add("scripted"); try { document.documentElement.dataset.theme = localStorage.theme || ""; } catch {}`;

export const pageScript = `(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  // Storage can be blocked by the browser's settings; the page then works without what it keeps.
  const store = {
    get: (key) => { try { return sessionStorage.getItem(key); } catch { return null; } },
    set: (key, value) => { try { sessionStorage.setItem(key, value); } catch {} },
    remove: (key) => { try { sessionStorage.removeItem(key); } catch {} },
  };

  const format = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
  for (const time of all("time[datetime]")) time.textContent = format.format(new Date(time.dateTime));

  // A sent form says so on the pressed button, and nothing else is sent while the answer is on its way. The browser
  // leaves the page when the answer arrives.
  const sending = Object.assign(document.createElement("p"), { className: "hidden-text" });
  // Without the status role: the outcome of a form is the only status of its page.
  sending.setAttribute("aria-live", "polite");
  document.body.append(sending);
  let busy;
  let slow = [];
  const say = (text, shown) => {
    sending.className = shown ? "message refused unanswered" : "hidden-text";
    sending.textContent = text;
    if (!shown) return;
    const dismiss = Object.assign(document.createElement("button"), { type: "button", className: "dismiss", textContent: "×", ariaLabel: "Dismiss" });
    dismiss.addEventListener("click", () => say(""));
    sending.append(dismiss);
  };
  const release = () => {
    slow.forEach(clearTimeout);
    busy?.removeAttribute("aria-busy");
    busy?.removeAttribute("aria-disabled");
    busy = undefined;
  };
  // In the capture phase, so a form that is held back runs none of its own listeners.
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (form.method !== "post") return;
    if (busy) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    say("");
    busy = event.submitter ?? $("[type=submit]", form) ?? form;
    // Not disabled, which would leave the button's own value out of the form and move the focus away.
    busy.setAttribute("aria-busy", "true");
    busy.setAttribute("aria-disabled", "true");
    slow = [
      setTimeout(say, 300, "Sending…"),
      setTimeout(() => {
        release();
        // Allowing an agent can hand over to its app and leave this page as it is, though Rulark answered.
        if (!("handoff" in form.dataset)) say("Rulark has not answered. It may have saved what you sent: reload the page to check before you send it again.", true);
      }, 30000),
    ];
  }, true);
  // Going back can show the page as it was left, still waiting.
  addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    release();
    say("");
  });

  // The way this person reads the pending change on this page.
  document.addEventListener("change", (event) => {
    if (event.target.name === "change-view") document.documentElement.dataset.changeView = event.target.value;
  });

  const menu = $(".menu");
  if (menu) {
    const theme = $("[name=theme]", menu);
    theme.closest("label").hidden = false;
    try { theme.value = localStorage.theme || ""; } catch {}
    theme.addEventListener("change", () => {
      document.documentElement.dataset.theme = theme.value;
      try { localStorage.theme = theme.value; } catch {}
    });
    document.addEventListener("click", (event) => { if (!menu.contains(event.target)) menu.open = false; });
    menu.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      menu.open = false;
      $("summary", menu).focus();
    });
    // What someone typed stays in this browser tab only until they sign out.
    $("form[action='/sign-out']", menu)?.addEventListener("submit", () => { try { sessionStorage.clear(); } catch {} });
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
  if (message) history.replaceState(null, "", message.dataset.url);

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
  for (const details of all(".action")) {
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

  // Every Rule's page has the same shape, so another one than the last read in this tab slides in. The narrow list
  // hides the Rule, which then was not read.
  const rule = $("#rule");
  if (rule?.dataset.rule && rule.offsetParent) {
    const last = store.get("rule");
    if (last && last !== rule.dataset.rule) rule.classList.add("entered");
    store.set("rule", rule.dataset.rule);
    // Going back can show a page without running this again.
    addEventListener("pageshow", (event) => { if (event.persisted) store.set("rule", rule.dataset.rule); });
  }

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
  const keepPicks = () => {
    store.set("picks", JSON.stringify({ ids: picks(), text: $("textarea", several()).value, roles: rolesThen, space: several().dataset.space }));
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
  const restorePicks = ({ ids: before, text }) => {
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

  addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    box.select();
  });
  // Narrows the list while the person types; the Rule they are reading stays open.
  let waiting;
  let request;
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
        const picked = { ids: picks(), text: $("textarea", several()).value };
        const said = $("[data-unpicked]", index).textContent;
        index.replaceChildren(...found.childNodes);
        watchFilters();
        sayUnpicked(said);
        restorePicks(picked);
        // The list came from a Rule's page; Cancel stays on the page the person is on.
        $("[data-clear]", index).href = location.pathname + url.search;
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
        history.replaceState(null, "", url);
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
