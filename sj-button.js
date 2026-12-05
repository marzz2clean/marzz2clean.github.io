// Adds an "Install Strawberry Jam" button to Webleste.
// It downloads StrawberryJam2021 plus every required dependency into Celeste/Mods.
(() => {
  "use strict";
  const TARGET = "StrawberryJam2021";
  const GRAPH_URL = "https://maddie480.ovh/celeste/mod_dependency_graph.yaml";
  const UPDATE_URL = "https://maddie480.ovh/celeste/everest_update.yaml";
  const SKIP = new Set(["Everest", "EverestCore", "Celeste"]);
  const PARALLEL = 2;
  let running = false;

  const fmt = (n) => n < 1048576 ? (n / 1024).toFixed(0) + " KB" : n < 1073741824 ? (n / 1048576).toFixed(1) + " MB" : (n / 1073741824).toFixed(2) + " GB";

  /* ---------- button ---------- */
  const btn = document.createElement("button");
  btn.textContent = "Install Strawberry Jam";
  btn.style.cssText = "position:fixed;left:16px;bottom:16px;z-index:2147483646;padding:12px 18px;border-radius:12px;border:0;background:#e3324a;color:#fff;font:700 15px system-ui,sans-serif;box-shadow:0 4px 0 #b81f35,0 10px 24px #0008;cursor:pointer";
  btn.onclick = () => { if (!running) run(); };
  const mount = () => document.body.appendChild(btn);
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);

  /* ---------- YAML parsing for Everest's two index files ---------- */
  const unq = (s) => {
    s = s.trim();
    if (s.length >= 2 && s[0] === "'" && s.endsWith("'")) return s.slice(1, -1).split("''").join("'");
    if (s.length >= 2 && s[0] === '"' && s.endsWith('"')) return s.slice(1, -1);
    return s;
  };
  function parseIndex(text) {
    const map = new Map();
    let cur = null, sec = null;
    for (const line of text.split("\n")) {
      if (!line.trim() || line.startsWith("#")) continue;
      if (line[0] !== " " && line[0] !== "-") {
        const m = line.match(/^(.*):\s*$/);
        if (m) { cur = { name: unq(m[1]), deps: [] }; map.set(cur.name, cur); sec = null; }
        continue;
      }
      if (!cur) continue;
      const key = line.match(/^  ([A-Za-z]+):\s*(.*)$/);
      if (key) {
        sec = key[1];
        if (sec === "URL") cur.url = unq(key[2]);
        else if (sec === "Size") cur.size = Number(key[2]);
        continue;
      }
      if (sec === "Dependencies") {
        const d = line.match(/^\s*- Name:\s*(.+?)\s*$/);
        if (d) cur.deps.push(unq(d[1]));
      }
    }
    return map;
  }

  async function getDir(root, parts) {
    let d = root;
    for (const p of parts) d = await d.getDirectoryHandle(p, { create: true });
    return d;
  }

  async function downloadOne(mods, mod, fileName, onBytes) {
    const partName = fileName + ".part";
    try { await mods.removeEntry(partName); } catch (_) {}
    const res = await window.epoxyFetch(mod.url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const handle = await mods.getFileHandle(partName, { create: true });
    const writable = await handle.createWritable();
    let got = 0;
    const counter = new TransformStream({
      transform(chunk, ctl) { got += chunk.byteLength; onBytes(chunk.byteLength); ctl.enqueue(chunk); },
    });
    await res.body.pipeThrough(counter).pipeTo(writable);
    const size = (await handle.getFile()).size;
    if (mod.size && size !== mod.size) {
      try { await mods.removeEntry(partName); } catch (_) {}
      onBytes(-got);
      throw new Error("size mismatch (got " + size + ", expected " + mod.size + ")");
    }
    // Everest only loads .zip files, so the .part file is ignored until it is complete.
    if (typeof handle.move === "function") {
      try { await mods.removeEntry(fileName); } catch (_) {}
      await handle.move(fileName);
    } else {
      const out = await mods.getFileHandle(fileName, { create: true });
      const w = await out.createWritable();
      await (await handle.getFile()).stream().pipeTo(w);
      await mods.removeEntry(partName);
    }
  }

  async function run() {
    const opts = Object.assign({ dir: ["Celeste", "Mods"], only: null }, window.__sjOpts || {});
    if (typeof window.epoxyFetch !== "function") { alert("Webleste is still loading. Wait a few seconds and press the button again."); return; }
    let wispOk = false;
    try { wispOk = typeof window.store.wispServer === "string"; } catch (_) {}
    if (!wispOk) { alert("Webleste's download proxy is stuck. Reload the page, then press Install Strawberry Jam before opening any menu."); return; }
    running = true;
    btn.disabled = true; btn.style.opacity = "0.6";

    const box = document.createElement("div");
    box.style.cssText = "position:fixed;top:16px;right:16px;z-index:2147483647;width:min(360px,calc(100vw - 32px));max-height:80vh;display:flex;flex-direction:column;gap:8px;padding:14px;background:#141a26;color:#eef;border:1px solid #39465e;border-radius:12px;font:13px system-ui,sans-serif;box-shadow:0 10px 40px #000a";
    const title = document.createElement("b"); title.textContent = "Strawberry Jam installer";
    const status = document.createElement("div"); status.textContent = "Starting...";
    const bar = document.createElement("progress"); bar.max = 1; bar.value = 0; bar.style.width = "100%";
    const logEl = document.createElement("div"); logEl.style.cssText = "overflow:auto;max-height:40vh;font:11px ui-monospace,monospace;white-space:pre-wrap;color:#b9c6dc";
    const closeBtn = document.createElement("button"); closeBtn.textContent = "Close"; closeBtn.disabled = true;
    closeBtn.style.cssText = "align-self:flex-end;padding:6px 12px;border-radius:8px;border:0;background:#2b3a55;color:#fff;cursor:pointer";
    closeBtn.onclick = () => box.remove();
    box.append(title, status, bar, logEl, closeBtn);
    document.body.appendChild(box);
    const log = (s) => { logEl.textContent += s + "\n"; logEl.scrollTop = logEl.scrollHeight; };

    const failed = [];
    try {
      status.textContent = "Downloading Everest's mod list...";
      const [graphText, updateText] = await Promise.all([
        fetch(GRAPH_URL).then((r) => { if (!r.ok) throw new Error("mod graph HTTP " + r.status); return r.text(); }),
        fetch(UPDATE_URL).then((r) => { if (!r.ok) throw new Error("mod list HTTP " + r.status); return r.text(); }),
      ]);
      const graph = parseIndex(graphText);
      const index = parseIndex(updateText);
      if (!index.has(TARGET)) throw new Error(TARGET + " was not found in Everest's mod list.");

      const order = [], seen = new Set(), unknown = [];
      const visit = (n) => {
        if (seen.has(n) || SKIP.has(n)) return;
        seen.add(n);
        for (const d of (graph.get(n) || index.get(n) || { deps: [] }).deps) visit(d);
        if (index.has(n) && index.get(n).url) order.push(index.get(n));
        else unknown.push(n);
      };
      visit(TARGET);
      const list = opts.only ? order.filter((m) => opts.only.includes(m.name)) : order;
      log("Strawberry Jam needs " + order.length + " mods in total.");
      if (unknown.length) log("Not in Everest's list (skipped): " + unknown.join(", "));

      const root = await navigator.storage.getDirectory();
      const mods = await getDir(root, opts.dir);

      const existing = new Map();
      for await (const [name, h] of mods.entries()) {
        if (h.kind === "file" && name.toLowerCase().endsWith(".zip")) existing.set(name, (await h.getFile()).size);
      }
      const sizes = new Set(existing.values());
      const fileNameFor = (m) => m.name.replace(/[^A-Za-z0-9._-]+/g, "_") + ".zip";
      const todo = list.filter((m) => {
        const have = existing.get(fileNameFor(m));
        if (have === m.size || (m.size && sizes.has(m.size))) { log("Already installed: " + m.name); return false; }
        return true;
      });

      const total = todo.reduce((n, m) => n + (m.size || 0), 0);
      log(todo.length + " to download, " + fmt(total) + ".");
      try { if (navigator.storage.persist) await navigator.storage.persist(); } catch (_) {}
      try {
        const est = await navigator.storage.estimate();
        const free = est.quota - est.usage;
        log("Browser storage free: " + fmt(free) + ".");
        if (free < total * 1.05 && !confirm("This needs about " + fmt(total) + " but only " + fmt(free) + " of browser storage looks free. The install will probably fail partway. Try anyway?")) {
          throw new Error("Cancelled: not enough storage.");
        }
      } catch (e) { if (String(e.message).startsWith("Cancelled")) throw e; }

      let done = 0, bytes = 0, idx = 0;
      const tick = () => {
        bar.value = total ? Math.min(1, bytes / total) : 1;
        status.textContent = "Downloaded " + done + "/" + todo.length + " mods - " + fmt(bytes) + " of " + fmt(total);
      };
      tick();
      const worker = async () => {
        while (idx < todo.length) {
          const m = todo[idx++];
          const fileName = fileNameFor(m);
          let ok = false;
          for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
            try {
              await downloadOne(mods, m, fileName, (n) => { bytes += n; tick(); });
              ok = true;
            } catch (e) {
              log(m.name + ": attempt " + attempt + " failed: " + (e && e.message));
            }
          }
          if (ok) { done++; log("Installed " + m.name + " (" + fmt(m.size || 0) + ")"); }
          else failed.push(m.name);
          tick();
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, worker));

      if (failed.length) {
        status.textContent = "Finished with " + failed.length + " failed mod(s). Press the button again to retry just those.";
        log("Failed: " + failed.join(", "));
      } else {
        bar.value = 1;
        status.textContent = "Done! Reload the page and press Play to load Strawberry Jam.";
      }
    } catch (e) {
      status.textContent = "Stopped: " + (e && e.message);
      log(String(e && e.stack || e));
    } finally {
      running = false;
      window.__sjLastFailed = failed;
      closeBtn.disabled = false;
      btn.disabled = false; btn.style.opacity = "";
    }
  }
})();
