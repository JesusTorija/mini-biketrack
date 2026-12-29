const API_URL = "/api/v1/simulate";
const CONFIG_API_URL = "/api/config";

let simulationDataCache = null;

function setSimulationData(data) {
    simulationDataCache = data;
    window.simulationDataCache = data;
}

function getSimulationData() {
    return simulationDataCache;
}

function setInputValue(id, val) {
    if (val !== undefined && val !== null) {
        const input = document.getElementById(id);
        if (input) {
            let displayVal = val;
            if (input.type === "text" && typeof val === "number") {
                displayVal = String(val).replace(".", ",");
            }
            input.value = displayVal;
        }
    }
}

function parseFloatLocale(val) {
    if (val === undefined || val === null) return NaN;
    return parseFloat(String(val).replace(",", "."));
}

let firebaseConfigured = false;

function setFirebaseConfigured(val) {
    firebaseConfigured = !!val;
}

function isFirebaseConfigured() {
    return firebaseConfigured;
}

function haversine(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

const SAVED_SIMULATIONS_KEY = "hc_saved_simulations_v1";

function getSavedSimulations() {
    try {
        const raw = localStorage.getItem(SAVED_SIMULATIONS_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch (e) {
        console.warn("No se pudieron leer las simulaciones guardadas:", e);
        return [];
    }
}

function getCurrentRouteName() {
    const fileInput = document.getElementById("route-file");
    const fileName = fileInput && fileInput.files && fileInput.files[0] ? fileInput.files[0].name : "";
    if (fileName) {
        return fileName.replace(/\.[^/.]+$/, "");
    }
    const select = document.getElementById("example-select");
    if (select && select.value) {
        return select.value.replace(/\.[^/.]+$/, "");
    }
    return `Simulación ${new Date().toLocaleDateString("es-ES")}`;
}

function saveSimulationToStorage(simData, customName = "") {
    if (!simData || !simData.simulation || !simData.summary) return null;

    const list = getSavedSimulations();
    const name = (customName || getCurrentRouteName()).trim() || "Ruta sin nombre";

    const record = {
        id: `sim_${Date.now()}`,
        name,
        savedAt: new Date().toISOString(),
        distanceKm: simData.summary.total_distance_km || 0,
        elevationGainM: simData.summary.elevation_gain_m || 0,
        formattedTime: simData.simulation.formatted_time || "--:--:--",
        avgSpeedKmh: simData.simulation.average_speed_kmh || 0,
        tss: Math.round(simData.simulation.tss || 0),
        payload: simData
    };

    list.unshift(record);
    localStorage.setItem(SAVED_SIMULATIONS_KEY, JSON.stringify(list));
    return record;
}