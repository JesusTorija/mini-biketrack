function resizeAllPlots() {
    if (typeof Plotly === "undefined") return;

    ["chart-map", "chart-elevation", "chart-combined", "chart-fatigue", "chart-wprime"].forEach((id) => {
        const el = document.getElementById(id);
        if (!el || !el.data) return;
        Plotly.Plots.resize(el);
    });
}

function initSimulator() {
    const toggleButton = document.getElementById("toggle-sidebar-btn");
    const paramsSidebar = document.getElementById("sidebar");

    if (toggleButton && paramsSidebar && !toggleButton.dataset.boundToggle) {
        toggleButton.dataset.boundToggle = "1";
        toggleButton.addEventListener("click", () => {
            const hidden = paramsSidebar.classList.toggle("is-hidden");
            toggleButton.textContent = hidden ? "▶" : "◀";
            resizeAllPlots();
            setTimeout(resizeAllPlots, 360);
        });
    }

    loadInitialConfig();
    loadExampleTracks();

    const loadExampleBtn = document.getElementById("btn-load-example");
    if (loadExampleBtn) {
        loadExampleBtn.addEventListener("click", handleLoadExample);
    }

    initCollapsibleBlocks();
    initProfileLoader();

    const simForm = document.getElementById("sim-form");
    if (simForm) {
        simForm.addEventListener("submit", handleSimulationSubmit);
    }

    bindSaveSimulationButton();

    const fileInput = document.getElementById("route-file");
    const nameEl = document.getElementById("route-file-name");
    if (fileInput) {
        fileInput.addEventListener("change", () => {
            window.__hcSavedRouteFile = null;
            if (nameEl) nameEl.textContent = fileInput.files[0]?.name || "";
        });
    }

    window.addEventListener("resize", () => {
        clearTimeout(window.__hcResizeTimer);
        window.__hcResizeTimer = setTimeout(resizeAllPlots, 120);
    });
}

async function loadInitialConfig() {
    try {
        const response = await fetch(CONFIG_API_URL);
        if (!response.ok) return;

        const config = await response.json();

        if (config.firebase_configured !== undefined) {
            setFirebaseConfigured(config.firebase_configured);
        }

        if (config.cyclist) {
            setInputValue("weight_kg", config.cyclist.weight_kg);
            setInputValue("bike_weight_kg", config.cyclist.bike_weight_kg);
            setInputValue("ftp_watts", config.cyclist.ftp_watts);
            setInputValue("intensity_factor", config.cyclist.intensity_factor);
            setInputValue("w_prime_kj", config.cyclist.w_prime_kj);
            setInputValue("fatigue_rate_per_1000kj", config.cyclist.fatigue_rate_per_1000kj);
            setInputValue("cda_seated", config.cyclist.cda_seated);
            setInputValue("cda_standing", config.cyclist.cda_standing);
            setInputValue("rolling_resistance_cr", config.cyclist.rolling_resistance_cr);
        }

        if (config.power_strategy) {
            setInputValue("climb_gradient_threshold", config.power_strategy.climb_gradient_threshold);
            setInputValue("descent_gradient_threshold", config.power_strategy.descent_gradient_threshold);
            setInputValue("descent_power_watts", config.power_strategy.descent_power_watts);
            setInputValue("false_flat_power_factor", config.power_strategy.false_flat_power_factor);
            setInputValue("exhausted_power_multiplier", config.power_strategy.exhausted_power_multiplier);
        }

        if (config.simulation_limits) {
            setInputValue("max_descent_speed_kmh", config.simulation_limits.max_descent_speed_kmh);
            setInputValue("descent_braking_factor", config.simulation_limits.descent_braking_factor);
            setInputValue("braking_speed_threshold_kmh", config.simulation_limits.braking_speed_threshold_kmh);
            setInputValue("technical_descent_damping", config.simulation_limits.technical_descent_damping);
        }

        if (config.smooth_radius_1 !== undefined) setInputValue("smooth_radius_1", config.smooth_radius_1);
        if (config.smooth_radius_2 !== undefined) setInputValue("smooth_radius_2", config.smooth_radius_2);
    } catch (error) {
        console.warn("Error al cargar la configuración inicial:", error);
    }
}

