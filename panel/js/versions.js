// Earlier versions of the site (recorded before and after every job), with "go back".
import { api, ask, guarded, h, isBusy, time, toast } from "./core.js";
import { render } from "./router.js";

/** Earlier versions of the site (recorded before and after every job), with "go back". */
export function versionsCard(d) {
  const slug = d.status.slug;
  const list = h("ul", { class: "versions" }, h("li", { class: "muted small", text: "Yükleniyor…" }));
  const card = h(
    "details",
    { class: "card advanced", open: false },
    h("summary", { text: "Sürüm Geçmişi" }),
    h("p", {
      class: "muted small",
      text: "Her işlemden önce ve sonra site kaydedilir. Bir sürüme dönüldüğünde metinler, görseller ve site kodu o hâline gelir; onayın yeniden verilmesi gerekir.",
    }),
    list,
  );
  card.addEventListener("toggle", async () => {
    if (!card.open || card.dataset.loaded) return;
    card.dataset.loaded = "1";
    const r = await guarded(() => api("GET", `/api/clients/${slug}/versions`));
    if (!r) return;
    if (!r.versions.length) {
      list.replaceChildren(h("li", { class: "muted small", text: "Henüz kayıtlı sürüm yok." }));
      return;
    }
    list.replaceChildren(
      ...r.versions.map((v, i) =>
        h(
          "li",
          {},
          h("span", { class: "when", text: time(v.at) }),
          h("span", { class: "what", text: i === 0 ? `${v.message} (şu anki)` : v.message }),
          i === 0
            ? null
            : h(
                "button",
                {
                  class: "btn btn-sm",
                  type: "button",
                  disabled: isBusy(),
                  onclick: async () => {
                    if (
                      !(await ask({
                        title: "Bu sürüme dön",
                        body: `Site "${v.message}" sonrasındaki hâline döndürülecek.\n\nSonraki değişiklikler kaybolmaz, listede kalır.`,
                        confirm: "Geri al",
                      }))
                    )
                      return;
                    const res = await guarded(() => api("POST", `/api/clients/${slug}/versions/restore`, { id: v.id }));
                    if (res) {
                      toast("Geri alındı. Siteyi yeniden oluşturup bak.");
                      render();
                    }
                  },
                },
                "Bu Sürüme Dön",
              ),
        ),
      ),
    );
  });
  return card;
}
