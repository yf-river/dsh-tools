// 日晷的夜空：整页星空，星星一次生成；切到夜里时按离开关的远近依次亮起，亮完就停，不逐帧画

// 整页夜空：星星一次生成；切到夜里时按离开关的远近依次亮起，亮完就停，不逐帧画
export function rgNightSky(el) {
  const cv = el.querySelector("canvas"), ctx = cv.getContext("2d");
  const host = el.closest(".lf-host") || el.parentElement;
  const calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let stars = [], W = 0, H = 0, raf = 0, p = 1, ox = 0, oy = 0;
  const draw = () => {
    ctx.clearRect(0, 0, W, H);
    const D = Math.hypot(W, H) || 1;
    for (const st of stars) {
      let k = 1;
      if (p < 1) {
        const d = Math.hypot(st.x - ox, st.y - oy) / D;
        k = Math.max(0, Math.min(1, (p - d * 0.7) / 0.3));
      }
      if (!k) continue;
      ctx.globalAlpha = st.a * k;
      ctx.fillStyle = st.c;
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.z * (0.6 + 0.4 * k), 0, 6.283);
      ctx.fill();
      if (st.z > 1.5) {
        ctx.globalAlpha = st.a * k * 0.18;
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.z * 3, 0, 6.283);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  };
  const build = () => {
    const h = host.clientHeight || window.innerHeight;
    el.style.setProperty("--rg-h", h + "px");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = el.clientWidth;
    H = h;
    if (!W || !H) return;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    let s = 13;
    const r = () => (s = (s * 9301 + 49297) % 233280) / 233280;
    stars = Array.from({ length: Math.round(W * H / 5200) }, () => ({ x: r() * W, y: r() * H, z: r() < 0.08 ? 1.6 + r() * 0.8 : 0.5 + r(), a: 0.25 + r() * 0.65, c: r() < 0.15 ? "rgb(255,236,210)" : r() < 0.3 ? "rgb(210,222,255)" : "#fff" }));
    el.querySelectorAll(".tw").forEach((e) => e.remove());
    for (let i = 0; i < 12; i++) {
      const e = document.createElement("i");
      e.className = "tw";
      e.style.left = r() * 100 + "%";
      e.style.top = r() * 100 + "%";
      e.style.setProperty("--d", (r() * 3).toFixed(2) + "s");
      el.appendChild(e);
    }
    draw();
  };
  const ro = new ResizeObserver(build);
  ro.observe(el);
  if (host !== el.parentElement) ro.observe(host);
  build();
  return {
    full() {
      cancelAnimationFrame(raf);
      p = 1;
      draw();
    },
    stop() {
      cancelAnimationFrame(raf);
      ro.disconnect();
    }
  };
}
