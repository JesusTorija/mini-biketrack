(function () {
const PROFILES_API_URL = "/api/v1/profiles";

let flightInFlight = false;

const sortState = { key: null, dir: "asc" };
let profilesItems = [];
let formDirty = false;

const NUMERIC_KEYS = new Set(["ftp", "weight"]);
const DATE_KEYS = new Set(["date"]);

// Parámetros de perfil: iguales a simulator-params salvo fieldset 5 (Suavizado de Ruta).
const PROFILE_BLOCKS = {
    cyclist: [
        "weight_kg", "bike_weight_kg", "ftp_watts", "intensity_factor",
        "w_prime_kj", "fatigue_rate_per_1000kj", "cda_seated", "cda_standing",
        "rolling_resistance_cr"
    ],
    power_strategy: [
        "climb_gradient_threshold", "descent_gradient_threshold",
        "descent_power_watts", "false_flat_power_factor", "exhausted_power_multiplier"
    ],
    simulation_limits: [
        "max_descent_speed_kmh", "descent_braking_factor",
        "braking_speed_threshold_kmh", "technical_descent_damping"
    ]
};

const ALL_FORM_FIELDS = Object.values(PROFILE_BLOCKS).flat();

let panels = {};
let btnRetry, btnAdd, form, profileIdInput, profileNameInput, btnSaveProfile, btnCancelProfile, btnDeleteProfile, profileFormTitle;

function cacheElements() {
    panels = {
        loading: document.getElementById("profiles-loading"),
        empty: document.getElementById("profiles-empty"),
        error: document.getElementById("profiles-error"),
        list: document.getElementById("profiles-list"),
        tableBody: document.getElementById("profiles-table-body"),
        toolbar: document.getElementById("profiles-toolbar"),
        formPanel: document.getElementById("profile-form-panel"),
        toast: document.getElementById("profiles-toast"),
        errorMessage: document.getElementById("profiles-error-message"),
    };
    btnRetry = document.getElementById("btn-retry-profiles");
    btnAdd = document.getElementById("btn-add-profile");
    form = document.getElementById("profile-form");
    profileIdInput = document.getElementById("profile-id");
    profileNameInput = document.getElementById("profile-name");
    btnSaveProfile = document.getElementById("btn-save-profile");
    btnCancelProfile = document.getElementById("btn-cancel-profile");
    btnDeleteProfile = document.getElementById("btn-delete-profile");
    profileFormTitle = document.getElementById("profile-form-title");
}

const stateKeys = ["loading", "empty", "error", "list", "form"];

function setState(state) {
    stateKeys.forEach((key) => {
        const el = panels[key];
        if (el) el.classList.add("hidden");
    });
    if (state === "form") {
        if (panels.formPanel) panels.formPanel.classList.remove("hidden");
        if (btnAdd) btnAdd.classList.add("hidden");
        return;
    }
    if (panels[state]) panels[state].classList.remove("hidden");
}

function setFlightButtons(disabled) {
    if (btnSaveProfile) btnSaveProfile.disabled = disabled;
    if (btnDeleteProfile) btnDeleteProfile.disabled = disabled;
}

function showToast(message, type = "info") {
    if (!panels.toast) return;
    panels.toast.textContent = message;
    let toastClass = "toast toast-info";
    if (type === "error") toastClass = "toast toast-error";
    else if (type === "success") toastClass = "toast toast-success";
    panels.toast.className = toastClass;
    panels.toast.classList.remove("hidden");
    setTimeout(() => panels.toast.classList.add("hidden"), 3000);
}

function formatDate(iso) {
    if (!iso) return "--";
    try {
        return new Date(iso).toLocaleString();
    } catch (e) {
        return iso;
    }
}

function parseFloatLocale(val) {
    if (val === undefined || val === null) return NaN;
    return parseFloat(String(val).replace(",", "."));
}

function setInputValue(id, val) {
    const input = document.getElementById(id);
    if (input && val !== undefined && val !== null) input.value = val;
}

let configDefaultsCache = null;

async function loadConfigDefaults() {
    if (configDefaultsCache) return configDefaultsCache;
    try {
        const response = await fetch(CONFIG_API_URL);
        if (!response.ok) return {};
        const config = await response.json();
        configDefaultsCache = {
            cyclist: config.cyclist || {},
            power_strategy: config.power_strategy || {},
            simulation_limits: config.simulation_limits || {},
        };
        return configDefaultsCache;
    } catch (err) {
        console.warn("view-profile: no se pudieron cargar los valores por defecto de /api/config", err);
        return {};
    }
}

async function fetchJson(path, options = {}) {
    const init = {
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(options.headers || {}) },
        ...options,
    };
    try {
        const response = await fetch(path, init);
        if (response.status === 401) {
            throw { code: 401 };
        }
        if (response.status === 403) {
            throw { code: 403 };
        }
        if (!response.ok) {
            throw { code: response.status, message: await response.text().catch(() => "") };
        }
        if (response.status === 204) return null;
        return await response.json();
    } catch (err) {
        if (err && err.code === 401) throw { code: 401 };
        if (err && err.code === 403) throw { code: 403 };
        if (err && err.name === "TypeError" && err.message && err.message.includes("fetch")) {
            throw { code: "offline" };
        }
        throw err;
    }
}

async function loadProfiles() {
    setState("loading");
    try {
        const data = await fetchJson(PROFILES_API_URL);
        const items = (data && data.profiles) || [];
        renderList(items);
        if (items.length === 0) setState("empty");
        else setState("list");
    } catch (err) {
        handleError(err);
    }
}

function handleError(err) {
    if (err && err.code === 401) {
        if (panels.errorMessage) panels.errorMessage.textContent = t("statusUnauthorized");
        showToast(t("statusUnauthorized"), "error");
        setState("error");
        return;
    }
    if (err && err.code === 403) {
        if (panels.errorMessage) panels.errorMessage.textContent = t("statusForbidden");
        showToast(t("statusForbidden"), "error");
        setState("error");
        return;
    }
    if (err && err.code === "offline") {
        if (panels.errorMessage) panels.errorMessage.textContent = t("statusOffline");
        showToast(t("statusOffline"), "error");
        setState("error");
        return;
    }
    if (panels.errorMessage) panels.errorMessage.textContent = t("profilesError");
    showToast(t("profilesError"), "error");
    setState("error");
}

function renderList(items) {
    if (!panels.tableBody) return;
    profilesItems = items.slice();
    const ordered = sortItems(profilesItems);
    panels.tableBody.innerHTML = "";
    ordered.forEach((profile) => {
        const tr = document.createElement("tr");
        tr.dataset.profileId = profile.id;

        const nameView = document.createElement("span");
        nameView.className = "profile-name-view";
        nameView.textContent = profile.name || t("profileNoName");

        const tdName = document.createElement("td");
        tdName.appendChild(nameView);
        tr.appendChild(tdName);

        const cyclist = profile.cyclist || {};
        tr.appendChild(makeTd("profile-ftp", cyclist.ftp_watts != null ? cyclist.ftp_watts : "--"));
        tr.appendChild(makeTd("profile-weight", cyclist.weight_kg != null ? cyclist.weight_kg : "--"));
        tr.appendChild(makeTd("profile-date", formatDate(profile.updatedAt || profile.createdAt)));

        const tdActions = document.createElement("td");
        tdActions.className = "profile-actions";
        tdActions.appendChild(buildActions(profile.id, profile.name));
        tr.appendChild(tdActions);

        panels.tableBody.appendChild(tr);
    });
    updateSortUI();
}

function makeTd(className, text) {
    const td = document.createElement("td");
    td.className = className;
    td.textContent = text;
    return td;
}

function getSortValue(profile, key) {
    switch (key) {
        case "name": return profile.name || "";
        case "ftp": {
            const v = (profile.cyclist || {}).ftp_watts;
            return v != null ? Number(v) : 0;
        }
        case "weight": {
            const v = (profile.cyclist || {}).weight_kg;
            return v != null ? Number(v) : 0;
        }
        case "date": return new Date(profile.updatedAt || profile.createdAt || 0).getTime();
        default: return "";
    }
}

function sortItems(items) {
    if (!sortState.key) return items;
    const dir = sortState.dir === "desc" ? -1 : 1;
    return [...items].sort((a, b) => {
        const av = getSortValue(a, sortState.key);
        const bv = getSortValue(b, sortState.key);
        if (NUMERIC_KEYS.has(sortState.key) || DATE_KEYS.has(sortState.key)) {
            return (av - bv) * dir;
        }
        return String(av).localeCompare(String(bv), undefined, { sensitivity: "base" }) * dir;
    });
}

function attachSortButtons() {
    const thead = document.querySelector("#profiles-table thead tr");
    if (!thead) return;
    thead.querySelectorAll("th[data-sort]").forEach((th) => {
        if (th.querySelector(".sort-label")) return;
        const key = th.dataset.sort;
        const i18nKey = th.getAttribute("data-i18n");
        const labelText = i18nKey ? t(i18nKey) : th.textContent.trim();

        th.textContent = "";
        th.removeAttribute("data-i18n");

        const label = document.createElement("span");
        label.className = "sort-label";
        label.textContent = labelText;
        if (i18nKey) label.setAttribute("data-i18n", i18nKey);

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sort-btn";
        btn.dataset.sort = key;
        btn.textContent = sortState.key === key ? (sortState.dir === "asc" ? "▲" : "▼") : "⇅";
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (sortState.key === key) {
                sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
            } else {
                sortState.key = key;
                sortState.dir = "asc";
            }
            updateSortUI();
            renderList(profilesItems);
        });

        th.appendChild(label);
        th.appendChild(btn);
    });
}