function loadSavedConfig(config) {
    if (!config) return;
    const c = config.cyclist || {};
    const p = config.power_strategy || {};
    const l = config.simulation_limits || {};

    setInputValue("weight_kg", c.weight_kg);
    setInputValue("bike_weight_kg", c.bike_weight_kg);
    setInputValue("ftp_watts", c.ftp_watts);
    setInputValue("intensity_factor", c.intensity_factor);
    setInputValue("w_prime_kj", c.w_prime_kj);
    setInputValue("cda_seated", c.cda_seated);
    setInputValue("cda_standing", c.cda_standing);
    setInputValue("rolling_resistance_cr", c.rolling_resistance_cr);
    setInputValue("fatigue_rate_per_1000kj", c.fatigue_rate_per_1000kj);

    setInputValue("climb_gradient_threshold", p.climb_gradient_threshold);
    setInputValue("descent_gradient_threshold", p.descent_gradient_threshold);
    setInputValue("descent_power_watts", p.descent_power_watts);
    setInputValue("false_flat_power_factor", p.false_flat_power_factor);
    setInputValue("exhausted_power_multiplier", p.exhausted_power_multiplier);

    setInputValue("max_descent_speed_kmh", l.max_descent_speed_kmh);
    setInputValue("descent_braking_factor", l.descent_braking_factor);
    setInputValue("braking_speed_threshold_kmh", l.braking_speed_threshold_kmh);
    setInputValue("technical_descent_damping", l.technical_descent_damping);

    setInputValue("smooth_radius_1", config.smooth_radius_1);
    setInputValue("smooth_radius_2", config.smooth_radius_2);
}

window.loadSavedConfig = loadSavedConfig;

async function loadExampleTracks() {
    try {
        const response = await fetch("/api/v1/examples");
        if (!response.ok) return;
        const data = await response.json();

        const select = document.getElementById("example-select");
        if (select && data.examples && data.examples.length > 0) {
            data.examples.forEach(filename => {
                const option = document.createElement("option");
                option.value = filename;
                option.textContent = filename.replace(/\.[^/.]+$/, "").toUpperCase();
                select.appendChild(option);
            });
        }
    } catch (e) {
        console.warn("No se pudieron cargar las rutas de ejemplo", e);
    }
}

async function handleLoadExample() {
    const select = document.getElementById("example-select");
    const filename = select ? select.value : "";
    if (!filename) return alert(t("alertSelectExample"));

    try {
        const response = await fetch(`/tracks/${filename}`);
        if (!response.ok) throw new Error("No se pudo descargar el archivo de ejemplo.");

        const blob = await response.blob();
        const mimeType = filename.endsWith(".fit") ? "application/octet-stream" : "application/gpx+xml";
        const file = new File([blob], filename, { type: mimeType });

        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        document.getElementById("route-file").files = dataTransfer.files;

        alert(t("alertExampleSuccess", { filename }));
    } catch (err) {
        alert(`Error: ${err.message}`);
    }
}

