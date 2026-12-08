const API_URL = "/api/v1/simulate";
const CONFIG_API_URL = "/api/config";

let simulationDataCache = null;

function setSimulationData(data) {
    simulationDataCache = data;
}

function getSimulationData() {
    return simulationDataCache;
}

function setInputValue(id, val) {
    if (val !== undefined && val !== null) {
        const input = document.getElementById(id);
        if (input) input.value = val;
    }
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