const SIMULATIONS_API_URL = "/api/v1/simulations";

let flightInFlight = false;

const sortState = { key: null, dir: "asc" };
let simulationsItems = [];

const NUMERIC_KEYS = new Set(["distance", "elevation", "tss"]);
const DATE_KEYS = new Set(["date"]);

const panels = {
    loading: document.getElementById("simulations-loading"),
    empty: document.getElementById("simulations-empty"),
    error: document.getElementById("simulations-error"),
    list: document.getElementById("simulations-list"),
    tableBody: document.getElementById("simulations-table-body"),
    toast: document.getElementById("simulations-toast"),
    errorMessage: document.getElementById("simulations-error-message"),
};

const btnRetry = document.getElementById("btn-retry-simulations");

const stateKeys = ["loading", "empty", "error", "list"];

function setState(state) {
    stateKeys.forEach((key) => {
        const el = panels[key];
        if (el) el.classList.add("hidden");
    });
    if (panels[state]) panels[state].classList.remove("hidden");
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

function formatKm(v) {
    return (v != null && !isNaN(v)) ? v.toFixed(2) + " km" : "--";
}

function formatM(v) {
    return (v != null && !isNaN(v)) ? Math.round(v) + " m" : "--";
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

async function loadSimulations() {
    setState("loading");
    try {
        const data = await fetchJson(SIMULATIONS_API_URL);
        const items = (data && data.simulations) || [];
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
    if (panels.errorMessage) panels.errorMessage.textContent = t("simulationsError");
    showToast(t("simulationsError"), "error");
    setState("error");
}

function renderList(items) {
    if (!panels.tableBody) return;
    simulationsItems = items.slice();
    const ordered = sortItems(simulationsItems);
    panels.tableBody.innerHTML = "";
    ordered.forEach((sim) => {
        const tr = document.createElement("tr");
        tr.dataset.simId = sim.id;

        const nameView = document.createElement("span");
        nameView.className = "sim-name-view";
        nameView.textContent = sim.name || t("simNoName");

        const nameEdit = document.createElement("input");
        nameEdit.type = "text";
        nameEdit.className = "sim-name-edit hidden";
        nameEdit.maxLength = 200;
        nameEdit.value = sim.name || "";

        const tdName = document.createElement("td");
        tdName.appendChild(nameView);
        tdName.appendChild(nameEdit);
        tr.appendChild(tdName);

        tr.appendChild(makeTd("sim-route", sim.routeName || "--"));
        tr.appendChild(makeTd("sim-distance", formatKm(sim.distanceKm)));
        tr.appendChild(makeTd("sim-elevation", formatM(sim.elevationGainM)));
        tr.appendChild(makeTd("sim-tss", sim.tss != null ? Math.round(sim.tss) : "--"));
        tr.appendChild(makeTd("sim-date", formatDate(sim.updatedAt || sim.createdAt)));

        const tdActions = document.createElement("td");
        tdActions.className = "sim-actions";
        tdActions.appendChild(buildActions(sim.id, sim.name));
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

function getSortValue(sim, key) {
    switch (key) {
        case "name": return sim.name || "";
        case "route": return sim.routeName || "";
        case "distance": return sim.distanceKm != null ? Number(sim.distanceKm) : 0;
        case "elevation": return sim.elevationGainM != null ? Number(sim.elevationGainM) : 0;
        case "tss": return sim.tss != null ? Number(sim.tss) : 0;
        case "date": return new Date(sim.updatedAt || sim.createdAt || 0).getTime();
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
    const thead = document.querySelector("#simulations-table thead tr");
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
            renderList(simulationsItems);
        });

        th.appendChild(label);
        th.appendChild(btn);
    });
}

function updateSortUI() {
    document.querySelectorAll("#simulations-table thead .sort-btn").forEach((btn) => {
        const key = btn.dataset.sort;
        if (sortState.key === key) {
            btn.textContent = sortState.dir === "asc" ? "▲" : "▼";
        } else {
            btn.textContent = "⇅";
        }
    });
}

function buildActions(simId, currentName) {
    const group = document.createElement("div");
    group.className = "action-group";

    const btnOpen = document.createElement("button");
    btnOpen.type = "button";
    btnOpen.className = "btn-action btn-open";
    btnOpen.textContent = t("btnOpen");
    btnOpen.title = t("btnOpen");
    btnOpen.addEventListener("click", () => openSimulation(simId, btnOpen));

    const btnRename = document.createElement("button");
    btnRename.type = "button";
    btnRename.className = "btn-action btn-rename";
    btnRename.textContent = t("btnRename");
    btnRename.title = t("btnRename");
    btnRename.addEventListener("click", () => toggleRename(simId, true));

    const btnDelete = document.createElement("button");
    btnDelete.type = "button";
    btnDelete.className = "btn-action btn-delete";
    btnDelete.textContent = t("btnDelete");
    btnDelete.title = t("btnDelete");
    btnDelete.addEventListener("click", () => deleteSimulation(simId));

    group.appendChild(btnOpen);
    group.appendChild(btnRename);
    group.appendChild(btnDelete);

    const renameGroup = document.createElement("div");
    renameGroup.className = "rename-group hidden";

    const renameInput = document.createElement("input");
    renameInput.type = "text";
    renameInput.className = "rename-input";
    renameInput.maxLength = 200;
    renameInput.value = currentName || "";

    const btnSaveRename = document.createElement("button");
    btnSaveRename.type = "button";
    btnSaveRename.className = "btn-action btn-save-rename";
    btnSaveRename.textContent = t("btnSaveRename");
    btnSaveRename.addEventListener("click", () => saveRename(simId, renameInput.value));

    const btnCancelRename = document.createElement("button");
    btnCancelRename.type = "button";
    btnCancelRename.className = "btn-action btn-cancel-rename";
    btnCancelRename.textContent = t("btnCancelRename");
    btnCancelRename.addEventListener("click", () => toggleRename(simId, false));

    renameGroup.appendChild(renameInput);
    renameGroup.appendChild(btnSaveRename);
    renameGroup.appendChild(btnCancelRename);

    const container = document.createElement("div");
    container.appendChild(group);
    container.appendChild(renameGroup);
    container.toggleRename = (show) => {
        group.classList.toggle("hidden", show);
        renameGroup.classList.toggle("hidden", !show);
        if (show) renameInput.focus();
    };
    return container;
}

function toggleRename(simId, show) {
    const tr = document.querySelector(`tr[data-sim-id="${simId}"]`);
    if (!tr) return;
    const actionsCell = tr.querySelector(".sim-actions");
    if (!actionsCell) return;
    const container = actionsCell.firstElementChild;
    if (!container || typeof container.toggleRename !== "function") return;
    container.toggleRename(show);
}

function setOpenLoading(btn, loading) {
    if (!btn) return;
    btn.disabled = loading;
    if (loading) {
        btn.dataset.openText = btn.textContent;
        btn.innerHTML = `<span class="open-spinner" aria-hidden="true"></span> ${t("simOpening")}`;
    } else {
        btn.textContent = btn.dataset.openText || t("btnOpen");
        delete btn.dataset.openText;
    }
}

async function loadSavedRouteFile(simId, routeNameHint) {
    try {
        const response = await fetch(`${SIMULATIONS_API_URL}/${simId}/route`, {
            credentials: "include",
        });
        if (!response.ok) {
            console.warn("No se pudo descargar la ruta:", response.status, simId);
            return;
        }
        const blob = await response.blob();
        const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
        const isFitHeader =
            header.length >= 12 &&
            header[8] === 0x2e && header[9] === 0x46 && header[10] === 0x49 && header[11] === 0x54;
        const matchExt = (routeNameHint || "").match(/\.(gpx|fit)$/i);
        const ext = isFitHeader ? "fit" : (matchExt ? matchExt[1].toLowerCase() : "gpx");
        const mimeType = ext.toLowerCase() === "fit" ? "application/octet-stream" : "application/gpx+xml";
        const baseName = (routeNameHint || `sim_${simId}`).split("/").pop();
        const filename = /\.(gpx|fit)$/i.test(baseName) ? baseName : `${baseName}.${ext.toLowerCase()}`;
        const file = new File([blob], filename, { type: mimeType });
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        const fileInput = document.getElementById("route-file");
        const nameEl = document.getElementById("route-file-name");
        if (fileInput) {
            try {
                fileInput.files = dataTransfer.files;
            } catch (e) {
                // files es read-only en algunos navegadores; se usa __hcSavedRouteFile como fallback
            }
        }
        window.__hcSavedRouteFile = { blob, name: filename, type: mimeType };
        console.log("Ruta precargada:", filename, "size:", blob.size, "bytes");
        if (nameEl) nameEl.textContent = filename;
    } catch (e) {
        console.warn("No se pudo precargar el archivo de ruta:", e);
    }
}

async function openSimulation(simId, btn) {
    if (flightInFlight) return;
    try {
        flightInFlight = true;
        setOpenLoading(btn, true);
        const data = await fetchJson(`${SIMULATIONS_API_URL}/${simId}`);
        window.__hcViewingSavedSimulation = true;
        window.__hcEditingSimulationId = simId;
        if (typeof window.setSimulationData === "function") {
            window.setSimulationData(data);
        }
        if (typeof window.setActiveView === "function") {
            window.setActiveView("simulator");
        }
        if (typeof window.loadSavedConfig === "function" && data?.config) {
            window.loadSavedConfig(data.config);
        }
        if (data?.routeStoragePath) {
            await loadSavedRouteFile(simId, data.routeName || data.routeStoragePath);
        }
        const simData = window.getSimulationData?.() || {};
        const hasSeries = Boolean(simData?.simulation?.segments_simulation?.length);
        if (!hasSeries && !simData?.routeStoragePath) {
            const statusEl = document.querySelector('#save-sim-status');
            if (statusEl) {
                statusEl.textContent = t("simNoRoute");
            }
            if (typeof window.loadSavedSimulation === "function") {
                window.loadSavedSimulation(data);
            }
            if (typeof window.updateSaveButtonState === "function") {
                window.updateSaveButtonState();
            }
            return;
        }
        const sim = data && data.simulation;
        const hasSegments = sim && Array.isArray(sim.segments_simulation) && sim.segments_simulation.length > 0;
        if (simData?.routeStoragePath && !hasSeries) {
            const statusEl = document.querySelector('#save-sim-status');
            if (statusEl) {
                statusEl.textContent = t("simNoCharts");
            }
            if (typeof window.loadSavedSimulation === "function") {
                window.loadSavedSimulation(data);
            }
            if (typeof window.updateSaveButtonState === "function") {
                window.updateSaveButtonState();
            }
            return;
        }
        if (hasSegments && typeof window.renderDashboard === "function") {
            window.renderDashboard(data);
        } else if (typeof window.loadSavedSimulation === "function") {
            window.loadSavedSimulation(data);
        }
        if (typeof window.renderClimbsSummaryTable === "function" && data?.simulation) {
            window.renderClimbsSummaryTable(data.simulation, data.telemetry_records);
        }
        if (typeof window.updateSaveButtonState === "function") {
            window.updateSaveButtonState();
        }
        showToast(t("statusSuccess"), "success");
    } catch (err) {
        handleError(err);
    } finally {
        flightInFlight = false;
        setOpenLoading(btn, false);
    }
}

async function saveRename(simId, newName) {
    if (flightInFlight) return;
    const trimmed = (newName || "").trim();
    if (!trimmed) {
        showToast(t("alertSaveError"), "error");
        return;
    }
    try {
        flightInFlight = true;
        await fetchJson(`${SIMULATIONS_API_URL}/${simId}`, {
            method: "PATCH",
            body: JSON.stringify({ name: trimmed }),
        });
        toggleRename(simId, false);
        loadSimulations();
        showToast(t("alertSaveSuccess"), "success");
    } catch (err) {
        handleError(err);
    } finally {
        flightInFlight = false;
    }
}

async function deleteSimulation(simId) {
    if (flightInFlight) return;
    if (!confirm(t("confirmDelete"))) return;
    try {
        flightInFlight = true;
        await fetchJson(`${SIMULATIONS_API_URL}/${simId}`, { method: "DELETE" });
        loadSimulations();
        showToast(t("alertDeleteSuccess"), "success");
    } catch (err) {
        handleError(err);
    } finally {
        flightInFlight = false;
    }
}

function initViewSimulations() {
    if (!panels.tableBody) return;
    attachSortButtons();
    if (btnRetry) btnRetry.addEventListener("click", loadSimulations);
    loadSimulations();
    window.addEventListener("languageChanged", () => {
        if (simulationsItems.length) renderList(simulationsItems);
    });
    window.addEventListener("view-activated", (e) => {
        if (e.detail && e.detail.viewName === "simulations") {
            loadSimulations();
        }
    });
}

window.initViewSimulations = initViewSimulations;

window.addEventListener("hors-categorie:mounted", initViewSimulations);
