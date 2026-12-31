function initShellAndAuth() {
    const appSidebar = document.getElementById("app-sidebar");
    const navToggleBtn = document.getElementById("nav-toggle-btn");

    if (appSidebar && navToggleBtn) {
        navToggleBtn.addEventListener("click", () => {
            const expanded = appSidebar.classList.toggle("expanded");
            navToggleBtn.setAttribute("aria-expanded", String(expanded));
        });
    }

    const navItems = document.querySelectorAll(".nav-item[data-view]");
    navItems.forEach(item => {
        item.addEventListener("click", (e) => {
            e.preventDefault();
            const viewName = item.getAttribute("data-view");
            if (typeof window.setActiveView === "function") {
                window.setActiveView(viewName);
            }
        });
    });

    const btnLoginOpen = document.getElementById("btn-login-open");
    const loginModal = document.getElementById("login-modal");
    const closeLoginModal = document.getElementById("close-login-modal");

    if (btnLoginOpen && loginModal) {
        btnLoginOpen.addEventListener("click", () => loginModal.classList.remove("hidden"));
    }
    if (closeLoginModal && loginModal) {
        closeLoginModal.addEventListener("click", () => loginModal.classList.add("hidden"));
    }
    if (loginModal) {
        loginModal.addEventListener("click", (e) => {
            if (e.target === loginModal) loginModal.classList.add("hidden");
        });
    }

    const navLogoutBtn = document.getElementById("nav-logout-btn");
    if (navLogoutBtn) {
        navLogoutBtn.addEventListener("click", async (event) => {
            event.preventDefault();
            try {
                if (typeof window.horsFirebaseSignOut === "function") {
                    await window.horsFirebaseSignOut();
                }
            } catch (error) {
                console.warn("No se pudo cerrar la sesión de Firebase:", error);
            }
            window.location.href = "/auth/logout";
        });
    }

    checkAuthStatus();
}

window.setActiveView = function (viewName) {
    const navItems = document.querySelectorAll(".nav-item[data-view]");
    navItems.forEach(ni => ni.classList.remove("active"));

    const item = document.querySelector(`.nav-item[data-view="${viewName}"]`);
    if (item) item.classList.add("active");

    document.querySelectorAll(".app-view").forEach(view => {
        view.classList.add("hidden");
        view.classList.remove("active");
    });

    const activeView = document.getElementById(`view-${viewName}`);
    if (activeView) {
        activeView.classList.remove("hidden");
        activeView.classList.add("active");
    }

    window.dispatchEvent(new CustomEvent("view-activated", { detail: { viewName } }));
};

function applyAuthUser(user) {
    window.__hcAuthenticated = true;
    const btnLoginOpen = document.getElementById("btn-login-open");
    const navLogoutBtn = document.getElementById("nav-logout-btn");
    const navUserAvatar = document.getElementById("nav-user-avatar");
    const navUserName = document.getElementById("nav-user-name");
    const stravaStatusText = document.getElementById("connection-status-strava");
    const stravaActionBtn = document.getElementById("connection-action-strava");

    if (btnLoginOpen) btnLoginOpen.classList.add("hidden");
    if (navLogoutBtn) navLogoutBtn.classList.remove("hidden");
    if (navUserName) navUserName.textContent = user.name || "Ciclista";
    if (user.avatar_url && navUserAvatar) {
        navUserAvatar.src = user.avatar_url;
    }

    if (stravaStatusText && stravaActionBtn) {
        const hasStrava = Array.isArray(user.connected_providers || user.providers) && (user.connected_providers || user.providers).includes("strava");
        if (hasStrava) {
            stravaStatusText.textContent = "Estado: Conectado 🟢";
            stravaActionBtn.innerHTML = `<button type="button" onclick="disconnectProvider('strava')" class="btn-login" style="background:#333; width:100%;">Desconectar Strava</button>`;
        } else {
            stravaStatusText.textContent = "Estado: Desconectado 🔴";
            stravaActionBtn.innerHTML = `<a href="/auth/strava/login" class="oauth-btn strava-btn" style="text-align: center; display: block;">Conectar con Strava</a>`;
        }
    }
    window.dispatchEvent(new CustomEvent("hc:auth-changed", { detail: { authenticated: true, user } }));
}

function applyGuest() {
    window.__hcAuthenticated = false;
    const btnLoginOpen = document.getElementById("btn-login-open");
    const navLogoutBtn = document.getElementById("nav-logout-btn");
    const navUserName = document.getElementById("nav-user-name");
    const stravaStatusText = document.getElementById("connection-status-strava");
    const stravaActionBtn = document.getElementById("connection-action-strava");

    if (btnLoginOpen) btnLoginOpen.classList.remove("hidden");
    if (navLogoutBtn) navLogoutBtn.classList.add("hidden");
    if (navUserName) navUserName.textContent = "Invitado";
    if (stravaStatusText) stravaStatusText.textContent = "Estado: Inicia sesión para conectar";
    if (stravaActionBtn) {
        stravaActionBtn.innerHTML = `<a href="/auth/strava/login" class="oauth-btn strava-btn" style="text-align: center; display: block;">Conectar con Strava</a>`;
    }
}

async function checkAuthStatus() {
    try {
        const response = await fetch("/auth/me");
        if (response.ok) {
            applyAuthUser(await response.json());
        } else {
            applyGuest();
        }
    } catch (error) {
        applyGuest();
        console.error("Error verificando sesión:", error);
    }
}

window.disconnectProvider = async function(provider) {
    if (!confirm(`¿Estás seguro de que deseas desconectar ${provider}?`)) return;
    try {
        const res = await fetch(`/auth/disconnect/${provider}`, { method: "POST" });
        if (res.ok) {
            alert(`Servicio ${provider} desconectado correctamente.`);
            checkAuthStatus();
        } else {
            alert("Error al desconectar el servicio.");
        }
    } catch (e) {
        console.error(e);
    }
};