function updateSortUI() {
    document.querySelectorAll("#profiles-table thead .sort-btn").forEach((btn) => {
        const key = btn.dataset.sort;
        if (sortState.key === key) {
            btn.textContent = sortState.dir === "asc" ? "▲" : "▼";
        } else {
            btn.textContent = "⇅";
        }
    });
}

function buildActions(profileId, currentName) {
    const group = document.createElement("div");
    group.className = "action-group";

    const btnApply = document.createElement("button");
    btnApply.type = "button";
    btnApply.className = "btn-action btn-apply";
    btnApply.textContent = t("btnApply");
    btnApply.title = t("btnApply");
    btnApply.addEventListener("click", () => applyProfile(profileId));

    const btnEdit = document.createElement("button");
    btnEdit.type = "button";
    btnEdit.className = "btn-action btn-edit";
    btnEdit.textContent = t("btnEdit");
    btnEdit.title = t("btnEdit");
    btnEdit.addEventListener("click", () => editProfile(profileId));

    const btnDelete = document.createElement("button");
    btnDelete.type = "button";
    btnDelete.className = "btn-action btn-delete";
    btnDelete.textContent = t("btnDelete");
    btnDelete.title = t("btnDelete");
    btnDelete.addEventListener("click", () => deleteProfile(profileId));

    group.appendChild(btnApply);
    group.appendChild(btnEdit);
    group.appendChild(btnDelete);
    return group;
}