async function handleSimulationSubmit(e) {
    e.preventDefault();
    const form = document.getElementById("sim-form");
    if (form) {
        form.querySelectorAll('input[type="number"]').forEach((input) => {
            input.value = input.value.replace(",", ".");
        });
        if (!form.reportValidity()) return;
    }
    const fileInput = document.getElementById("route-file");
    let file = fileInput ? fileInput.files[0] : null;
    console.log("Submit: fileInput.files[0]=", file ? file.name : null, "| __hcSavedRouteFile=", !!window.__hcSavedRouteFile);
    if (!file && window.__hcSavedRouteFile) {
        const saved = window.__hcSavedRouteFile;
        file = new File([saved.blob], saved.name, { type: saved.type });
    }
    if (!file) return alert(t("alertNoFile"));

    const btn = document.getElementById("btn-simulate");
    setBtnLoading(btn, true, "btnSimulating", "btnSimulate");

    const configData = {
        cyclist: {
            weight_kg: parseFloatLocale(document.getElementById("weight_kg").value),
            bike_weight_kg: parseFloatLocale(document.getElementById("bike_weight_kg").value),
            ftp_watts: parseInt(document.getElementById("ftp_watts").value, 10),
            intensity_factor: parseFloatLocale(document.getElementById("intensity_factor").value),
            w_prime_kj: parseFloatLocale(document.getElementById("w_prime_kj").value),
            cda_seated: parseFloatLocale(document.getElementById("cda_seated").value),
            cda_standing: parseFloatLocale(document.getElementById("cda_standing").value),
            rolling_resistance_cr: parseFloatLocale(document.getElementById("rolling_resistance_cr").value),
            fatigue_rate_per_1000kj: parseFloatLocale(document.getElementById("fatigue_rate_per_1000kj").value)
        },
        power_strategy: {
            climb_gradient_threshold: parseFloatLocale(document.getElementById("climb_gradient_threshold").value),
            descent_gradient_threshold: parseFloatLocale(document.getElementById("descent_gradient_threshold").value),
            descent_power_watts: parseFloatLocale(document.getElementById("descent_power_watts").value),
            false_flat_power_factor: parseFloatLocale(document.getElementById("false_flat_power_factor").value),
            exhausted_power_multiplier: parseFloatLocale(document.getElementById("exhausted_power_multiplier").value)
        },
        simulation_limits: {
            max_descent_speed_kmh: parseFloatLocale(document.getElementById("max_descent_speed_kmh").value),
            descent_braking_factor: parseFloatLocale(document.getElementById("descent_braking_factor").value),
            braking_speed_threshold_kmh: parseFloatLocale(document.getElementById("braking_speed_threshold_kmh").value),
            technical_descent_damping: parseFloatLocale(document.getElementById("technical_descent_damping").value)
        },
        smoothing_method: "sql_double_ma",
        smooth_radius_1: parseFloatLocale(document.getElementById("smooth_radius_1").value) || 500.0,
        smooth_radius_2: parseFloatLocale(document.getElementById("smooth_radius_2").value) || 250.0
    };

    const formData = new FormData();
    formData.append("file", file);
    formData.append("config_json", JSON.stringify(configData));

    try {
        const response = await fetch(API_URL, { method: "POST", body: formData });
        if (!response.ok) {
            const detail = await response.text();
            if (response.status === 422) {
                alert(t("alertConfigInvalid", { detail }));
                return;
            }
            throw new Error(detail);
        }

        const data = await response.json();

        data.config = configData;

        if (data.simulation && data.simulation.detected_climbs) {
            data.simulation.detected_climbs = data.simulation.detected_climbs.map(climb => {
                let catKey = "repecho";
                if (climb.type === "Puerto") {
                    const gain = climb.elevation_gain_m || 0;
                    if (gain <= 300) catKey = "puerto3";
                    else if (gain <= 600) catKey = "puerto2";
                    else if (gain <= 1000) catKey = "puerto1";
                    else catKey = "horsCat";
                }
                return { ...climb, climb_key: catKey };
            });
        }

        setSimulationData(data);
        window.__hcViewingSavedSimulation = false;
        updateSaveButtonState();
        renderDashboard(data);
        renderClimbsSummaryTable(data.simulation, data.telemetry_records);
    } catch (err) {
        alert(`Error: ${err.message}`);
    } finally {
        setBtnLoading(btn, false, "btnSimulating", "btnSimulate");
    }
}

function bindSaveSimulationButton() {
    const btn = document.getElementById("btn-save-simulation");
    const statusEl = document.getElementById("save-sim-status");
    if (!btn || btn.dataset.boundSave) return;
    btn.dataset.boundSave = "1";

    updateSaveButtonState();

    btn.addEventListener("click", async () => {
        if (btn.disabled) return;
        await saveSimulation();
    });
}

function setBtnLoading(btn, loading, loadingKey, defaultKey) {
    if (!btn) return;
    btn.disabled = loading;
    if (loading) {
        btn.dataset.btnText = btn.textContent;
        btn.innerHTML = `<span class="open-spinner" aria-hidden="true"></span> ${t(loadingKey)}`;
    } else {
        btn.textContent = btn.dataset.btnText || t(defaultKey);
        delete btn.dataset.btnText;
    }
}

function hasSessionCookie() {
    return Boolean(window.__hcAuthenticated);
}

function updateSaveButtonState() {
    const btn = document.getElementById("btn-save-simulation");
    const statusEl = document.getElementById("save-sim-status");
    const hasData = typeof getSimulationData === "function" && !!getSimulationData();
    const firebaseOk = isFirebaseConfigured();
    const hasSession = hasSessionCookie();
    const canSave = hasData && firebaseOk && hasSession && !window.__hcViewingSavedSimulation;

    if (btn) {
        btn.disabled = !canSave;
    }
    if (statusEl) {
        if (!hasData) {
            statusEl.textContent = "";
        } else if (!firebaseOk) {
            statusEl.textContent = t("saveSimulationComingSoon");
        } else if (!hasSession) {
            statusEl.textContent = t("statusNotAvailable");
        } else {
            statusEl.textContent = "";
        }
    }
}

