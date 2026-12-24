function resizeAllPlots(autoscale = true) {
    if (typeof Plotly === "undefined") return;

    ["chart-map", "chart-elevation", "chart-combined", "chart-fatigue", "chart-wprime"].forEach((id) => {
        const el = document.getElementById(id);
        if (!el || !el.data) return;

        if (!autoscale) {
            Plotly.Plots.resize(el);
            return;
        }

        const update = {
            autosize: true,
            "xaxis.autorange": true
        };

        // En chart-wprime mantenemos el rango fijo [0, 105] en Y; en el resto escalamos Y
        if (id !== "chart-wprime") {
            update["yaxis.autorange"] = true;
        }

        // En chart-combined y chart-fatigue reescalamos el eje secundario Y2
        if (id === "chart-combined" || id === "chart-fatigue") {
            update["yaxis2.autorange"] = true;
        }

        Plotly.relayout(id, update).then(() => {
            Plotly.Plots.resize(el);
        });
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

    const simForm = document.getElementById("sim-form");
    if (simForm) {
        simForm.addEventListener("submit", handleSimulationSubmit);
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
    if (form && !form.reportValidity()) return;
    const fileInput = document.getElementById("route-file");
    if (!fileInput || !fileInput.files[0]) return alert(t("alertNoFile"));

    const btn = document.getElementById("btn-simulate");
    btn.innerText = t("btnSimulating");
    btn.disabled = true;

    const configData = {
        cyclist: {
            weight_kg: parseFloat(document.getElementById("weight_kg").value),
            bike_weight_kg: parseFloat(document.getElementById("bike_weight_kg").value),
            ftp_watts: parseInt(document.getElementById("ftp_watts").value, 10),
            intensity_factor: parseFloat(document.getElementById("intensity_factor").value),
            w_prime_kj: parseFloat(document.getElementById("w_prime_kj").value),
            cda_seated: parseFloat(document.getElementById("cda_seated").value),
            cda_standing: parseFloat(document.getElementById("cda_standing").value),
            rolling_resistance_cr: parseFloat(document.getElementById("rolling_resistance_cr").value),
            fatigue_rate_per_1000kj: parseFloat(document.getElementById("fatigue_rate_per_1000kj").value)
        },
        power_strategy: {
            climb_gradient_threshold: parseFloat(document.getElementById("climb_gradient_threshold").value),
            descent_gradient_threshold: parseFloat(document.getElementById("descent_gradient_threshold").value),
            descent_power_watts: parseFloat(document.getElementById("descent_power_watts").value),
            false_flat_power_factor: parseFloat(document.getElementById("false_flat_power_factor").value),
            exhausted_power_multiplier: parseFloat(document.getElementById("exhausted_power_multiplier").value)
        },
        simulation_limits: {
            max_descent_speed_kmh: parseFloat(document.getElementById("max_descent_speed_kmh").value),
            descent_braking_factor: parseFloat(document.getElementById("descent_braking_factor").value),
            braking_speed_threshold_kmh: parseFloat(document.getElementById("braking_speed_threshold_kmh").value),
            technical_descent_damping: parseFloat(document.getElementById("technical_descent_damping").value)
        },
        smoothing_method: "sql_double_ma",
        smooth_radius_1: parseFloat(document.getElementById("smooth_radius_1").value) || 500.0,
        smooth_radius_2: parseFloat(document.getElementById("smooth_radius_2").value) || 250.0
    };

    const formData = new FormData();
    formData.append("file", fileInput.files[0]);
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
        renderDashboard(data);
        renderClimbsSummaryTable(data.simulation, data.telemetry_records);
    } catch (err) {
        alert(`Error: ${err.message}`);
    } finally {
        btn.innerText = t("btnSimulate");
        btn.disabled = false;
    }
}

function bindSaveSimulationButton() {
    const btn = document.getElementById("btn-save-simulation");
    const statusEl = document.getElementById("save-sim-status");
    if (!btn || btn.dataset.boundSave) return;
    btn.dataset.boundSave = "1";

    btn.addEventListener("click", async () => {
        const activeData = typeof getActiveSimulationData === "function"
            ? getActiveSimulationData()
            : null;

        if (!activeData) {
            if (statusEl) statusEl.textContent = "No hay simulación activa para guardar.";
            return;
        }

        btn.disabled = true;
        if (statusEl) statusEl.textContent = "Guardando en Firebase...";

        try {
            const record = await saveSimulationToFirebase(activeData);
            if (statusEl) statusEl.textContent = `Guardada en Firebase: "${record.name}"`;
            if (typeof renderSavedSimulationsView === "function") {
                await renderSavedSimulationsView();
            }
        } catch (err) {
            if (statusEl) statusEl.textContent = err.message || "Error al guardar en Firebase.";
        } finally {
            btn.disabled = false;
        }
    });
}