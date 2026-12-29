(function () {
    let saveTimer = null;

    function cloneTemplate() {
        return JSON.parse(JSON.stringify(window.WeeklyCheckInTemplate));
    }

    function setStatus(text) {
        document.getElementById("checkInStatus").textContent = text;
    }

    function updateTextarea() {
        document.getElementById("checkInTextarea").value = JSON.stringify(window.WorkoutApp.checkInData, null, 2);
    }

    function syncMissingState(input) {
        input.classList.toggle("is-missing", !String(input.value || "").trim());
    }

    function getSelectedProgram() {
        return window.WorkoutApp.programs.find((p) => p.week === window.WorkoutApp.selectedCheckInWeek) || null;
    }

    function getFirstPresentValue(obj, keys) {
        if (!obj) return "";
        for (const key of keys) {
            if (obj[key] !== undefined && obj[key] !== null && obj[key] !== "") {
                return String(obj[key]);
            }
        }
        return "";
    }

    function buildCheckInFromProgram(program) {
        const data = cloneTemplate();
        if (!program || !program.json_data) return data;

        const weeklyNotes = program.json_data.weekly_notes || {};
        data.week_number = String(program.week || "");
        data.bodyweight = getFirstPresentValue(weeklyNotes, ["bodyweight"]);
        data.sleep_avg_hours = getFirstPresentValue(weeklyNotes, ["sleep_avg_hours"]);
        data.notes = getFirstPresentValue(weeklyNotes, ["general_notes", "recovery_notes", "pain_tightness_notes"]);
        return data;
    }

    async function loadCheckInForWeek(week) {
        try {
            const res = await fetch("/check-ins/" + week);
            if (res.ok) {
                const saved = await res.json();
                return saved.json_data || null;
            }
        } catch {
            // fall through
        }
        return null;
    }

    function scheduleSave() {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(persistCheckIn, 1200);
    }

    async function persistCheckIn() {
        if (!window.WorkoutApp.checkInData) return;
        try {
            const res = await fetch("/check-ins/", {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify(window.WorkoutApp.checkInData),
            });
            if (res.ok) {
                setStatus("Check-in saved.");
            } else {
                setStatus("Save failed.");
            }
        } catch {
            setStatus("Save failed: network error.");
        }
    }

    async function loadAndRenderCheckIn(week) {
        // Older check-ins may still carry main_lifts; it's kept as saved but no longer shown
        const saved = await loadCheckInForWeek(week);
        if (saved) {
            window.WorkoutApp.checkInData = saved;
            renderCheckInForm();
            setStatus("Saved check-in loaded for week " + week + ".");
        } else {
            window.WorkoutApp.checkInData = buildCheckInFromProgram(getSelectedProgram());
            renderCheckInForm();
            setStatus("Check-in built from program week " + week + ".");
        }
    }

    function populateWeekSelector() {
        const weekSelect = document.getElementById("checkInWeekSelect");
        if (!weekSelect) return;

        weekSelect.innerHTML = "";

        if (!window.WorkoutApp.programs.length) {
            const option = document.createElement("option");
            option.value = "";
            option.textContent = "No saved programs";
            weekSelect.appendChild(option);
            window.WorkoutApp.selectedCheckInWeek = null;
            window.WorkoutApp.checkInData = cloneTemplate();
            renderCheckInForm();
            setStatus("Upload a program to build a weekly check-in.");
            return;
        }

        window.WorkoutApp.programs.forEach((program) => {
            const option = document.createElement("option");
            option.value = program.week;
            option.textContent = "Week " + program.week;
            weekSelect.appendChild(option);
        });

        if (!window.WorkoutApp.selectedCheckInWeek || !getSelectedProgram()) {
            window.WorkoutApp.selectedCheckInWeek = window.WorkoutApp.programs[0].week;
        }

        weekSelect.value = window.WorkoutApp.selectedCheckInWeek;
        loadAndRenderCheckIn(window.WorkoutApp.selectedCheckInWeek);
    }

    function createField(labelText, value, onInput, isTextarea) {
        const wrapper = document.createElement("div");
        wrapper.className = "checkin-field";

        const label = document.createElement("label");
        label.textContent = labelText.replaceAll("_", " ");
        wrapper.appendChild(label);

        const input = document.createElement(isTextarea ? "textarea" : "input");
        if (!isTextarea) input.type = "text";
        input.value = value || "";
        syncMissingState(input);

        input.addEventListener("input", (event) => {
            onInput(event.target.value);
            syncMissingState(event.target);
            updateTextarea();
            setStatus("Check-in updated.");
            scheduleSave();
        });

        wrapper.appendChild(input);
        return wrapper;
    }

    function createCard(title) {
        const card = document.createElement("section");
        card.className = "checkin-card";
        const heading = document.createElement("h2");
        heading.textContent = title;
        card.appendChild(heading);
        return card;
    }

    function renderGeneralInfo(container) {
        const card = createCard("General");
        const fields = document.createElement("div");
        fields.className = "checkin-fields";

        fields.appendChild(createField("week_number", window.WorkoutApp.checkInData.week_number, (v) => { window.WorkoutApp.checkInData.week_number = v; }));
        fields.appendChild(createField("date", window.WorkoutApp.checkInData.date, (v) => { window.WorkoutApp.checkInData.date = v; }));
        fields.appendChild(createField("bodyweight", window.WorkoutApp.checkInData.bodyweight, (v) => { window.WorkoutApp.checkInData.bodyweight = v; }));
        fields.appendChild(createField("sleep_avg_hours", window.WorkoutApp.checkInData.sleep_avg_hours, (v) => { window.WorkoutApp.checkInData.sleep_avg_hours = v; }));

        card.appendChild(fields);
        container.appendChild(card);
    }

    function renderNotes(container) {
        const card = createCard("Notes");
        card.appendChild(createField("notes", window.WorkoutApp.checkInData.notes, (v) => { window.WorkoutApp.checkInData.notes = v; }, true));
        container.appendChild(card);
    }

    function renderCheckInForm() {
        const container = document.getElementById("checkInForm");
        container.innerHTML = "";
        renderGeneralInfo(container);
        renderNotes(container);
        updateTextarea();
    }

    async function copyCheckIn() {
        const textarea = document.getElementById("checkInTextarea");
        updateTextarea();
        try {
            await navigator.clipboard.writeText(textarea.value);
            setStatus("Check-in JSON copied.");
        } catch {
            textarea.focus();
            textarea.select();
            setStatus("Clipboard unavailable. JSON selected for manual copy.");
        }
    }

    function resetCheckIn() {
        window.WorkoutApp.checkInData = buildCheckInFromProgram(getSelectedProgram());
        renderCheckInForm();
        setStatus("Check-in reset from the selected program week.");
        scheduleSave();
    }

    function refreshCheckIn() {
        if (window.WorkoutApp.selectedCheckInWeek !== null) {
            loadAndRenderCheckIn(window.WorkoutApp.selectedCheckInWeek);
        }
    }

    function initCheckIn() {
        window.WorkoutApp.checkInData = cloneTemplate();
        document.getElementById("copyCheckInBtn").addEventListener("click", copyCheckIn);
        document.getElementById("resetCheckInBtn").addEventListener("click", resetCheckIn);
        document.getElementById("checkInWeekSelect").addEventListener("change", (event) => {
            window.WorkoutApp.selectedCheckInWeek = parseInt(event.target.value, 10);
            loadAndRenderCheckIn(window.WorkoutApp.selectedCheckInWeek);
        });
        populateWeekSelector();
    }

    window.WorkoutApp.onProgramsLoaded = populateWeekSelector;
    window.WorkoutApp.refreshCheckIn = refreshCheckIn;
    window.WorkoutApp.initCheckIn = initCheckIn;
})();