async function saveSimulation() {
    const btn = document.getElementById("btn-save-simulation");
    const statusEl = document.getElementById("save-sim-status");
    const data = typeof getSimulationData === "function" ? getSimulationData() : null;
    if (!data) return;

    setBtnLoading(btn, true, "statusLoading", "btnSaveSimulation");
    if (statusEl) statusEl.textContent = t("statusLoading");

    try {
        const payload = buildSimulationPayload(data);
        const editingId = window.__hcEditingSimulationId || null;
        const targetUrl = editingId ? `/api/v1/simulations/${editingId}` : "/api/v1/simulations";
        const method = editingId ? "PATCH" : "POST";
        const response = await fetch(targetUrl, {
            method,
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });

        if (response.status === 401) {
            if (statusEl) statusEl.textContent = t("statusUnauthorized");
            showSaveToast(t("statusUnauthorized"), "error");
            return;
        }
        if (response.status === 403) {
            if (statusEl) statusEl.textContent = t("statusForbidden");
            showSaveToast(t("statusForbidden"), "error");
            return;
        }
        if (response.status === 500) {
            if (statusEl) statusEl.textContent = t("statusError");
            showSaveToast(t("alertSaveError"), "error");
            return;
        }
        if (!response.ok) {
            throw new Error(await response.text().catch(() => "Error al guardar"));
        }

        if (statusEl) {
            statusEl.innerHTML = `<span class="save-check" aria-hidden="true">✓</span> ${t("statusSuccess")}`;
            setTimeout(() => {
                if (statusEl) statusEl.textContent = "";
            }, 2500);
        }
        showSaveToast(t("alertSaveSuccess"), "success");
    } catch (err) {
        if (statusEl) statusEl.textContent = t("statusError");
        showSaveToast(err.message || t("alertSaveError"), "error");
    } finally {
        setBtnLoading(btn, false, "statusLoading", "btnSaveSimulation");
    }
}

function showSaveToast(message, type) {
    const toast = document.getElementById("simulations-toast");
    if (toast) {
        toast.textContent = message;
        toast.className = type === "error" ? "toast toast-error" : "toast toast-success";
        toast.classList.remove("hidden");
        setTimeout(() => toast.classList.add("hidden"), 3000);
    }
}

function buildSimulationPayload(data) {
    const sim = data.simulation || {};
    const summary = data.summary || {};
    const config = data.config || {};

    let timeSeconds = 0;
    if (Array.isArray(sim.segments_simulation)) {
        timeSeconds = sim.segments_simulation.reduce((acc, s) => acc + (s.time_seconds || 0), 0);
    }

    const routeName = (() => {
        const fileInput = document.getElementById("route-file");
        const name = fileInput && fileInput.files && fileInput.files[0] ? fileInput.files[0].name : "";
        return name ? name.replace(/\.[^/.]+$/, "") : (sim.routeName || "Ruta sin nombre");
    })();

    return {
        name: routeName,
        routeName: routeName,
        routeStoragePath: data.routeStoragePath || null,
        distanceKm: summary.total_distance_km != null ? summary.total_distance_km : null,
        elevationGainM: summary.elevation_gain_m != null ? summary.elevation_gain_m : null,
        timeSeconds: timeSeconds > 0 ? timeSeconds : null,
        avgSpeedKmh: sim.average_speed_kmh != null ? sim.average_speed_kmh : null,
        tss: sim.tss != null ? sim.tss : null,
        summary: summary,
        config: config,
        resultSummary: {
            normalized_power_watts: sim.normalized_power_watts || null,
            average_speed_kmh: sim.average_speed_kmh || null,
            tss: sim.tss || null,
            formatted_time: sim.formatted_time || null,
        },
        schemaVersion: 1,
    };
}
window.addEventListener("hc:auth-changed", () => {
    if (typeof updateSaveButtonState === "function") updateSaveButtonState();
});

/* ==========================================================================
   BLOQUES COLAPSIBLES Y CARGA DE PERFILES GUARDADOS
   ========================================================================== */

function initCollapsibleBlocks() {
    document.querySelectorAll("#sidebar .params-block").forEach((block) => {
        const toggle = block.querySelector(".params-block-toggle");
        const content = block.querySelector(".params-block-content");
        if (!toggle || !content || toggle.dataset.boundBlock) return;
        toggle.dataset.boundBlock = "1";

        toggle.addEventListener("click", () => {
            const expanded = toggle.getAttribute("aria-expanded") === "true";
            if (expanded) {
                block.classList.add("collapsed");
                toggle.setAttribute("aria-expanded", "false");
            } else {
                block.classList.remove("collapsed");
                toggle.setAttribute("aria-expanded", "true");
            }
            resizeAllPlots();
            setTimeout(resizeAllPlots, 360);
        });
    });
}

