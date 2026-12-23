// Runs in the browser, on every page. Every journey also works without it.

// In the head, before the first paint: the theme the person chose in the menu.
export const themeScript = `try { document.documentElement.dataset.theme = localStorage.theme || ""; } catch {}`;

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
    $("form", menu)?.addEventListener("submit", () => { try { sessionStorage.clear(); } catch {} });
  }

  // The outcome was shown; reloading the page or sharing its address must not show it again.
  const message = $(".message[data-url]");
  if (message) history.replaceState(null, "", message.dataset.url);

  // The text typed in a form stays until it is saved, so an expired session or a closed form does not lose it.
  const draftKey = (form) => "draft:" + new URL(form.action).pathname + ":" + (form.dataset.question || "");
  const sent = store.get("sent");
  if (sent && message && !message.classList.contains("refused")) store.remove(sent);
  store.remove("sent");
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
    text.addEventListener("input", () => store.set(key, text.value));
    form.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
    form.addEventListener("submit", () => store.set("sent", key));
    if (!text.value && store.get(key)) {
      text.value = store.get(key);
      details.open = true;
    }
  }

  const index = $("#index");
  if (!index) return;
  index.scrollTop = Number(store.get("index-scroll"));
  addEventListener("pagehide", () => store.set("index-scroll", String(index.scrollTop)));
  const current = all("[aria-current=page]", index);
  const inView = (row) => {
    const { top, bottom } = row.getBoundingClientRect();
    const frame = index.getBoundingClientRect();
    return top >= frame.top + 40 && bottom <= frame.bottom;
  };
  if (current.length && !current.some(inView)) current[0].scrollIntoView({ block: "center" });

  const search = $(".find");
  const box = $("[name=q]", search);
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
        const found = $("#index", new DOMParser().parseFromString(await response.text(), "text/html"));
        // Without a list, as when the session ended, the page the server wants to show takes over.
        if (!found) return location.assign(url);
        index.replaceChildren(...found.childNodes);
        index.scrollTop = 0;
        history.replaceState(null, "", url);
        const rules = new Set(all(".row", index).map((row) => new URL(row.href).pathname)).size;
        $("#found").textContent = rules === 1 ? "1 Rule found" : rules + " Rules found";
      } catch (error) {
        if (error.name !== "AbortError") search.requestSubmit();
      }
    }, 150);
  });
})();`;
