window.dataLayer = window.dataLayer || [];
function gtag() { dataLayer.push(arguments); }
gtag("js", new Date());
gtag("config", "G-LQX80ZYHE0");

(async () => {
  const slots = [
    ["#slot-header", "/static/partials/header.html"],
    ["#slot-login-modal", "/static/partials/login-modal.html"],
    ["#slot-sidebar-nav", "/static/partials/sidebar-nav.html"],
    ["#slot-view-simulator", "/static/partials/view-simulator.html"],
    ["#slot-view-simulations", "/static/partials/view-simulations.html"],
    ["#slot-view-profile", "/static/partials/view-profile.html"],
    ["#slot-view-connections", "/static/partials/view-connections.html"],
    ["#slot-simulator-params", "/static/partials/simulator-params.html"],
    ["#slot-simulator-results", "/static/partials/simulator-results.html"],
  ];

  try {
    // 1. Cargar primero las vistas para que existan los slots internos (#slot-simulator-params / results)
    for (const [sel, url] of slots) {
      const el = document.querySelector(sel);
      if (!el) continue;

      const res = await fetch(url);
      if (!res.ok) throw new Error(`Error cargando ${url}: ${res.status}`);

      const html = await res.text();
      if (el.classList.contains("slot-contents")) {
        el.innerHTML = html;
      } else {
        el.outerHTML = html;
      }
    }

    // 2. Cargar scripts de aplicación en orden tras montar el DOM
    const scripts = [
      "/static/js/state.js?v=1.0",
      "/static/js/i18n.js?v=1.0",
      "/static/js/firebase-auth.js?v=1.0",
      "/static/js/shell.js?v=1.0",
      "/static/js/simulator.js?v=1.0",
      "/static/js/view-simulations.js?v=1.0",
      "/static/js/view-profile.js?v=1.0",
      "/static/js/app.js?v=2.3",
    ];

    for (const src of scripts) {
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = src;
        s.onload = resolve;
        s.onerror = () => reject(new Error(`Error cargando script: ${src}`));
        document.body.appendChild(s);
      });
    }

    // 3. Notificar que los fragmentos y scripts están listos
    window.dispatchEvent(new CustomEvent("hors-categorie:mounted"));
  } catch (err) {
    console.error("Fallo durante el arranque de la aplicación:", err);
  }
})();