function initProfileLoader() {
    const select = document.getElementById("profile-select");
    const btnApply = document.getElementById("btn-apply-profile");
    const btnRefresh = document.getElementById("btn-refresh-profiles");
    if (!select || !btnApply) return;

    if (!select.dataset.boundProfile) {
        select.dataset.boundProfile = "1";
        btnApply.addEventListener("click", applySelectedProfile);
        if (btnRefresh) {
            btnRefresh.addEventListener("click", () => loadSavedProfiles(true));
        }
    }
    loadSavedProfiles(false);
}

async function loadSavedProfiles(showSpinner = false) {
    const select = document.getElementById("profile-select");
    const status = document.getElementById("profile-status");
    if (!select) return;

    const currentValue = select.value;
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = t("selectProfile");
    placeholder.setAttribute("data-i18n", "selectProfile");
    select.innerHTML = "";
    select.appendChild(placeholder);
    if (status) status.textContent = "";

    try {
        const response = await fetch("/api/v1/profiles", { credentials: "include" });
        if (response.status === 401 || response.status === 403) {
            if (status) status.textContent = t("profileLoginRequired");
            select.disabled = true;
            return;
        }
        if (!response.ok) throw new Error(await response.text().catch(() => "Error al cargar perfiles"));

        const data = await response.json();
        const profiles = Array.isArray(data.profiles) ? data.profiles : [];

        profiles.forEach((profile) => {
            const option = document.createElement("option");
            option.value = profile.id;
            option.textContent = profile.name || t("profileNoName");
            option.dataset.profile = JSON.stringify(profile);
            select.appendChild(option);
        });

        select.disabled = false;
        if (profiles.length === 0 && status) {
            status.textContent = t("profileNoProfiles");
        }
        if (currentValue && [...select.options].some((o) => o.value === currentValue)) {
            select.value = currentValue;
        }
    } catch (err) {
        console.warn("No se pudieron cargar los perfiles guardados:", err);
        if (status) status.textContent = t("profileLoadError");
        select.disabled = true;
    }
}

function applySelectedProfile() {
    const select = document.getElementById("profile-select");
    const status = document.getElementById("profile-status");
    if (!select) return;

    const profileId = select.value;
    if (!profileId) {
        if (status) status.textContent = t("profileSelectOne");
        return;
    }

    const option = select.options[select.selectedIndex];
    const profile = option.dataset.profile ? JSON.parse(option.dataset.profile) : null;
    if (!profile) {
        if (status) status.textContent = t("profileLoadError");
        return;
    }

    try {
        applyProfileToInputs(profile);
        if (status) {
            status.textContent = t("alertApplySuccess");
            status.style.color = "var(--bauhaus-yellow)";
            setTimeout(() => {
                if (status) { status.textContent = ""; status.style.color = ""; }
            }, 2500);
        }
        select.value = "";
    } catch (err) {
        console.error(err);
        if (status) status.textContent = t("alertApplyError");
    }
}

function applyProfileToInputs(profile) {
    const set = (id, val) => {
        const input = document.getElementById(id);
        if (input && val !== undefined && val !== null) input.value = String(val);
    };

    const c = profile.cyclist || {};
    const p = profile.power_strategy || {};
    const l = profile.simulation_limits || {};

    set("weight_kg", c.weight_kg);
    set("bike_weight_kg", c.bike_weight_kg);
    set("ftp_watts", c.ftp_watts);
    set("intensity_factor", c.intensity_factor);
    set("w_prime_kj", c.w_prime_kj);
    set("fatigue_rate_per_1000kj", c.fatigue_rate_per_1000kj);
    set("cda_seated", c.cda_seated);
    set("cda_standing", c.cda_standing);
    set("rolling_resistance_cr", c.rolling_resistance_cr);

    set("climb_gradient_threshold", p.climb_gradient_threshold);
    set("descent_gradient_threshold", p.descent_gradient_threshold);
    set("descent_power_watts", p.descent_power_watts);
    set("false_flat_power_factor", p.false_flat_power_factor);
    set("exhausted_power_multiplier", p.exhausted_power_multiplier);

    set("max_descent_speed_kmh", l.max_descent_speed_kmh);
    set("descent_braking_factor", l.descent_braking_factor);
    set("braking_speed_threshold_kmh", l.braking_speed_threshold_kmh);
    set("technical_descent_damping", l.technical_descent_damping);
}

document.addEventListener("DOMContentLoaded", () => {
    const fileInput = document.getElementById("route-file");
    if (fileInput) {
        fileInput.addEventListener("change", () => {
            window.__hcEditingSimulationId = null;
        });
    }
});
