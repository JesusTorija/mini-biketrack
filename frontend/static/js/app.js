function bootApp() {
    const langSelector = document.getElementById("language-selector");
    if (langSelector && typeof currentLang !== "undefined" && typeof setLanguage === "function") {
        langSelector.value = currentLang;
        langSelector.addEventListener("change", (e) => setLanguage(e.target.value));
        setLanguage(currentLang);
    }

    initShellAndAuth();
    initSimulator();
}

window.addEventListener("hors-categorie:mounted", bootApp, { once: true });
if (document.readyState === "complete" || document.readyState === "interactive") {
    setTimeout(bootApp, 0);
} else {
    document.addEventListener("DOMContentLoaded", bootApp, { once: true });
}