import { $, api, state, STATUS_POLL_MS } from "./js/core.js";
import { rememberedLang, setLang } from "./js/i18n.js";
import { fmtDuration } from "./js/jobs.js";
import { refreshStatus, render, renderSidebar } from "./js/router.js";

$("#theme").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("arke-theme", next);
  } catch {}
});

setInterval(refreshStatus, STATUS_POLL_MS);

$("#search").addEventListener("input", (e) => {
  state.search = e.target.value.toLowerCase();
  renderSidebar();
});

window.addEventListener("hashchange", () => {
  state.libEdit = null;
  render();
});

setInterval(() => {
  const p = $("#job-progress");
  if (!p) return;
  const secs = (Date.now() - Date.parse(p.dataset.started)) / 1000;
  const typical = Number(p.dataset.typical) || 0;
  const el = $("#job-elapsed");
  if (el) el.textContent = `Geçen süre ${fmtDuration(secs)}`;
  const bar = $("#job-bar");
  if (bar && typical) bar.style.width = `${Math.min(95, (secs / typical) * 85)}%`;
}, 1000);

(async () => {
  setLang(rememberedLang());
  const settings = await api("GET", "/api/settings").catch(() => null);
  if (settings?.panelLanguage) setLang(settings.panelLanguage);
  await refreshStatus();
  render();
})();
