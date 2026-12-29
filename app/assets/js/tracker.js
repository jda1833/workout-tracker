(function () {
    // Logged only for the main lifts on mobile; accessories keep just the prescription
    const MAIN_LIFT_ONLY_KEYS = ["actual_weight", "reps", "RPE", "mean_velocity", "velocity_drop_pct"];

    // Tuchscherer RPE chart — [reps][RPE index]
    // RPE columns: 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10
    const RPE_INDICES = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];
    const RPE_TABLE = {
        1:  [86.3, 87.8, 89.2, 90.7, 92.2, 93.9, 95.5, 97.8, 100],
        2:  [85.0, 86.3, 87.8, 89.2, 90.7, 92.2, 93.9, 95.5, 97.8],
        3:  [83.7, 85.0, 86.3, 87.8, 89.2, 90.7, 92.2, 93.9, 95.5],
        4:  [82.4, 83.7, 85.0, 86.3, 87.8, 89.2, 90.7, 92.2, 93.9],
        5:  [81.1, 82.4, 83.7, 85.0, 86.3, 87.8, 89.2, 90.7, 92.2],
        6:  [79.9, 81.1, 82.4, 83.7, 85.0, 86.3, 87.8, 89.2, 90.7],
        7:  [78.6, 79.9, 81.1, 82.4, 83.7, 85.0, 86.3, 87.8, 89.2],
        8:  [77.4, 78.6, 79.9, 81.1, 82.4, 83.7, 85.0, 86.3, 87.8],
        9:  [76.2, 77.4, 78.6, 79.9, 81.1, 82.4, 83.7, 85.0, 86.3],
        10: [75.1, 76.2, 77.4, 78.6, 79.9, 81.1, 82.4, 83.7, 85.0],
    };

    function getRpePct(reps, rpe) {
        const clamped = Math.min(Math.max(Math.round(reps), 1), 10);
        const row = RPE_TABLE[clamped];
        if (!row) return null;
        const exactIdx = RPE_INDICES.indexOf(rpe);
        if (exactIdx !== -1) return row[exactIdx];
        for (let i = 0; i < RPE_INDICES.length - 1; i++) {
            if (rpe > RPE_INDICES[i] && rpe < RPE_INDICES[i + 1]) {
                const t = (rpe - RPE_INDICES[i]) / (RPE_INDICES[i + 1] - RPE_INDICES[i]);
                return row[i] + t * (row[i + 1] - row[i]);
            }
        }
        return null;
    }

    function calcE1RM(weight, reps, rpe) {
        const w = parseFloat(weight);
        const r = parseInt(reps, 10);
        if (!isFinite(w) || w <= 0 || !isFinite(r) || r < 1) return null;

        if (rpe !== undefined && rpe !== null && String(rpe).trim() !== "") {
            const rpeVal = parseFloat(rpe);
            if (isFinite(rpeVal) && rpeVal >= 6 && rpeVal <= 10) {
                const pct = getRpePct(r, rpeVal);
                if (pct) return w / (pct / 100);
            }
        }

        if (r === 1) return w;
        return w * (1 + r / 30); // Epley
    }

    const liftMatchers = {
        Squat: ["back squat", "squat (5/3/1)", "squat"],
        "Bench Press": ["bench press", "bench (5/3/1)", "bench"],
        Deadlift: ["deadlift (5/3/1)", "deadlift"],
    };

    function normalizeText(value) {
        return String(value || "").trim().toLowerCase();
    }

    function flattenExercises(program) {
        if (!program || !program.json_data || !Array.isArray(program.json_data.days)) {
            return [];
        }
        return program.json_data.days.flatMap((day, dayIndex) => {
            const exercises = Array.isArray(day.exercises) ? day.exercises : [];
            return exercises.map((exercise) => ({day: day.day, dayIndex, focus: day.focus, exercise}));
        });
    }

    function findExerciseByMatchers(exerciseEntries, matchers) {
        const exactMatch = exerciseEntries.find((entry) => {
            const name = normalizeText(entry.exercise.name);
            return matchers.some((m) => name === m);
        });
        if (exactMatch) return exactMatch;

        const startsWithMatch = exerciseEntries.find((entry) => {
            const name = normalizeText(entry.exercise.name);
            return matchers.some((m) => name.startsWith(m));
        });
        if (startsWithMatch) return startsWithMatch;

        return exerciseEntries.find((entry) => {
            const name = normalizeText(entry.exercise.name);
            return matchers.some((m) => name.indexOf(m) !== -1);
        }) || null;
    }

    // Main-lift exercises get the full set of logging columns on mobile
    function getMainLiftExercises(program) {
        const exerciseEntries = flattenExercises(program);
        return Object.values(liftMatchers)
            .map((matchers) => findExerciseByMatchers(exerciseEntries, matchers))
            .filter(Boolean)
            .map((entry) => entry.exercise);
    }

    function setTrackerStatus(text) {
        document.getElementById("trackerStatus").textContent = text;
    }

    function parseIntegerParam(value) {
        if (value === null || value === "") return null;
        const parsed = parseInt(value, 10);
        return Number.isNaN(parsed) ? null : parsed;
    }

    function getTrackerParamsFromUrl() {
        const params = new URLSearchParams(window.location.search);
        return {
            week: parseIntegerParam(params.get("week")),
            day: parseIntegerParam(params.get("day")),
        };
    }

    function syncTrackerUrl(replaceState) {
        if (window.location.pathname !== "/") return;

        const params = new URLSearchParams(window.location.search);
        if (window.WorkoutApp.selectedWeek === null) {
            params.delete("week");
            params.delete("day");
        } else {
            params.set("week", String(window.WorkoutApp.selectedWeek));
            if (window.WorkoutApp.selectedDayIndex === null) {
                params.delete("day");
            } else {
                params.set("day", String(window.WorkoutApp.selectedDayIndex));
            }
        }

        const nextSearch = params.toString();
        const nextUrl = nextSearch ? "/?" + nextSearch : "/";
        const currentUrl = window.location.pathname + window.location.search;
        if (currentUrl !== nextUrl) {
            window.history[replaceState ? "replaceState" : "pushState"]({}, "", nextUrl);
        }
    }

    function hasCompletedReps(setItem) {
        const repsValue = setItem.reps !== undefined ? setItem.reps : setItem.actual_reps;
        return String(repsValue || "").trim() !== "";
    }

    // An explicit tick/untick wins; otherwise a set counts as done once reps are logged
    function isSetComplete(setItem) {
        if (typeof setItem.complete === "boolean") return setItem.complete;
        return hasCompletedReps(setItem);
    }

    function updateCompletedRowState(row, setItem) {
        const complete = isSetComplete(setItem);
        row.classList.toggle("is-complete", complete);
        const checkbox = row.querySelector(".set-complete-checkbox");
        if (checkbox) checkbox.checked = complete;
        const card = row.closest(".program-card");
        if (card) refreshExerciseProgress(card);
    }

    function setCardCollapsed(card, collapsed) {
        card.classList.toggle("is-collapsed", collapsed);
        const toggle = card.querySelector(".exercise-toggle");
        if (toggle) toggle.setAttribute("aria-expanded", String(!collapsed));
    }

    // Once the last set of an exercise is done, fold it away and open the next unfinished one
    function advanceIfExerciseDone(card) {
        if (!card.classList.contains("is-all-complete")) return;
        setCardCollapsed(card, true);

        let next = card.nextElementSibling;
        while (next && next.classList.contains("is-all-complete")) next = next.nextElementSibling;
        if (!next) return;
        setCardCollapsed(next, false);

        if (!window.matchMedia("(max-width: 640px)").matches) return;
        const stickyOffset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--mobile-sticky-offset")) || 0;
        const top = next.getBoundingClientRect().top + window.scrollY - stickyOffset - 8;
        window.scrollTo({top, behavior: "smooth"});
    }

    function refreshExerciseProgress(card) {
        const progress = card.querySelector(".exercise-progress");
        if (!progress) return;
        const rows = card.querySelectorAll(".exercise-table tbody tr");
        const done = card.querySelectorAll(".exercise-table tbody tr.is-complete").length;
        progress.textContent = rows.length ? done + "/" + rows.length : "";
        card.classList.toggle("is-all-complete", rows.length > 0 && done === rows.length);
    }

    async function loadExerciseNotes() {
        try {
            const res = await fetch("/exercise-notes/");
            if (res.ok) {
                window.WorkoutApp.exerciseNotes = await res.json();
            }
        } catch {
            window.WorkoutApp.exerciseNotes = {};
        }
    }

    function saveExerciseNote(exerciseName, note) {
        window.WorkoutApp.exerciseNotes[exerciseName] = note;
        fetch("/exercise-notes/", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({exercise_name: exerciseName, note}),
        }).catch(() => {});
    }

    function filterWeekSelect() {
        const filter = document.getElementById("weekFilter");
        const weekSelect = document.getElementById("weekSelect");
        if (!filter || !weekSelect) return;

        const query = filter.value.trim().toLowerCase();
        Array.from(weekSelect.options).forEach((option) => {
            option.hidden = query !== "" && !option.textContent.toLowerCase().includes(query);
        });
    }

    async function loadPrograms() {
        await loadExerciseNotes();
        const res = await fetch("/programs/");
        window.WorkoutApp.programs = await res.json();

        const weekSelect = document.getElementById("weekSelect");
        weekSelect.innerHTML = "";

        window.WorkoutApp.programs.forEach((program) => {
            const option = document.createElement("option");
            option.value = program.week;
            option.textContent = "Week " + program.week;
            weekSelect.appendChild(option);
        });

        if (window.WorkoutApp.programs.length) {
            const latestProgram = window.WorkoutApp.programs.reduce((a, b) => (b.week > a.week ? b : a));
            window.WorkoutApp.selectedWeek = latestProgram.week;
            weekSelect.value = window.WorkoutApp.selectedWeek;
            populateDays();
            setTrackerStatus("");
        } else {
            window.WorkoutApp.selectedWeek = null;
            window.WorkoutApp.selectedDayIndex = null;
            document.getElementById("daySelect").innerHTML = "";
            document.getElementById("dayContainer").innerHTML = "<p class='note'>No programs found yet. Use Upload Program to add one.</p>";
            syncTrackerUrl(true);
        }

        filterWeekSelect();

        if (typeof window.WorkoutApp.onProgramsLoaded === "function") {
            window.WorkoutApp.onProgramsLoaded();
        }
    }

    function populateDays() {
        const daySelect = document.getElementById("daySelect");
        daySelect.innerHTML = "";

        const weekData = window.WorkoutApp.programs.find((p) => p.week === window.WorkoutApp.selectedWeek);
        if (!weekData || !weekData.json_data || !Array.isArray(weekData.json_data.days)) {
            document.getElementById("dayContainer").innerHTML = "<p class='note'>This program has no valid day data.</p>";
            return;
        }

        weekData.json_data.days.forEach((day, idx) => {
            const option = document.createElement("option");
            option.value = idx;
            option.textContent = day.day + " (" + day.focus + ")";
            daySelect.appendChild(option);
        });

        const requestedDay = getTrackerParamsFromUrl().day;
        const hasRequestedDay = requestedDay !== null && requestedDay >= 0 && requestedDay < weekData.json_data.days.length;
        const hasCurrentDay = window.WorkoutApp.selectedDayIndex !== null && window.WorkoutApp.selectedDayIndex >= 0 && window.WorkoutApp.selectedDayIndex < weekData.json_data.days.length;
        window.WorkoutApp.selectedDayIndex = hasRequestedDay ? requestedDay : (hasCurrentDay ? window.WorkoutApp.selectedDayIndex : 0);
        daySelect.value = window.WorkoutApp.selectedDayIndex;
        showDay();
    }

    function showDay() {
        const container = document.getElementById("dayContainer");
        container.innerHTML = "";

        const weekData = window.WorkoutApp.programs.find((p) => p.week === window.WorkoutApp.selectedWeek);
        if (!weekData || !weekData.json_data || !Array.isArray(weekData.json_data.days)) {
            container.innerHTML = "<p class='note'>No day data available.</p>";
            return;
        }

        const dayData = weekData.json_data.days[window.WorkoutApp.selectedDayIndex];
        if (!dayData || !Array.isArray(dayData.exercises)) {
            container.innerHTML = "<p class='note'>No exercises available for this day.</p>";
            return;
        }

        syncTrackerUrl(true);

        const mainLiftExercises = getMainLiftExercises(weekData);

        dayData.exercises.forEach((exercise) => {
            const isMainLift = mainLiftExercises.includes(exercise);
            const hideOnMobile = (key) => key === "complete" || (!isMainLift && MAIN_LIFT_ONLY_KEYS.includes(key));

            const card = document.createElement("div");
            // Collapsing only takes effect on the mobile layout (see app.css)
            card.className = "program-card is-collapsed";

            const header = document.createElement("h3");
            header.className = "exercise-title";
            const toggle = document.createElement("button");
            toggle.type = "button";
            toggle.className = "exercise-toggle";
            toggle.setAttribute("aria-expanded", "false");
            const toggleName = document.createElement("span");
            toggleName.className = "exercise-toggle-name";
            toggleName.textContent = exercise.name;
            const toggleProgress = document.createElement("span");
            toggleProgress.className = "exercise-progress";
            toggle.append(toggleName, toggleProgress);
            toggle.onclick = () => setCardCollapsed(card, !card.classList.contains("is-collapsed"));
            header.appendChild(toggle);
            card.appendChild(header);

            const body = document.createElement("div");
            body.className = "exercise-body";
            card.appendChild(body);

            const noteKey = exercise.name.trim();
            const noteWrapper = document.createElement("div");
            noteWrapper.className = "exercise-note-wrapper";
            const noteInput = document.createElement("input");
            noteInput.type = "text";
            noteInput.maxLength = 100;
            noteInput.className = "exercise-note-input";
            noteInput.placeholder = "Setup note (100 chars)";
            noteInput.value = (window.WorkoutApp.exerciseNotes || {})[noteKey] || "";
            noteInput.setAttribute("aria-label", exercise.name + " setup note");
            let noteTimer = null;
            noteInput.addEventListener("input", () => {
                clearTimeout(noteTimer);
                noteTimer = setTimeout(() => saveExerciseNote(noteKey, noteInput.value), 600);
            });
            noteWrapper.appendChild(noteInput);
            body.appendChild(noteWrapper);

            if (!exercise.sets || !exercise.sets.length) {
                const empty = document.createElement("p");
                empty.className = "note";
                empty.textContent = "No set data available.";
                body.appendChild(empty);
                container.appendChild(card);
                return;
            }

            const table = document.createElement("table");
            table.className = "exercise-table";
            const thead = document.createElement("thead");
            const headRow = document.createElement("tr");
            // "complete" is driven by the Done checkbox, not a text column
            const setKeys = Object.keys(exercise.sets[0]).filter((key) => key !== "complete");
            // Older weeks predate the velocity fields; always show them so they can be logged
            ["mean_velocity", "velocity_drop_pct"].forEach((key) => {
                if (!setKeys.includes(key)) setKeys.push(key);
            });

            const setNumberHeader = document.createElement("th");
            setNumberHeader.textContent = "Set";
            headRow.appendChild(setNumberHeader);

            const completeHeader = document.createElement("th");
            completeHeader.textContent = "Done";
            headRow.appendChild(completeHeader);

            setKeys.forEach((key) => {
                const th = document.createElement("th");
                th.textContent = key;
                if (hideOnMobile(key)) th.className = "hide-mobile";
                headRow.appendChild(th);
            });

            const e1rmHeader = document.createElement("th");
            e1rmHeader.textContent = "e1RM";
            e1rmHeader.className = "hide-mobile";
            headRow.appendChild(e1rmHeader);

            thead.appendChild(headRow);
            table.appendChild(thead);

            const tbody = document.createElement("tbody");
            exercise.sets.forEach((setItem, setIndex) => {
                const row = document.createElement("tr");

                const setNumberCell = document.createElement("td");
                setNumberCell.dataset.label = "Set";
                setNumberCell.textContent = String(setIndex + 1);
                const setTotal = document.createElement("span");
                setTotal.className = "set-total";
                setTotal.textContent = " of " + exercise.sets.length;
                setNumberCell.appendChild(setTotal);
                row.appendChild(setNumberCell);

                const completeCell = document.createElement("td");
                completeCell.dataset.label = "Done";
                const completeInput = document.createElement("input");
                completeInput.type = "checkbox";
                completeInput.checked = isSetComplete(setItem);
                completeInput.className = "set-complete-checkbox";
                completeInput.setAttribute("aria-label", exercise.name + " complete set " + (setIndex + 1));
                completeInput.onchange = async (e) => {
                    const wasAllComplete = card.classList.contains("is-all-complete");
                    exercise.sets[setIndex].complete = e.target.checked;
                    updateCompletedRowState(row, exercise.sets[setIndex]);
                    if (!wasAllComplete) advanceIfExerciseDone(card);
                    if (e.target.checked && typeof window.WorkoutApp.restartStopwatch === "function") {
                        window.WorkoutApp.restartStopwatch();
                    }
                    await updateProgramOnServer();
                };
                completeCell.appendChild(completeInput);
                row.appendChild(completeCell);

                // e1RM cell created before key loop so it's in closure scope for onchange handlers
                const e1rmCell = document.createElement("td");
                e1rmCell.dataset.label = "e1RM";
                e1rmCell.className = "e1rm-cell hide-mobile";

                function refreshE1rm() {
                    const cur = exercise.sets[setIndex];
                    const val = calcE1RM(
                        cur.actual_weight || cur.prescribed_weight || "",
                        cur.reps || cur.target_reps || "",
                        cur.RPE || ""
                    );
                    e1rmCell.textContent = val !== null ? Math.round(val) : "—";
                }
                refreshE1rm();

                setKeys.forEach((key) => {
                    const cell = document.createElement("td");
                    cell.dataset.label = key;
                    if (hideOnMobile(key)) cell.className = "hide-mobile";
                    const input = document.createElement("input");
                    input.value = setItem[key] || "";
                    if (key === "mean_velocity") input.placeholder = "m/s";
                    if (key === "velocity_drop_pct") input.placeholder = "%";
                    input.setAttribute("aria-label", exercise.name + " " + key + " set " + (setIndex + 1));
                    input.onchange = async (e) => {
                        const wasAllComplete = card.classList.contains("is-all-complete");
                        exercise.sets[setIndex][key] = e.target.value;
                        // Logging reps clears a manual override so completion follows the reps again
                        if (key === "reps") delete exercise.sets[setIndex].complete;
                        updateCompletedRowState(row, exercise.sets[setIndex]);
                        if (!wasAllComplete) advanceIfExerciseDone(card);
                        refreshE1rm();
                        await updateProgramOnServer();
                    };
                    cell.appendChild(input);
                    row.appendChild(cell);
                });

                row.appendChild(e1rmCell);
                updateCompletedRowState(row, setItem);
                tbody.appendChild(row);
            });

            table.appendChild(tbody);
            body.appendChild(table);
            refreshExerciseProgress(card);
            container.appendChild(card);
        });

        const firstOpen = container.querySelector(".program-card:not(.is-all-complete)");
        if (firstOpen) setCardCollapsed(firstOpen, false);
    }

    async function updateProgramOnServer() {
        const weekData = window.WorkoutApp.programs.find((p) => p.week === window.WorkoutApp.selectedWeek);
        if (!weekData) return;
        await fetch("/update-program/" + weekData.id, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(weekData.json_data),
        });
    }

    async function deleteSelectedWeek() {
        const weekData = window.WorkoutApp.programs.find((p) => p.week === window.WorkoutApp.selectedWeek);
        if (!weekData) {
            setTrackerStatus("No week selected.");
            return;
        }

        const confirmed = window.confirm("Move Week " + weekData.week + " to trash? You can restore it from the Deleted Weeks section.");
        if (!confirmed) return;

        setTrackerStatus("Deleting week " + weekData.week + "...");
        try {
            const res = await fetch("/programs/" + weekData.id, {method: "DELETE"});
            if (!res.ok) {
                const err = await res.json().catch(() => ({detail: "Delete failed"}));
                setTrackerStatus("Delete failed: " + (err.detail || "Unknown error"));
                return;
            }
            await loadPrograms();
            setTrackerStatus(
                window.WorkoutApp.selectedWeek === null
                    ? "Week " + weekData.week + " deleted. No programs remain."
                    : "Week " + weekData.week + " deleted."
            );
            renderDeletedWeeks();
        } catch {
            setTrackerStatus("Delete failed: network error.");
        }
    }

    async function renderDeletedWeeks() {
        const container = document.getElementById("deletedWeeksContainer");
        if (!container) return;

        try {
            const res = await fetch("/programs/?include_deleted=true");
            const all = await res.json();
            const deleted = all.filter((p) => p.deleted);

            if (!deleted.length) {
                container.innerHTML = "<p class='note'>No deleted weeks.</p>";
                return;
            }

            container.innerHTML = "";
            deleted.forEach((program) => {
                const row = document.createElement("div");
                row.className = "deleted-week-row";

                const label = document.createElement("span");
                label.textContent = "Week " + program.week;
                row.appendChild(label);

                const restoreBtn = document.createElement("button");
                restoreBtn.type = "button";
                restoreBtn.className = "btn-restore";
                restoreBtn.textContent = "Restore";
                restoreBtn.onclick = async () => {
                    await fetch("/programs/" + program.id + "/restore", {method: "POST"});
                    await loadPrograms();
                    renderDeletedWeeks();
                    setTrackerStatus("Week " + program.week + " restored.");
                };
                row.appendChild(restoreBtn);

                const removeBtn = document.createElement("button");
                removeBtn.type = "button";
                removeBtn.className = "btn-remove-permanently";
                removeBtn.textContent = "Remove permanently";
                removeBtn.onclick = async () => {
                    const confirmed = window.confirm(
                        "Permanently remove Week " + program.week + "? This cannot be undone."
                    );
                    if (!confirmed) return;

                    try {
                        const removeRes = await fetch("/programs/" + program.id + "/permanent", {
                            method: "DELETE",
                        });
                        if (!removeRes.ok) {
                            const err = await removeRes.json().catch(() => ({detail: "Remove failed"}));
                            setTrackerStatus("Could not permanently remove week: " + (err.detail || "Unknown error"));
                            return;
                        }
                        renderDeletedWeeks();
                        setTrackerStatus("Week " + program.week + " permanently removed.");
                    } catch {
                        setTrackerStatus("Could not permanently remove week: network error.");
                    }
                };
                row.appendChild(removeBtn);
                container.appendChild(row);
            });
        } catch {
            container.innerHTML = "<p class='note'>Could not load deleted weeks.</p>";
        }
    }

    function initDeletedWeeksToggle() {
        const toggleBtn = document.getElementById("showDeletedBtn");
        const panel = document.getElementById("deletedWeeksPanel");
        if (!toggleBtn || !panel) return;

        toggleBtn.addEventListener("click", () => {
            const isOpen = panel.style.display !== "none";
            panel.style.display = isOpen ? "none" : "block";
            toggleBtn.textContent = isOpen ? "Show Deleted Weeks" : "Hide Deleted Weeks";
            if (!isOpen) renderDeletedWeeks();
        });
    }

    function initTracker() {
        document.getElementById("weekSelect").addEventListener("change", (e) => {
            window.WorkoutApp.selectedWeek = parseInt(e.target.value, 10);
            window.WorkoutApp.selectedDayIndex = null;
            populateDays();
            syncTrackerUrl(false);
        });

        document.getElementById("daySelect").addEventListener("change", (e) => {
            window.WorkoutApp.selectedDayIndex = parseInt(e.target.value, 10);
            showDay();
            syncTrackerUrl(false);
        });

        const weekFilter = document.getElementById("weekFilter");
        if (weekFilter) {
            weekFilter.addEventListener("input", filterWeekSelect);
        }

        document.getElementById("deleteWeekBtn").addEventListener("click", deleteSelectedWeek);
        initDeletedWeeksToggle();
    }

    function applyTrackerStateFromUrl() {
        if (window.location.pathname !== "/") return;

        const trackerPage = document.getElementById("trackerPage");
        if (!trackerPage || !trackerPage.classList.contains("active")) return;
        if (!window.WorkoutApp.programs.length) return;

        const params = getTrackerParamsFromUrl();
        const matchingWeek = window.WorkoutApp.programs.find((p) => p.week === params.week);
        if (!matchingWeek) return;

        window.WorkoutApp.selectedWeek = matchingWeek.week;
        document.getElementById("weekSelect").value = String(matchingWeek.week);
        window.WorkoutApp.selectedDayIndex = params.day;
        populateDays();
    }

    window.WorkoutApp.applyTrackerStateFromUrl = applyTrackerStateFromUrl;
    window.WorkoutApp.initTracker = initTracker;
    window.WorkoutApp.loadPrograms = loadPrograms;
})();
