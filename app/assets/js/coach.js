(function () {
    const LIFTS = [
        {key: "squat", label: "Squat", color: "#1f7ae0"},
        {key: "bench", label: "Bench", color: "#0f9d7a"},
        {key: "deadlift", label: "Deadlift", color: "#d65c2e"},
    ];
    const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

    const state = {config: null, trends: null, weeks: []};

    function setCoachStatus(message) {
        document.getElementById("coachStatus").textContent = message;
    }

    async function api(method, path, body) {
        const res = await fetch(path, {
            method,
            headers: {"Content-Type": "application/json"},
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
            const detail = data && data.detail;
            const err = new Error(Array.isArray(detail) ? detail.join(" ") : (detail || res.statusText));
            err.status = res.status;
            throw err;
        }
        return data;
    }

    function fmt(value, suffix) {
        if (value === null || value === undefined) return "—";
        const n = Number.isInteger(value) ? value : Math.round(value * 100) / 100;
        return n + (suffix || "");
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    // ─── Training max cards ───
    function renderTmCards() {
        const container = document.getElementById("coachTmCards");
        container.innerHTML = "";
        const suggestions = state.trends.tm_suggestions;

        LIFTS.forEach((lift) => {
            const s = suggestions[lift.key];
            const card = el("div", "analytics-pill coach-tm-card");
            card.appendChild(el("span", "note", lift.label + " TM"));
            card.appendChild(el("strong", "", fmt(s.current_tm)));

            if (s.status === "no completed wave") {
                card.appendChild(el("p", "coach-tm-detail", "No completed wave yet."));
            } else {
                const badge = el("span", "coach-badge coach-badge-" + s.status, s.status);
                const line = el("p", "coach-tm-detail");
                line.append(badge, " weeks " + s.wave_weeks.join(", ") + " · " +
                    s.amraps_beating_tm + "/" + s.amraps_in_wave + " AMRAPs above TM · 90% e1RM " + s.tm_at_90pct_best_e1rm);
                card.appendChild(line);
                if (s.warning) card.appendChild(el("p", "coach-warning", s.warning));
                if (s.suggested_tm !== s.current_tm) {
                    const btn = el("button", "unit-btn", "Apply TM " + fmt(s.suggested_tm));
                    btn.type = "button";
                    btn.onclick = () => applyTm(lift, s.current_tm, s.suggested_tm);
                    card.appendChild(btn);
                }
            }
            container.appendChild(card);
        });
    }

    async function applyTm(lift, from, to) {
        if (!window.confirm("Change the " + lift.label.toLowerCase() + " TM from " + from + " to " + to + "?")) return;
        try {
            const cfg = await api("GET", "/coach/program");
            cfg.training_maxes[lift.key] = to;
            await api("PUT", "/coach/program", cfg);
            const date = new Date().toLocaleDateString("en-US", {month: "short", day: "numeric"});
            await appendContextLog("- " + date + ": " + lift.label.toLowerCase() + " TM " + from + " -> " + to + " (applied from the Coach dashboard).");
            setCoachStatus(lift.label + " TM changed to " + to + " and logged.");
            await refreshCoach();
        } catch (err) {
            setCoachStatus("Could not change TM: " + err.message);
        }
    }

    async function appendContextLog(line) {
        const ctx = await api("GET", "/coach/context");
        const markdown = (ctx.markdown || "").replace(/\s*$/, "") + "\n" + line + "\n";
        await api("PUT", "/coach/context", {markdown});
        document.getElementById("coachContext").value = markdown;
    }

    // ─── Charts and table ───
    function seriesFor(field) {
        return LIFTS.map((lift) => {
            const byWeek = new Map();
            state.trends.top_sets
                .filter((r) => r.lift === lift.key && r.logged && r[field] !== null)
                .forEach((r) => byWeek.set(r.week, Math.max(byWeek.get(r.week) || 0, r[field])));
            return {
                label: lift.label,
                color: lift.color,
                points: [...byWeek].map(([x, y]) => ({x, y})),
            };
        });
    }

    function renderCharts() {
        const app = window.WorkoutApp;
        if (typeof app.renderChart !== "function") return;
        const e1rm = seriesFor("e1rm");
        app.renderLegend("coachE1rmLegend", e1rm);
        app.renderChart("coachE1rmChart", e1rm, "e1RM (lbs)", "Log reps and RPE on the AMRAP sets to see estimated maxes.");
        const velocity = seriesFor("mean_velocity");
        app.renderLegend("coachVelocityLegend", velocity);
        app.renderChart("coachVelocityChart", velocity, "Mean velocity (m/s)", "Log mean_velocity on the AMRAP sets to see this trend.");
    }

    function renderTopSets() {
        const tbody = document.getElementById("coachTopSets");
        tbody.innerHTML = "";
        const rows = state.trends.top_sets.slice().reverse();
        if (!rows.length) {
            const tr = el("tr");
            const td = el("td", "note", "No main-lift weeks in the tracker yet.");
            td.colSpan = 9;
            tr.appendChild(td);
            tbody.appendChild(tr);
            return;
        }
        rows.forEach((r) => {
            const tr = el("tr", r.logged ? "" : "coach-unlogged");
            const lift = LIFTS.find((l) => l.key === r.lift);
            const top = r.logged ? fmt(r.weight) + (r.weight_source === "actual" ? "" : "*") + " × " + fmt(r.reps) : "not logged";
            [r.week, lift ? lift.label : r.lift, r.scheme || "?", fmt(r.tm_used), top, fmt(r.RPE), fmt(r.e1rm),
                fmt(r.mean_velocity), fmt(r.velocity_drop_pct, "%")].forEach((value) => tr.appendChild(el("td", "", String(value))));
            tbody.appendChild(tr);
        });
    }

    // ─── Generate week ───
    function renderGenerateForm() {
        const cfg = state.config;
        const weeks = state.weeks;
        const weekInput = document.getElementById("coachWeek");
        if (!weekInput.value) weekInput.value = weeks.length ? Math.max(...weeks) + 1 : 1;

        const schemeSelect = document.getElementById("coachScheme");
        const currentScheme = schemeSelect.value;
        schemeSelect.innerHTML = "";
        Object.keys(cfg.schemes).forEach((name) => {
            const option = el("option", "", name);
            option.value = name;
            schemeSelect.appendChild(option);
        });
        if (currentScheme && cfg.schemes[currentScheme]) schemeSelect.value = currentScheme;

        const daysContainer = document.getElementById("coachDays");
        if (daysContainer.childElementCount) return; // keep the user's day choices across refreshes
        Object.entries(cfg.days).forEach(([key, spec], index) => {
            const row = el("div", "coach-day-row");
            const check = el("input");
            check.type = "checkbox";
            check.checked = true;
            check.dataset.dayKey = key;
            check.setAttribute("aria-label", "Include " + spec.focus);
            const name = el("span", "coach-day-name", spec.focus);
            const select = el("select");
            select.setAttribute("aria-label", spec.focus + " day");
            WEEKDAYS.forEach((day) => {
                const option = el("option", "", day);
                option.value = day;
                select.appendChild(option);
            });
            select.value = WEEKDAYS[index % WEEKDAYS.length];
            row.append(check, name, select);
            daysContainer.appendChild(row);
        });
    }

    function parseList(text) {
        return text.split(",").map((s) => s.trim()).filter(Boolean);
    }

    function readGenerateForm(save) {
        const sets = {};
        parseList(document.getElementById("coachSets").value).forEach((item) => {
            const [name, n] = item.split("=");
            if (name && n) sets[name.trim()] = parseInt(n, 10);
        });
        const days = [...document.querySelectorAll("#coachDays .coach-day-row")]
            .filter((row) => row.querySelector("input").checked)
            .map((row) => ({key: row.querySelector("input").dataset.dayKey, label: row.querySelector("select").value}));
        return {
            week: parseInt(document.getElementById("coachWeek").value, 10),
            scheme: document.getElementById("coachScheme").value,
            days,
            skip: parseList(document.getElementById("coachSkip").value),
            sets,
            tm: {},
            save,
        };
    }

    function renderPreview(result) {
        const container = document.getElementById("coachPreview");
        container.innerHTML = "";
        container.appendChild(el("p", "note", "Week " + result.week.week + ": " + result.total_sets + " sets"));
        result.week.days.forEach((day, i) => {
            const block = el("div", "coach-preview-day");
            block.appendChild(el("h3", "", day.day + " · " + day.focus + " · " + result.set_counts[i].sets + " sets"));
            const list = el("ul");
            day.exercises.forEach((ex) => {
                const top = ex.sets[ex.sets.length - 1];
                const weight = top.prescribed_weight ? " @ " + top.prescribed_weight : "";
                list.appendChild(el("li", "", ex.name + ": " + ex.sets.length + " sets, top " + top.target_reps + weight));
            });
            block.appendChild(list);
            container.appendChild(block);
        });
    }

    async function generate(save) {
        const body = readGenerateForm(save);
        if (!body.week || !body.days.length) {
            setCoachStatus("Pick a week number and at least one day.");
            return;
        }
        if (save && !window.confirm("Upload week " + body.week + " (scheme " + body.scheme + ") to the tracker?")) return;
        try {
            const result = await api("POST", "/coach/generate", body);
            renderPreview(result);
            if (save) {
                setCoachStatus("Week " + body.week + " uploaded: " + result.total_sets + " sets.");
                if (typeof window.WorkoutApp.loadPrograms === "function") await window.WorkoutApp.loadPrograms();
                document.getElementById("coachWeek").value = "";
                await refreshCoach();
            } else {
                setCoachStatus("Preview only. Nothing saved.");
            }
        } catch (err) {
            document.getElementById("coachPreview").innerHTML = "";
            setCoachStatus((save ? "Upload failed: " : "Preview failed: ") + err.message);
        }
    }

    // ─── Context ───
    async function saveContext() {
        try {
            await api("PUT", "/coach/context", {markdown: document.getElementById("coachContext").value});
            setCoachStatus("Context saved.");
        } catch (err) {
            setCoachStatus("Could not save context: " + err.message);
        }
    }

    async function refreshCoach() {
        const empty = document.getElementById("coachEmpty");
        const content = document.getElementById("coachContent");
        try {
            state.config = await api("GET", "/coach/program");
        } catch (err) {
            empty.hidden = err.status !== 404;
            content.hidden = true;
            if (err.status !== 404) setCoachStatus("Could not load coach data: " + err.message);
            return;
        }
        try {
            const [trends, ctx, programs] = await Promise.all([
                api("GET", "/coach/trends"), api("GET", "/coach/context"), api("GET", "/programs/?include_deleted=true"),
            ]);
            state.trends = trends;
            // Trashed weeks still block their number, so count them when suggesting the next week
            state.weeks = programs.map((p) => p.week);
            empty.hidden = true;
            content.hidden = false;
            renderTmCards();
            renderCharts();
            renderTopSets();
            renderGenerateForm();
            const textarea = document.getElementById("coachContext");
            if (document.activeElement !== textarea) textarea.value = ctx.markdown || "";
        } catch (err) {
            setCoachStatus("Could not load coach data: " + err.message);
        }
    }

    function initCoach() {
        document.getElementById("coachPreviewBtn").addEventListener("click", () => generate(false));
        document.getElementById("coachUploadBtn").addEventListener("click", () => generate(true));
        document.getElementById("coachContextSaveBtn").addEventListener("click", saveContext);
        if (document.getElementById("coachPage").classList.contains("active")) refreshCoach();
    }

    window.WorkoutApp.refreshCoach = refreshCoach;
    window.addEventListener("DOMContentLoaded", initCoach);
})();
