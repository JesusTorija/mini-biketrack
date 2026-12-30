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

function getActiveSimulationData() {
    return typeof getSimulationData === "function" ? getSimulationData() : null;
}

function formatSecondsToHms(seconds) {
    if (!seconds && seconds !== 0) return "--:--:--";
    const total = Math.max(0, Math.floor(seconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function loadSavedSimulation(simData) {
    if (!simData) return;

    const resultsWrapper = document.getElementById("results-wrapper");
    if (resultsWrapper) resultsWrapper.classList.remove("hidden");

    const summary = simData.summary || {};
    const result = simData.resultSummary || {};
    const sim = simData.simulation || {};

    document.getElementById("m-time").innerText = result.formatted_time || formatSecondsToHms(simData.timeSeconds) || "--:--:--";
    document.getElementById("m-dist").innerText = (simData.distanceKm != null ? simData.distanceKm.toFixed(2) : "--") + " km";
    document.getElementById("m-speed").innerText = (simData.avgSpeedKmh != null ? simData.avgSpeedKmh.toFixed(1) : "--") + " km/h";
    document.getElementById("m-elev").innerText = (simData.elevationGainM != null ? Math.round(simData.elevationGainM) : "--") + " m";

    const avgPower = result.average_power_watts != null ? result.average_power_watts : "--";
    document.getElementById("m-power").innerText = avgPower !== "--" ? Math.round(avgPower) + " W" : "--";
    document.getElementById("m-np").innerText = (result.normalized_power_watts != null ? Math.round(result.normalized_power_watts) : "--") + " W";
    document.getElementById("m-energy").innerText = "-- kJ";
    document.getElementById("m-tss").innerText = (result.tss != null ? Math.round(result.tss) : (simData.tss != null ? Math.round(simData.tss) : "--"));

    document.getElementById("m-time-real").innerText = `${t("realTime")}: --`;
    document.getElementById("m-speed-real").innerText = `${t("realSpeed")}: --`;
    document.getElementById("m-power-real").innerText = `${t("realPower")}: --`;
    document.getElementById("m-energy-real").innerText = `${t("realEnergy")}: --`;

    const slider = document.getElementById("km-slider");
    if (slider) {
        slider.max = simData.distanceKm != null ? simData.distanceKm : 100;
        slider.value = 0;
    }
    const lblKm = document.getElementById("lbl-km");
    if (lblKm) lblKm.innerText = "0.00";

    const kmDetail = document.getElementById("km-detail-box");
    if (kmDetail) {
        kmDetail.innerHTML = `<strong>${t("detailKm")} 0.00</strong> &nbsp;|&nbsp; ${t("msgNeedReupload")}`;
    }

    ["chart-map", "chart-elevation", "chart-combined", "chart-fatigue", "chart-wprime"].forEach((id) => {
        const el = document.getElementById(id);
        if (el && el.data) {
            Plotly.newPlot(id, [], {});
        }
    });

    const tableBody = document.getElementById("comparison-table-body");
    if (tableBody) {
        tableBody.innerHTML = `<tr><td colspan="11" style="text-align: center; padding: 15px; color: #6c757d;">${t("msgNeedReupload")}</td></tr>`;
    }

    if (typeof resizeAllPlots === "function") {
        resizeAllPlots();
        setTimeout(resizeAllPlots, 360);
    }

    updateSaveButtonState();
}

window.loadSavedSimulation = loadSavedSimulation;

function renderDashboard(data) {
    const resultsWrapper = document.getElementById("results-wrapper");
    if (resultsWrapper) resultsWrapper.classList.remove("hidden");

    const sidebar = document.getElementById("sidebar");
    const toggleButton = document.getElementById("toggle-sidebar-btn");
    if (sidebar && !sidebar.classList.contains("is-hidden")) {
        sidebar.classList.add("is-hidden");
        if (toggleButton) toggleButton.textContent = "▶";
    }

    if (resultsWrapper) {
        resultsWrapper.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    const titleEl = document.getElementById("sim-title");
    const subtitleEl = document.getElementById("sim-subtitle");
    const simName = data.name || (data.simulation && data.simulation.name) || (typeof getCurrentRouteName === "function" ? getCurrentRouteName() : "");
    const routePath = data.routeName || data.filename || "";
    if (titleEl) {
        titleEl.textContent = simName;
        titleEl.style.display = simName ? "" : "none";
    }
    if (subtitleEl) {
        subtitleEl.textContent = routePath;
        subtitleEl.style.display = routePath ? "" : "none";
    }

    const sim = data.simulation;
    const summary = data.summary;
    const real = data.real_telemetry_metrics;
    const segments = sim.segments_simulation;

    document.getElementById("m-time").innerText = sim.formatted_time || "--:--:--";
    document.getElementById("m-dist").innerText = `${summary.total_distance_km.toFixed(2)} km`;
    document.getElementById("m-speed").innerText = `${sim.average_speed_kmh.toFixed(1)} km/h`;
    document.getElementById("m-elev").innerText = `${summary.elevation_gain_m.toFixed(1)} m`;

    const avgPower = segments.reduce((acc, s) => acc + s.power_watts, 0) / segments.length;
    const totalKj = segments[segments.length - 1].energy_kj_accumulated;
    document.getElementById("m-power").innerText = `${Math.round(avgPower)} W`;
    document.getElementById("m-np").innerText = `${Math.round(sim.normalized_power_watts || avgPower)} W`;
    document.getElementById("m-energy").innerText = `${Math.round(totalKj)} kJ`;
    document.getElementById("m-tss").innerText = `${Math.round(sim.tss || 0)}`;

    if (real) {
        document.getElementById("m-time-real").innerText = `${t("realTime")}: ${real.formatted_time || "--:--:--"}`;
        document.getElementById("m-speed-real").innerText = `${t("realSpeed")}: ${real.average_speed_kmh} km/h`;
        document.getElementById("m-power-real").innerText = `${t("realPower")}: ${real.average_power_watts} W`;
        document.getElementById("m-energy-real").innerText = `${t("realEnergy")}: ${real.total_energy_kj} kJ`;

        if (real.tss !== undefined) {
            const tssCard = document.getElementById("m-tss");
            tssCard.innerHTML = `${Math.round(sim.tss || 0)} <span class="sub-real">${t("realTSS")}: ${Math.round(real.tss)}</span>`;
        }
    } else {
        document.getElementById("m-time-real").innerText = `${t("realTime")}: --`;
        document.getElementById("m-speed-real").innerText = `${t("realSpeed")}: --`;
        document.getElementById("m-power-real").innerText = `${t("realPower")}: --`;
        document.getElementById("m-energy-real").innerText = `${t("realEnergy")}: --`;
    }

    const slider = document.getElementById("km-slider");
    slider.max = summary.total_distance_km;
    slider.value = 0;

    slider.oninput = (e) => {
        updateAllChartsSync(parseFloat(e.target.value));
    };

    plotMap(data.points, segments, sim.detected_climbs || []);
    plotElevation(segments, summary, sim.detected_climbs || []);
    plotCombined(segments, data.telemetry_records);
    plotFatigue(segments);
    plotWPrime(segments);

    if (typeof resizeAllPlots === "function") {
        resizeAllPlots();
        setTimeout(resizeAllPlots, 360);
    }

    updateAllChartsSync(0);
    setupChartClickEvents();
}

function updateAllChartsSync(km) {
    document.getElementById("lbl-km").innerText = km.toFixed(2);
    const slider = document.getElementById("km-slider");
    if (slider && parseFloat(slider.value) !== km) slider.value = km;

    const activeData = getActiveSimulationData();
    if (!activeData) return;

    const segments = activeData.simulation.segments_simulation;
    const points = activeData.points;
    let distAcc = 0;
    let closestSeg = segments[0];
    let minDiff = Infinity;
    let closestSegmentIndex = 0;

    segments.forEach((s, idx) => {
        distAcc += s.distance_m / 1000;
        const diff = Math.abs(distAcc - km);
        if (diff < minDiff) {
            minDiff = diff;
            closestSeg = s;
            closestSegmentIndex = idx;
        }
    });

    document.getElementById("km-detail-box").innerHTML = `
        <strong>${t("detailKm")} ${km.toFixed(2)}</strong> &nbsp;|&nbsp;
        ${t("time")}: <strong>${closestSeg.time_formatted || "00:00"}</strong> &nbsp;|&nbsp;
        ${t("power")}: <strong>${closestSeg.power_watts.toFixed(1)} W</strong> &nbsp;|&nbsp;
        ${t("speed")}: <strong>${closestSeg.speed_kmh.toFixed(1)} km/h</strong> &nbsp;|&nbsp;
        ${t("slope")}: <strong>${closestSeg.gradient_percent.toFixed(1)}%</strong> &nbsp;|&nbsp;
        ${t("wPrime")}: <strong>${closestSeg.w_prime_percent.toFixed(1)}%</strong>
    `;

    const verticalLineShape = {
        type: "line",
        x0: km,
        x1: km,
        y0: 0,
        y1: 1,
        yref: "paper",
        line: { color: "#e63946", width: 2, dash: "dash" }
    };

    ["chart-elevation", "chart-combined", "chart-fatigue", "chart-wprime"].forEach((chartId) => {
        const el = document.getElementById(chartId);
        if (el && el.data) {
            Plotly.relayout(chartId, { shapes: [verticalLineShape] });
        }
    });

    const mapEl = document.getElementById("chart-map");
    if (mapEl && mapEl.data && points && points.length > 0) {
        const targetPoint = points[Math.min(closestSegmentIndex, points.length - 1)];
        const markerTraceIndex = mapEl.data.length - 1;

        Plotly.restyle("chart-map", {
            x: [[targetPoint.longitude]],
            y: [[targetPoint.latitude]]
        }, [markerTraceIndex]);
    }
}

function setupChartClickEvents() {
    ["chart-elevation", "chart-map", "chart-combined", "chart-fatigue", "chart-wprime"].forEach((chartId) => {
        const el = document.getElementById(chartId);
        if (el) {
            el.removeAllListeners("plotly_click");
            el.on("plotly_click", function (data) {
                if (data.points && data.points.length > 0) {
                    const pt = data.points[0];
                    let clickedKm = null;

                    if (chartId === "chart-map" && pt.customdata) {
                        clickedKm = pt.customdata[0];
                    } else if (pt.x !== undefined) {
                        clickedKm = pt.x;
                    }

                    if (typeof clickedKm === "number" && !isNaN(clickedKm)) {
                        updateAllChartsSync(clickedKm);
                    }
                }
            });
        }
    });
}

function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
    if (typeof haversine === "function") {
        return haversine(lat1, lon1, lat2, lon2);
    }
    const R = 6371000;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

function plotMap(points, segments, climbs) {
    if (!points || points.length === 0) return;

    let distAcc = 0;
    const lons = [], lats = [], elevs = [], dists = [], gradients = [];

    points.forEach((p, idx) => {
        lats.push(p.latitude);
        lons.push(p.longitude);
        elevs.push(p.elevation);
        if (idx > 0) {
            distAcc += haversineDistanceMeters(points[idx - 1].latitude, points[idx - 1].longitude, points[idx].latitude, points[idx].longitude) / 1000;
        }
        dists.push(distAcc);
        gradients.push(segments[idx] ? segments[idx].gradient_percent || 0 : 0);
    });

    const traceRoute = {
        x: lons,
        y: lats,
        customdata: dists.map((d, i) => [d, elevs[i], gradients[i]]),
        mode: "lines",
        line: { width: 3.5, color: "#1d3557" },
        name: t("routeGeneral"),
        hovertemplate: `<b>KM:</b> %{customdata[0]:.2f} km<br><b>${t("elevationYAxis")}:</b> %{customdata[1]:.1f} m<br><b>${t("slope")}:</b> %{customdata[2]:.1f}%<extra></extra>`
    };

    const traces = [traceRoute];

    if (climbs && climbs.length > 0) {
        climbs.forEach((climb) => {
            const isPuerto = climb.type === "Puerto";
            const color = isPuerto ? "#e63946" : "#ffb703";
            const displayType = climb.display_type || climb.type;

            const climbLons = [], climbLats = [], climbElevs = [], climbDists = [], climbGrads = [];
            let runningDist = 0;

            for (let i = 0; i < points.length; i++) {
                if (i > 0) {
                    runningDist += haversineDistanceMeters(points[i - 1].latitude, points[i - 1].longitude, points[i].latitude, points[i].longitude) / 1000;
                }
                if (runningDist >= climb.start_dist_km && runningDist <= climb.end_dist_km) {
                    climbLons.push(points[i].longitude);
                    climbLats.push(points[i].latitude);
                    climbElevs.push(points[i].elevation);
                    climbDists.push(runningDist);
                    climbGrads.push(segments[i] ? segments[i].gradient_percent : 0);
                }
            }

            if (climbLons.length > 1) {
                traces.push({
                    x: climbLons,
                    y: climbLats,
                    customdata: climbDists.map((d, i) => [d, climbElevs[i], climbGrads[i]]),
                    mode: "lines",
                    line: { width: 5, color: color },
                    name: displayType,
                    hovertemplate: `<b>${displayType}</b><br><b>KM:</b> %{customdata[0]:.2f} km<br><b>${t("elevationYAxis")}:</b> %{customdata[1]:.1f} m<br><b>${t("slope")}:</b> %{customdata[2]:.1f}%<extra></extra>`
                });
            }
        });
    }

    const traceMarker = {
        x: [points[0].longitude],
        y: [points[0].latitude],
        mode: "markers",
        marker: { size: 12, color: "#e63946", symbol: "circle", line: { width: 2, color: "#121212" } },
        name: t("positionMarker"),
        hoverinfo: "skip"
    };
    traces.push(traceMarker);

    const layout = {
        title: { text: t("mapTitle"), font: { size: 13, weight: 900 } },
        paper_bgcolor: "#ffffff",
        plot_bgcolor: "#fcfbfa",
        font: { color: "#121212", family: "Montserrat, sans-serif" },
        xaxis: { title: t("mapAxisLon"), gridcolor: "#e5e1dc", automargin: true },
        yaxis: { title: t("mapAxisLat"), gridcolor: "#e5e1dc", scaleanchor: "x", automargin: true },
        margin: { l: 50, r: 40, t: 40, b: 50 },
        height: 380,
        hovermode: "closest",
        showlegend: false
    };

    Plotly.newPlot("chart-map", traces, layout);
}

function plotElevation(segments, summary, climbs) {
    let distAcc = 0;
    const distances = [0], gradients = [segments.length > 0 ? segments[0].gradient_percent : 0];

    const elevations = segments.map((s) => s.absolute_elevation_m !== undefined ? s.absolute_elevation_m : 0);
    if (segments.length > 0 && segments[0].absolute_elevation_m !== undefined) {
        elevations.unshift(segments[0].absolute_elevation_m - segments[0].elevation_change_m);
    } else {
        elevations.unshift(0);
    }

    segments.forEach((s) => {
        distAcc += s.distance_m / 1000;
        distances.push(distAcc);
        gradients.push(s.gradient_percent || 0);
    });

    const traceElev = {
        x: distances,
        y: elevations,
        customdata: gradients,
        fill: "tozeroy",
        fillcolor: "rgba(29, 53, 87, 0.08)",
        line: { color: "#1d3557", width: 2.5 },
        name: t("profileGeneral"),
        hovertemplate: `<b>KM:</b> %{x:.2f} km<br><b>${t("elevationYAxis")}:</b> %{y:.1f} m<br><b>${t("slope")}:</b> %{customdata:.1f}%<extra></extra>`
    };

    const traces = [traceElev];
    const annotations = [];
    let pCount = 1, rCount = 1;

    const repechoX = [], repechoY = [], repechoCustom = [];
    const puertoX = [], puertoY = [], puertoCustom = [];

    if (climbs && climbs.length > 0) {
        climbs.forEach((climb) => {
            const isPuerto = climb.type === "Puerto";
            const color = isPuerto ? "#e63946" : "#b5830d";
            const labelId = isPuerto ? `P${pCount++}` : `R${rCount++}`;
            const lengthKm = (climb.distance_m / 1000).toFixed(1);
            const displayType = climb.display_type || climb.type;

            const subDistances = [], subElevs = [], climbCustomData = [];
            let runningDist = 0;

            segments.forEach((s) => {
                const segDist = s.distance_m / 1000;
                const prevDist = runningDist;
                runningDist += segDist;
                const segElev = s.absolute_elevation_m !== undefined ? s.absolute_elevation_m : 0;

                if (runningDist >= climb.start_dist_km && prevDist <= climb.end_dist_km) {
                    subDistances.push(runningDist);
                    subElevs.push(segElev);
                    climbCustomData.push([
                        labelId,
                        displayType,
                        lengthKm,
                        climb.elevation_gain_m.toFixed(0),
                        climb.average_slope_percent.toFixed(1)
                    ]);
                }
            });

            if (subDistances.length > 1) {
                const targetX = isPuerto ? puertoX : repechoX;
                const targetY = isPuerto ? puertoY : repechoY;
                const targetCustom = isPuerto ? puertoCustom : repechoCustom;

                targetX.push(...subDistances, null);
                targetY.push(...subElevs, null);
                climbCustomData.forEach((cd) => targetCustom.push(cd));
                targetCustom.push(null);

                const maxElev = Math.max(...subElevs);
                const maxIdx = subElevs.indexOf(maxElev);
                const maxDist = subDistances[maxIdx];

                annotations.push({
                    x: maxDist,
                    y: maxElev,
                    text: `<b>${labelId}</b>`,
                    showarrow: true,
                    arrowhead: 0,
                    arrowwidth: 2,
                    arrowcolor: color,
                    ax: 0,
                    ay: -22,
                    font: { size: 10, color: "#ffffff", family: "Space Mono, monospace", weight: "bold" },
                    bgcolor: color,
                    borderpad: 3
                });
            }
        });

        if (repechoX.length > 0) {
            traces.push({
                x: repechoX,
                y: repechoY,
                customdata: repechoCustom,
                mode: "lines",
                line: { color: "#b5830d", width: 5 },
                showlegend: false,
                hovertemplate: `<b>[%{customdata[0]}] %{customdata[1]}</b><br>${t("thDist")}: %{customdata[2]} km<br>${t("thElev")}: %{customdata[3]} m<br>${t("thSlope")}: %{customdata[4]}%<extra></extra>`
            });
        }

        if (puertoX.length > 0) {
            traces.push({
                x: puertoX,
                y: puertoY,
                customdata: puertoCustom,
                mode: "lines",
                line: { color: "#e63946", width: 5 },
                showlegend: false,
                hovertemplate: `<b>[%{customdata[0]}] %{customdata[1]}</b><br>${t("thDist")}: %{customdata[2]} km<br>${t("thElev")}: %{customdata[3]} m<br>${t("thSlope")}: %{customdata[4]}%<extra></extra>`
            });
        }
    }

    const layout = {
        title: { text: t("elevationTitle"), font: { size: 13, weight: 900 } },
        paper_bgcolor: "#ffffff",
        plot_bgcolor: "#fcfbfa",
        font: { color: "#121212", family: "Montserrat, sans-serif" },
        xaxis: { title: t("elevationXAxis"), gridcolor: "#e5e1dc", automargin: true },
        yaxis: { title: t("elevationYAxis"), gridcolor: "#e5e1dc", automargin: true },
        margin: { l: 50, r: 40, t: 40, b: 60 },
        height: 380,
        hovermode: "x unified",
        annotations: annotations,
        legend: { orientation: "h", y: -0.32, x: 0.5, xanchor: "center", font: { size: 10 } }
    };

    Plotly.newPlot("chart-elevation", traces, layout);
}

function plotCombined(segments, telemetry) {
    let distAcc = 0;
    const distances = [0];

    const elevations = segments.map((s) => s.absolute_elevation_m !== undefined ? s.absolute_elevation_m : 0);
    elevations.unshift(segments.length > 0 && segments[0].absolute_elevation_m !== undefined ? segments[0].absolute_elevation_m - segments[0].elevation_change_m : 0);

    segments.forEach((s) => {
        distAcc += s.distance_m / 1000;
        distances.push(distAcc);
    });

    let simPower = segments.map((s) => s.power_watts);
    let simSpeed = segments.map((s) => s.speed_kmh);
    const simTimes = segments.map((s) => s.time_seconds || 0);

    const simTimeAcc = [];
    let cumulativeT = 0;
    simTimes.forEach((sec) => {
        cumulativeT += sec;
        simTimeAcc.push(cumulativeT);
    });

    const smoothWindow = (arr, win) => {
        const res = [];
        for (let i = 0; i < arr.length; i++) {
            let sum = 0, count = 0;
            for (let j = Math.max(0, i - Math.floor(win / 2)); j <= Math.min(arr.length - 1, i + Math.floor(win / 2)); j++) {
                sum += arr[j];
                count++;
            }
            res.push(sum / count);
        }
        return res;
    };

    if (simPower.length > 50) {
        const windowSize = Math.max(5, Math.floor(simPower.length / 100));
        simPower = smoothWindow(simPower, windowSize);
        simSpeed = smoothWindow(simSpeed, windowSize);
    }

    const traceElevBg = {
        x: distances,
        y: elevations,
        name: t("profileGeneral"),
        fill: "tozeroy",
        fillcolor: "rgba(200, 200, 200, 0.1)",
        line: { color: "rgba(150, 150, 150, 0.2)", width: 1 },
        yaxis: "y3",
        hoverinfo: "skip"
    };

    const tracePower = {
        x: distances.slice(1),
        y: simPower,
        name: t("simPowerTrace"),
        line: { color: "#b5830d", width: 2.5 },
        hovertemplate: `${t("simPowerTrace")}: %{y:.1f} W<extra></extra>`
    };

    const traceSpeed = {
        x: distances.slice(1),
        y: simSpeed,
        name: t("simSpeedTrace"),
        line: { color: "#1d3557", width: 2.5 },
        yaxis: "y2",
        hovertemplate: `${t("simSpeedTrace")}: %{y:.1f} km/h<extra></extra>`
    };

    const traces = [traceElevBg, tracePower, traceSpeed];

    if (telemetry && telemetry.length > 0) {
        let telDist = telemetry.map((item) => item.distance_accumulated_km);
        let telPower = telemetry.map((item) => item.real_power_watts);
        let telSpeed = telemetry.map((item) => item.real_speed_kmh);

        const maxSimDist = distances[distances.length - 1];
        const maxTelDist = telDist[telDist.length - 1];
        if (maxTelDist > 0 && maxSimDist > 0) {
            telDist = telDist.map((d) => (d / maxTelDist) * maxSimDist);
        }

        const telTimesAcc = [];
        if (telemetry[0].time) {
            const t0 = new Date(telemetry[0].time).getTime();
            telemetry.forEach((item) => {
                const tCurr = new Date(item.time).getTime();
                telTimesAcc.push((tCurr - t0) / 1000.0);
            });
        } else {
            let tSum = 0;
            telemetry.forEach((item, idx) => {
                if (idx > 0) {
                    const dStep = telDist[idx] - telDist[idx - 1];
                    const vMs = (item.real_speed_kmh || 20) / 3.6;
                    tSum += vMs > 0 ? (dStep * 1000) / vMs : 0;
                }
                telTimesAcc.push(tSum);
            });
        }

        if (telPower.length > 50) {
            const windowSize = Math.max(5, Math.floor(telPower.length / 100));
            telPower = smoothWindow(telPower, windowSize);
            telSpeed = smoothWindow(telSpeed, windowSize);
        }

        const timeDiffCustom = [];
        for (let i = 0; i < telDist.length; i++) {
            const dCurrent = telDist[i];
            let simIdx = 0;
            let minDDiff = Infinity;
            for (let j = 0; j < distances.length; j++) {
                const dDiff = Math.abs(distances[j] - dCurrent);
                if (dDiff < minDDiff) {
                    minDDiff = dDiff;
                    simIdx = j;
                }
            }
            const simT = simTimeAcc[Math.max(0, simIdx - 1)] || 0;
            const realT = telTimesAcc[i] || 0;
            const diffSec = realT - simT;

            const sign = diffSec >= 0 ? "+" : "-";
            const absSec = Math.abs(diffSec);
            const m = Math.floor(absSec / 60);
            const s = Math.floor(absSec % 60);
            timeDiffCustom.push(`${sign}${m}m ${s}s`);
        }

        traces.push({
            x: telDist,
            y: telPower,
            name: t("realPowerTrace"),
            line: { color: "#e63946", dash: "dot", width: 2 },
            customdata: timeDiffCustom,
            hovertemplate: `${t("realPowerTrace")}: %{y:.1f} W<br>${t("timeLag")}: %{customdata}<extra></extra>`
        });

        traces.push({
            x: telDist,
            y: telSpeed,
            name: t("realSpeedTrace"),
            line: { color: "#457b9d", dash: "dot", width: 2 },
            yaxis: "y2",
            customdata: timeDiffCustom,
            hovertemplate: `${t("realSpeedTrace")}: %{y:.1f} km/h<br>${t("timeLag")}: %{customdata}<extra></extra>`
        });
    }

    const maxElev = elevations.length > 0 ? Math.max(...elevations) : 500;

    const layout = {
        title: { text: t("combinedTitle"), font: { size: 13, weight: 900 } },
        paper_bgcolor: "#ffffff",
        plot_bgcolor: "#fcfbfa",
        font: { color: "#121212", family: "Montserrat, sans-serif" },
        xaxis: { title: t("elevationXAxis"), gridcolor: "#e5e1dc", automargin: true },
        yaxis: { title: `${t("power")} (W)`, side: "left", gridcolor: "#e5e1dc", automargin: true },
        yaxis2: { title: `${t("speed")} (km/h)`, overlaying: "y", side: "right", showgrid: false, automargin: true },
        yaxis3: { title: "", overlaying: "y", side: "right", showgrid: false, showticklabels: false, range: [0, maxElev * 3.5] },
        margin: { l: 60, r: 85, t: 85, b: 60 },
        height: 360,
        hovermode: "x unified",
        legend: { orientation: "h", y: 1.05, x: 0.5, xanchor: "center", font: { size: 10 } }
    };

    Plotly.newPlot("chart-combined", traces, layout);
}

function plotFatigue(segments) {
    let distAcc = 0;
    const distances = segments.map((s) => { distAcc += s.distance_m / 1000; return distAcc; });
    const ftpEff = segments.map((s) => s.effective_ftp_watts);
    const energy = segments.map((s) => s.energy_kj_accumulated);

    const traceFtp = { x: distances, y: ftpEff, name: t("ftpTrace"), line: { color: "#1d3557", width: 2.5 } };
    const traceEnergy = { x: distances, y: energy, name: t("energyTrace"), line: { color: "#e63946", width: 2, dash: "dot" }, yaxis: "y2" };

    const layout = {
        title: { text: t("fatigueTitle"), font: { size: 13, weight: 900 } },
        paper_bgcolor: "#ffffff",
        plot_bgcolor: "#fcfbfa",
        font: { color: "#121212", family: "Montserrat, sans-serif" },
        xaxis: { title: t("elevationXAxis"), gridcolor: "#e5e1dc", automargin: true },
        yaxis: { title: t("ftpTrace"), gridcolor: "#e5e1dc", automargin: true },
        yaxis2: { title: t("energyTrace"), overlaying: "y", side: "right", showgrid: false, automargin: true },
        margin: { l: 50, r: 75, t: 40, b: 50 },
        height: 300,
        hovermode: "x unified",
        legend: { orientation: "h", y: 1.15, x: 1, xanchor: "right", font: { size: 10 } }
    };
    Plotly.newPlot("chart-fatigue", [traceFtp, traceEnergy], layout);
}

function plotWPrime(segments) {
    let distAcc = 0;
    const distances = segments.map((s) => { distAcc += s.distance_m / 1000; return distAcc; });
    const wPrime = segments.map((s) => s.w_prime_percent);

    const traceW = {
        x: distances, y: wPrime, name: t("wprimeTitle"),
        fill: "tozeroy", fillcolor: "rgba(230, 57, 70, 0.1)", line: { color: "#e63946", width: 2.5 }
    };

    const layout = {
        title: { text: t("wprimeTitle"), font: { size: 13, weight: 900 } },
        paper_bgcolor: "#ffffff",
        plot_bgcolor: "#fcfbfa",
        font: { color: "#121212", family: "Montserrat, sans-serif" },
        xaxis: { title: t("elevationXAxis"), gridcolor: "#e5e1dc", automargin: true },
        yaxis: { title: `${t("wPrime")} (%)`, range: [0, 105], gridcolor: "#e5e1dc", automargin: true },
        margin: { l: 50, r: 40, t: 40, b: 50 },
        height: 280,
        hovermode: "x unified"
    };
    Plotly.newPlot("chart-wprime", [traceW], layout);
}

function renderClimbsSummaryTable(simulationData, telemetryRecords) {
    const tbody = document.getElementById("comparison-table-body");
    if (!tbody) return;

    tbody.innerHTML = "";
    const climbs = simulationData.detected_climbs || [];

    if (climbs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="11" style="text-align: center; padding: 15px; color: #6c757d;">${t("tableEmpty")}</td></tr>`;
        return;
    }

    let runningSimDist = 0;
    const simSegmentsWithDist = (simulationData.segments_simulation || []).map((s) => {
        runningSimDist += (s.distance_m || 0) / 1000.0;
        return { ...s, accumulated_km: runningSimDist };
    });

    let telSegmentsWithDist = [];
    if (telemetryRecords && telemetryRecords.length > 0) {
        let runningTelDist = 0;
        telSegmentsWithDist = telemetryRecords.map((item, idx) => {
            if (idx > 0) {
                const prev = telemetryRecords[idx - 1];
                runningTelDist += haversineDistanceMeters(prev.latitude, prev.longitude, item.latitude, item.longitude) / 1000.0;
            }
            return { ...item, accumulated_km: item.distance_accumulated_km !== undefined ? item.distance_accumulated_km : runningTelDist };
        });
    }

    function formatSecToTime(sec) {
        if (!sec || isNaN(sec)) return "--:--";
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = Math.floor(sec % 60);
        if (h > 0) return `${h}:${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
        return `${m}:${s < 10 ? "0" : ""}${s}`;
    }

    let pCount = 1, rCount = 1;

    climbs.forEach((climb) => {
        const isPuerto = climb.type === "Puerto";
        const labelId = isPuerto ? `P${pCount++}` : `R${rCount++}`;
        const badgeClass = isPuerto ? "badge-puerto" : "badge-repecho";
        const climbDistKm = climb.distance_m / 1000.0;
        let catKey = climb.climb_key;
        if (!catKey && isPuerto) {
            const gain = climb.elevation_gain_m || 0;
            if (gain <= 300) catKey = "puerto3";
            else if (gain <= 600) catKey = "puerto2";
            else if (gain <= 1000) catKey = "puerto1";
            else catKey = "horsCat";
        }
        if (!catKey) catKey = "repecho";
        const displayType = t(catKey);

        const segmentsSim = simSegmentsWithDist.filter((s) => {
            const distKm = s.accumulated_km || 0;
            return distKm >= climb.start_dist_km && distKm <= climb.end_dist_km;
        });

        let simPower = 0;
        let simTimeSec = 0;
        if (segmentsSim.length > 0) {
            simPower = segmentsSim.reduce((acc, curr) => acc + curr.power_watts, 0) / segmentsSim.length;
            simTimeSec = segmentsSim.reduce((acc, curr) => acc + (curr.time_seconds || 0), 0);
        }

        const simSpeed = (simTimeSec > 0 && climbDistKm > 0) ? climbDistKm / (simTimeSec / 3600.0) : 0;

        let realSpeed = "--";
        let realPower = "--";
        let realTimeStr = "--:--";

        if (telSegmentsWithDist.length > 0) {
            const telInRange = telSegmentsWithDist.filter((item) => {
                const distKm = item.accumulated_km || 0;
                return distKm >= climb.start_dist_km && distKm <= climb.end_dist_km;
            });

            if (telInRange.length > 0) {
                const rPowers = telInRange.map((item) => item.real_power_watts || item.power_watts).filter((v) => v !== undefined);
                if (rPowers.length > 0) {
                    realPower = `${(rPowers.reduce((a, b) => a + b, 0) / rPowers.length).toFixed(1)} W`;
                }

                if (telInRange[0].time && telInRange[telInRange.length - 1].time) {
                    const tStart = new Date(telInRange[0].time).getTime();
                    const tEnd = new Date(telInRange[telInRange.length - 1].time).getTime();
                    const diffSec = (tEnd - tStart) / 1000.0;
                    if (diffSec > 0) {
                        realTimeStr = formatSecToTime(diffSec);
                        const realSpeedVal = climbDistKm / (diffSec / 3600.0);
                        realSpeed = `${realSpeedVal.toFixed(1)} km/h`;
                    }
                }
            }
        }

        const row = document.createElement("tr");
        row.innerHTML = `
            <td>
                <div style="display: flex; flex-direction: column; gap: 2px;">
                    <span class="${badgeClass}">[${labelId}]</span>
                    <span class="badge-subtipo">${displayType}</span>
                </div>
            </td>
            <td>${climb.start_dist_km.toFixed(2)} km</td>
            <td>${climbDistKm.toFixed(2)} km</td>
            <td>${climb.elevation_gain_m.toFixed(0)} m</td>
            <td>${climb.average_slope_percent.toFixed(1)}%</td>
            <td>${formatSecToTime(simTimeSec)}</td>
            <td class="col-real">${realTimeStr}</td>
            <td>${simSpeed.toFixed(1)} km/h</td>
            <td class="col-real">${realSpeed}</td>
            <td>${simPower.toFixed(0)} W</td>
            <td class="col-real">${realPower}</td>
        `;
        tbody.appendChild(row);
    });
}

window.renderDashboard = renderDashboard;
