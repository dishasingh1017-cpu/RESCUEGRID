# RescueGrid Live Judge Demo Script

Follow these exact steps to demonstrate the complete end-to-end disaster relief workflow, safety invariants, and unfulfilled-P1 alert behavior.

## Preparation
Start the application via `./run.sh` (or `npm run dev`), then open `http://localhost:3000`.
If running repeatedly, click **Reset Demo** in the toolbar (or run `curl -X POST http://localhost:3000/api/demo/reset`) to restore the clean initial fleet (`3` available boats, `1` maintenance boat, `2` available tankers, `1` pre-dispatched tanker, `3` available medical teams).

---

## Step 1: Ingest the 40 Synthetic Multimodal Reports
- Click **Load 40 Demo Reports** in the workspace toolbar (or click **Replay Reports Live** to stream them one-by-one).
- Observe the **Priority Incident Queue** on the left: P1 life-threat incidents are pinned at the top in crimson, with explicit flags (`COUNT_UNKNOWN`, `LOCATION_UNCLEAR`, `DUPLICATE_PENDING`).
- Click `rep_004` (flooded road photo) or `rep_008` (voice recording at Government High School, Ward 5) in the queue to inspect the embedded photo/audio player, transcript, verbatim evidence quotes, and deterministic priority breakdown.
- Notice the **Unlocated Incidents Tray** below the Leaflet map holding the 7 unclear-location reports (`"near the old bridge"`, `"my house"`, uncaptioned photo) — no guessed pins are plotted on the map.

## Step 2: Review & Confirm Duplicate Rooftop Reports
- Click **Duplicates** in the top navigation bar.
- Review the pending Ward 12 rooftop family candidates (`rep_001`, `rep_006` misspelt `"Wrad 12"`, `rep_014`) side-by-side, along with rule/semantic scores and match reasons.
- Notice the Ward 3 vs Ward 14 false-positive trap is **not** merged.
- Click **Confirm Merge** on the Ward 12 rooftop duplicate candidates. Return to **Operations** and observe the merged incident's corroboration bonus (`+10` for 3 independent sources) in the Priority Breakdown.

## Step 3: Run Deterministic Resource Matching
- Click **Match Resources** in the top-right header.
- All `3` available boats (`boat_01`, `boat_02`, `boat_03`) are recommended (`STATUS = RECOMMENDED`) for the highest-priority located boat-rescue P1 incidents. Notice `boat_04` (`MAINTENANCE`) is **never** assigned, and unlocated incidents remain held until verified.

## Step 4: Approve & Dispatch Until All Available Boats Are Assigned
- Select each of the 3 P1 incidents that received a boat recommendation, inspect the dispatch rationale, assumptions/caveats, and click **Approve & Dispatch**.
- Confirm in the **Resources** tab that all 3 operational boats are now `DISPATCHED` and `boat_04` remains `MAINTENANCE` (`0 of 4 boats available`).

## Step 5: Inject a New Life-Threatening Rooftop Rescue Report
- Click **Inject New Report** in the workspace toolbar.
- Click **Preset: Rooftop P1 Rescue** (Ward 16 Polytechnic road, 4 residents including 2 children trapped on rooftop, water rising) and submit **Ingest Report**.

## Step 6: Verify Immediate Red Unfulfilled-P1 Alert
- Immediately verify:
  1. The new incident is ranked **P1-CRITICAL** (`life_threat = true`).
  2. The **Global Red Alert Strip** at the very top of the console highlights `UNFULFILLED_NEED (0 of 4 boats available)`.
  3. **No boat is assigned** (`boat_04` in `MAINTENANCE` is untouched) and the incident is **not silently queued**.
  4. A **Coordinator Preemption Suggestion** card appears inside the incident detail if any lower-priority boat assignment can be released with explicit approval.

## Step 7: Situation Summary, Shift Handover & Field Team Audio Briefing
- Click **Summary** in the top navigation bar, then click **Generate Shift Handover** and **Audio Briefing** to inspect live tier counts, bottlenecks, and the summary narrative.
- Click **Field View** in the top navigation bar (or visit `/field`) to open the mobile-friendly field team terminal. Select `Rescue Boat Alpha-1` (or any dispatched unit) to view its coordinator-approved assignment, coordinates, hazards, radio briefing script, and audio briefing player.
