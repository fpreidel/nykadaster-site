// NUMBERS READ LIKE NUMBERS, in every box on every page (Frans 2026-12-31: "when advancing out of the field, all phone number should automaically be shown as such, all amounts need to be
// shown with $ and all numbers should get the thousands"). One rule for the app and the guest page, so no box has to do it by itself.
// A box says what it holds: type="tel" or data-fmt="tel", data-fmt="usd", data-fmt="num". Years, codes, license and policy numbers and percentages say nothing and stay as typed.
// data-only: the box holds nothing but a number, so words are not kept (it was a type="number" box, which cannot show a $ or a comma).
const kadRaw = v => String(v ?? "").replace(/[$,\s]/g, "");
// the number itself, for whoever saves or adds it up: "$1,250.50" is 1250.5; null when it is no number
const kadNum = v => { const s = kadRaw(v); return /^-?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null; };
const kadShow = (v, kind) => { const n = kadNum(v); if (n === null) return String(v ?? "").trim();
  return kind === "usd" ? (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", n % 1 ? {minimumFractionDigits: 2, maximumFractionDigits: 2} : {}) : n.toLocaleString("en-US", {maximumFractionDigits: 4}); };
// (212) 555-0148, with an extension behind it when there is one. A number from another country (+44 ...) stays as typed; one with digits missing is still shown like a telephone number.
const kadTel = v => { const s = String(v ?? "").trim(), m = s.match(/^([^a-z]*?)\s*(?:,|#|x|ext\.?|extension)\s*(\d{1,6})$/i), t = m ? m[1] : s; if (/[a-z@]/i.test(t) || (/^\+/.test(t) && !/^\+\s*1(?!\d{11})/.test(t))) return s;
  const d = t.replace(/\D/g, "").replace(/^1(?=\d)/, ""), x = m ? " x" + m[2] : ""; if (d.length > 10 || d.length < 7) return s;
  return (d.length === 7 ? `${d.slice(0, 3)}-${d.slice(3)}` : `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`) + x; };
const kadTelShort = v => { const s = String(v ?? "").trim(), d = s.replace(/\D/g, "").replace(/^1(?=\d)/, ""); return !!s && !/^\+(?!\s*1)/.test(s) && !/[a-z@]/i.test(s) && d.length < 10; };
(() => {
  const kind = i => i instanceof HTMLInputElement && !i.readOnly ? i.dataset.fmt || (i.type === "tel" ? "tel" : "") : "";
  let note = null, at = null;
  const hush = () => { if (note) note.remove(); note = at = null; };
  const tell = i => { hush(); const r = i.getBoundingClientRect(); if (!r.width) return; note = document.createElement("div"); note.setAttribute("role", "status"); note.textContent = "Check the phone number."; at = i;
    note.style.cssText = `position:absolute;z-index:99999;left:${r.left + scrollX}px;top:${r.bottom + scrollY + 4}px;padding:6px 10px;background:#0a0b0d;color:#fff;font:400 15px/1.3 "Helvetica Neue",Arial,sans-serif;pointer-events:none`; document.body.append(note); const mine = note; setTimeout(() => { if (note === mine) hush(); }, 6000); };
  const tidy = i => { const k = kind(i); if (!k) return; const was = i.value; if (!was.trim()) return; const now = k === "tel" ? kadTel(was) : "only" in i.dataset && kadNum(was) === null ? "" : kadShow(was, k); if (now !== was) i.value = now; };
  // on the window and on the way down, so it is done before the box's own saving reads the value
  addEventListener("change", e => tidy(e.target), true);
  addEventListener("blur", e => { const i = e.target; if (!kind(i)) return; tidy(i); if (kind(i) === "tel" && kadTelShort(i.value)) tell(i); }, true);
  addEventListener("input", e => { if (e.target === at) hush(); }, true); addEventListener("focus", e => { if (e.target === at) hush(); }, true);
})();