async function applyProfile(profileId) {
    const profile = profilesItems.find((p) => p.id === profileId);
    if (!profile) return;

    try {
        flightInFlight = true;
        applyProfileToSimulator(profile);
        showToast(t("alertApplySuccess"), "success");
    } catch (err) {
        showToast(t("alertApplyError"), "error");
    } finally {
        flightInFlight = false;
    }
}

function applyProfileToSimulator(profile) {
    const c = profile.cyclist || {};
    const p = profile.power_strategy || {};
    const l = profile.simulation_limits || {};

    setInputValue("weight_kg", c.weight_kg);
    setInputValue("bike_weight_kg", c.bike_weight_kg);
    setInputValue("ftp_watts", c.ftp_watts);
    setInputValue("intensity_factor", c.intensity_factor);
    setInputValue("w_prime_kj", c.w_prime_kj);
    setInputValue("fatigue_rate_per_1000kj", c.fatigue_rate_per_1000kj);
    setInputValue("cda_seated", c.cda_seated);
    setInputValue("cda_standing", c.cda_standing);
    setInputValue("rolling_resistance_cr", c.rolling_resistance_cr);

    setInputValue("climb_gradient_threshold", p.climb_gradient_threshold);
    setInputValue("descent_gradient_threshold", p.descent_gradient_threshold);
    setInputValue("descent_power_watts", p.descent_power_watts);
    setInputValue("false_flat_power_factor", p.false_flat_power_factor);
    setInputValue("exhausted_power_multiplier", p.exhausted_power_multiplier);

    setInputValue("max_descent_speed_kmh", l.max_descent_speed_kmh);
    setInputValue("descent_braking_factor", l.descent_braking_factor);
    setInputValue("braking_speed_threshold_kmh", l.braking_speed_threshold_kmh);
    setInputValue("technical_descent_damping", l.technical_descent_damping);

    if (typeof window.setActiveView === "function") {
        window.setActiveView("simulator");
    }
}

function readForm() {
    const data = {
        name: profileNameInput.value.trim(),
        cyclist: {},
        power_strategy: {},
        simulation_limits: {}
    };

    const blocks = {
        cyclist: data.cyclist,
        power_strategy: data.power_strategy,
        simulation_limits: data.simulation_limits
    };

    Object.entries(blocks).forEach(([block, target]) => {
        PROFILE_BLOCKS[block].forEach((field) => {
            const input = document.getElementById(`profile-${field}`);
            const raw = input ? input.value : "";
            if (field === "ftp_watts") {
                target[field] = raw !== "" ? parseInt(raw, 10) : undefined;
            } else {
                target[field] = raw !== "" ? parseFloatLocale(raw) : undefined;
            }
        });
    });

    return data;
}

function fillForm(profile) {
    profileIdInput.value = profile.id || "";
    profileNameInput.value = profile.name || "";
    profileFormTitle.textContent = profile.id ? t("profileFormEdit") : t("profileFormAdd");

    const c = profile.cyclist || {};
    const p = profile.power_strategy || {};
    const l = profile.simulation_limits || {};

    const values = {};
    PROFILE_BLOCKS.cyclist.forEach((f) => { values[f] = c[f]; });
    PROFILE_BLOCKS.power_strategy.forEach((f) => { values[f] = p[f]; });
    PROFILE_BLOCKS.simulation_limits.forEach((f) => { values[f] = l[f]; });

    ALL_FORM_FIELDS.forEach((field) => {
        setInputValue(`profile-${field}`, values[field]);
    });

    btnDeleteProfile.classList.toggle("hidden", !profile.id);
    formDirty = false;
}

