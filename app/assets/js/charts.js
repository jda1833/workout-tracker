(function () {
    // Shared SVG line chart + legend (used by the Coach dashboard)
    function renderLegend(containerId, series) {
        const container = document.getElementById(containerId);
        if (!container) return;
        container.innerHTML = "";
        series.forEach((entry) => {
            const item = document.createElement("span");
            item.className = "chart-legend-item";
            const swatch = document.createElement("span");
            swatch.className = "chart-legend-swatch";
            swatch.style.backgroundColor = entry.color;
            item.appendChild(swatch);
            const lbl = document.createElement("span");
            lbl.textContent = entry.label;
            item.appendChild(lbl);
            container.appendChild(item);
        });
    }

    function renderChart(containerId, series, yAxisLabel, emptyMessage) {
        const container = document.getElementById(containerId);
        if (!container) return;

        const allPoints = series.flatMap((entry) => entry.points.filter((p) => p.y !== null));
        if (!allPoints.length) {
            container.innerHTML = "<div class=\"chart-empty\">" + (emptyMessage || "Add more data to see this chart.") + "</div>";
            return;
        }

        const width = 760, height = 320;
        const pad = {top: 24, right: 24, bottom: 48, left: 60};
        const xValues = [...new Set(allPoints.map((p) => p.x))].sort((a, b) => a - b);
        const yMax = Math.max(...allPoints.map((p) => p.y));
        const yTop = yMax === 0 ? 1 : Math.ceil(yMax * 1.1);
        const plotW = width - pad.left - pad.right;
        const plotH = height - pad.top - pad.bottom;

        function xScale(v) {
            if (xValues.length === 1) return pad.left + plotW / 2;
            return pad.left + (xValues.indexOf(v) / (xValues.length - 1)) * plotW;
        }
        function yScale(v) { return pad.top + plotH - (v / yTop) * plotH; }

        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 " + width + " " + height);
        svg.setAttribute("class", "chart-svg");
        svg.setAttribute("role", "img");
        svg.setAttribute("aria-label", yAxisLabel + " line chart");

        for (let tick = 0; tick <= 4; tick++) {
            const value = (yTop / 4) * tick;
            const y = yScale(value);
            const grid = document.createElementNS(ns, "line");
            grid.setAttribute("x1", pad.left); grid.setAttribute("x2", width - pad.right);
            grid.setAttribute("y1", y); grid.setAttribute("y2", y);
            grid.setAttribute("class", "chart-grid-line");
            svg.appendChild(grid);
            const lbl = document.createElementNS(ns, "text");
            lbl.setAttribute("x", pad.left - 10); lbl.setAttribute("y", y + 4);
            lbl.setAttribute("text-anchor", "end"); lbl.setAttribute("class", "chart-label");
            // Small ranges (e.g. velocity in m/s) need decimals on the axis
            lbl.textContent = yTop < 10 ? value.toFixed(2) : Math.round(value).toString();
            svg.appendChild(lbl);
        }

        const xAxis = document.createElementNS(ns, "line");
        xAxis.setAttribute("x1", pad.left); xAxis.setAttribute("x2", width - pad.right);
        xAxis.setAttribute("y1", height - pad.bottom); xAxis.setAttribute("y2", height - pad.bottom);
        xAxis.setAttribute("class", "chart-axis-line");
        svg.appendChild(xAxis);

        const yAxis = document.createElementNS(ns, "line");
        yAxis.setAttribute("x1", pad.left); yAxis.setAttribute("x2", pad.left);
        yAxis.setAttribute("y1", pad.top); yAxis.setAttribute("y2", height - pad.bottom);
        yAxis.setAttribute("class", "chart-axis-line");
        svg.appendChild(yAxis);

        xValues.forEach((week) => {
            const lbl = document.createElementNS(ns, "text");
            lbl.setAttribute("x", xScale(week)); lbl.setAttribute("y", height - pad.bottom + 22);
            lbl.setAttribute("text-anchor", "middle"); lbl.setAttribute("class", "chart-label");
            lbl.textContent = "W" + week;
            svg.appendChild(lbl);
        });

        const title = document.createElementNS(ns, "text");
        title.setAttribute("x", pad.left); title.setAttribute("y", 16);
        title.setAttribute("class", "chart-title");
        title.textContent = yAxisLabel;
        svg.appendChild(title);

        series.forEach((entry) => {
            const visible = entry.points.filter((p) => p.y !== null);
            if (!visible.length) return;
            const path = document.createElementNS(ns, "path");
            path.setAttribute("d", visible.map((p, i) => (i === 0 ? "M" : "L") + xScale(p.x) + " " + yScale(p.y)).join(" "));
            path.setAttribute("stroke", entry.color);
            path.setAttribute("class", "chart-line");
            svg.appendChild(path);

            visible.forEach((point) => {
                const g = document.createElementNS(ns, "g");
                g.setAttribute("class", "chart-point-group");
                const tip = document.createElementNS(ns, "title");
                tip.textContent = entry.label + " | Week " + point.x + " | " + (Number.isInteger(point.y) ? point.y : point.y.toFixed(1));
                g.appendChild(tip);
                const hit = document.createElementNS(ns, "circle");
                hit.setAttribute("cx", xScale(point.x)); hit.setAttribute("cy", yScale(point.y));
                hit.setAttribute("r", 12); hit.setAttribute("fill", "transparent"); hit.setAttribute("class", "chart-point-hit");
                g.appendChild(hit);
                const dot = document.createElementNS(ns, "circle");
                dot.setAttribute("cx", xScale(point.x)); dot.setAttribute("cy", yScale(point.y));
                dot.setAttribute("r", 4); dot.setAttribute("fill", entry.color); dot.setAttribute("class", "chart-point");
                g.appendChild(dot);
                svg.appendChild(g);
            });
        });

        container.innerHTML = "";
        container.appendChild(svg);
    }

    window.WorkoutApp.renderChart = renderChart;
    window.WorkoutApp.renderLegend = renderLegend;
})();
