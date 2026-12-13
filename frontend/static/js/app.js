function bootApp() {
    const langSelector = document.getElementById("language-selector");
    if (langSelector && typeof currentLang !== "undefined" && typeof setLanguage === "function") {
        langSelector.value = currentLang;
        langSelector.addEventListener("change", (e) => setLanguage(e.target.value));
        setLanguage(currentLang);
    }

    if (typeof initShellAndAuth === "function") {
        initShellAndAuth();
    }
    if (typeof initSimulator === "function") {
        initSimulator();
    }
}

window.addEventListener("hors-categorie:mounted", bootApp, { once: true });