async function showForm(profile) {
    try {
        cacheElements();
        setState("form");
        if (!profile || !profile.id) {
            const defaults = await loadConfigDefaults();
            profile = {
                id: "",
                name: profile.name || "",
                cyclist: { ...defaults.cyclist, ...(profile.cyclist || {}) },
                power_strategy: { ...defaults.power_strategy, ...(profile.power_strategy || {}) },
                simulation_limits: { ...defaults.simulation_limits, ...(profile.simulation_limits || {}) },
            };
        }
        fillForm(profile);
        if (profileNameInput) profileNameInput.focus();
    } catch (err) {
        console.error("view-profile: error mostrando formulario", err);
    }
}

function resetFormState() {
    if (panels.formPanel) panels.formPanel.classList.add("hidden");
    if (profilesItems.length) setState("list");
    else setState("empty");
    profileIdInput.value = "";
    profileNameInput.value = "";
    btnDeleteProfile.classList.add("hidden");
    profileFormTitle.textContent = t("profileFormAdd");
    form.reset();
    formDirty = false;
    setFlightButtons(false);
    if (btnAdd) btnAdd.classList.remove("hidden");
    if (btnAdd) btnAdd.focus();
}

function hideForm() {
    if (formDirty && !confirm(t("confirmDiscardProfile"))) return;
    resetFormState();
}

async function saveProfile(e) {
    e.preventDefault();
    if (flightInFlight) return;
    if (form && !form.reportValidity()) return;
    const data = readForm();
    if (!data.name) {
        showToast(t("alertSaveError"), "error");
        return;
    }
    const id = profileIdInput.value || null;
    const targetUrl = id ? `${PROFILES_API_URL}/${id}` : PROFILES_API_URL;
    const method = id ? "PATCH" : "POST";

    try {
        flightInFlight = true;
        setFlightButtons(true);
        await fetchJson(targetUrl, { method, body: JSON.stringify(data) });
        hideForm();
        loadProfiles();
        showToast(id ? t("alertEditSuccess") : t("alertSaveSuccess"), "success");
    } catch (err) {
        handleError(err);
    } finally {
        flightInFlight = false;
        setFlightButtons(false);
    }
}

async function editProfile(profileId) {
    const profile = profilesItems.find((p) => p.id === profileId);
    if (!profile) return;
    showForm(profile);
}

async function deleteProfile(profileId) {
    if (flightInFlight) return;
    if (!confirm(t("confirmDeleteProfile"))) return;
    try {
        flightInFlight = true;
        setFlightButtons(true);
        await fetchJson(`${PROFILES_API_URL}/${profileId}`, { method: "DELETE" });
        loadProfiles();
        showToast(t("alertDeleteSuccess"), "success");
    } catch (err) {
        handleError(err);
    } finally {
        flightInFlight = false;
        setFlightButtons(false);
    }
}

function initViewProfiles() {
    try {
        cacheElements();
        if (!panels.tableBody) {
            console.warn("view-profile: profiles-table-body no encontrado en el DOM");
            return;
        }
        attachSortButtons();
        if (btnRetry) btnRetry.addEventListener("click", loadProfiles);
        if (btnAdd) btnAdd.addEventListener("click", () => showForm({}));
        if (btnCancelProfile) btnCancelProfile.addEventListener("click", hideForm);
        if (form) {
            form.addEventListener("submit", saveProfile);
            form.addEventListener("input", () => { formDirty = true; });
        }
        loadProfiles();

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && panels.formPanel && !panels.formPanel.classList.contains("hidden")) {
                hideForm();
            }
        });
    } catch (err) {
        console.error("view-profile: error inicializando", err);
    }

    window.addEventListener("languageChanged", () => {
        if (profilesItems.length) renderList(profilesItems);
    });
    window.addEventListener("view-activated", (e) => {
        if (e.detail && e.detail.viewName === "profile") {
            cacheElements();
            if (panels.formPanel && !panels.formPanel.classList.contains("hidden")) {
                resetFormState();
            }
            if (btnAdd) {
                btnAdd.replaceWith(btnAdd.cloneNode(true));
                btnAdd = document.getElementById("btn-add-profile");
                if (btnAdd) btnAdd.addEventListener("click", () => showForm({}));
            }
            loadProfiles();
        }
    });
}

window.initViewProfiles = initViewProfiles;

window.addEventListener("hors-categorie:mounted", initViewProfiles);

})();
