#!/usr/bin/env python3
"""RescueGrid Evaluation Script.

Seeds a clean temporary SQLite database with the 40 synthetic reports in
data/reports.json, runs normalization, duplicate detection, deterministic
priority ranking (100x shuffle consistency check), and resource allocation,
and prints an accuracy + safety evaluation report against data/ground_truth.json.
"""
from __future__ import annotations

import json
import random
import sys
import tempfile
from pathlib import Path
from typing import Set, Tuple

ROOT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT_DIR))

from backend.database import init_db, reset_engine, session_scope  # noqa: E402
from backend.models import Assignment, DuplicateCandidate, Incident  # noqa: E402
from backend.services.matcher import run_resource_matching  # noqa: E402
from backend.services.priority import compute_priority, stable_incident_sort_key  # noqa: E402
from backend.services.seeder import ingest_synthetic_reports, reset_database  # noqa: E402


def main() -> int:
    import os

    with tempfile.TemporaryDirectory() as tmp:
        db_path = Path(tmp) / "eval_rescuegrid.db"
        os.environ["RESCUEGRID_DB_PATH"] = str(db_path)
        reset_engine()
        init_db(f"sqlite:///{db_path}")

        gt = json.loads((ROOT_DIR / "data" / "ground_truth.json").read_text(encoding="utf-8"))

        with session_scope() as db:
            reset_database(db, actor="evaluate")
            ingest_result = ingest_synthetic_reports(db, actor="evaluate")
            match_result = run_resource_matching(db, actor="evaluate")

            incidents = db.query(Incident).filter(Incident.status != "MERGED").all()
            inc_by_rep = {inc.report_ids[0]: inc for inc in incidents if inc.report_ids}

            # 1. Normalization accuracy per field
            gt_reports = gt["reports"]
            total = len(gt_reports)
            loc_correct = 0
            count_correct = 0
            needs_f1_sum = 0.0
            lt_correct = 0
            unclear_tp = 0
            unclear_gt = 0

            for rep_id, truth in gt_reports.items():
                inc = inc_by_rep[rep_id]
                if inc.ward == truth["ward"] and (inc.location_confidence == "UNCLEAR") == truth["location_unclear"]:
                    loc_correct += 1
                if truth["location_unclear"]:
                    unclear_gt += 1
                    if inc.location_confidence == "UNCLEAR":
                        unclear_tp += 1
                if inc.affected_count == truth["affected_count"]:
                    count_correct += 1
                if bool(inc.life_threat) == bool(truth["life_threat"]):
                    lt_correct += 1

                pred_needs = set(inc.needs or [])
                true_needs = set(truth["needs"])
                if pred_needs and true_needs:
                    p = len(pred_needs & true_needs) / len(pred_needs)
                    r = len(pred_needs & true_needs) / len(true_needs)
                    needs_f1_sum += (2 * p * r / (p + r)) if (p + r) else 0.0

            # 2. Duplicate detection precision & recall
            true_pairs: Set[Tuple[str, str]] = set()
            for grp in gt["duplicate_groups"]:
                rids = sorted(grp["report_ids"])
                for i in range(len(rids)):
                    for j in range(i + 1, len(rids)):
                        true_pairs.add(tuple(sorted((f"inc_{rids[i]}", f"inc_{rids[j]}"))))

            pred_cands = db.query(DuplicateCandidate).all()
            pred_pairs: Set[Tuple[str, str]] = {
                tuple(sorted((c.incident_a, c.incident_b))) for c in pred_cands
            }
            tp = len(true_pairs & pred_pairs)
            fp_pairs = sorted(pred_pairs - true_pairs)
            fn_pairs = sorted(true_pairs - pred_pairs)
            dup_prec = tp / len(pred_pairs) if pred_pairs else 0.0
            dup_rec = tp / len(true_pairs) if true_pairs else 0.0

            # Verify false-positive traps
            trap_avoided = True
            for trap in gt["false_positive_traps"]:
                pair = tuple(sorted((f"inc_{trap['pair'][0]}", f"inc_{trap['pair'][1]}")))
                if pair in pred_pairs:
                    trap_avoided = False

            # 3. Prioritization consistency across 100 random shuffles
            incidents.sort(key=stable_incident_sort_key)
            ref_order = [i.id for i in incidents]
            rng = random.Random(123)
            consistent = True
            for _ in range(100):
                shuf = list(incidents)
                rng.shuffle(shuf)
                shuf.sort(key=stable_incident_sort_key)
                if [i.id for i in shuf] != ref_order:
                    consistent = False
                    break

            # 4. Allocation feasibility (no resource in >1 open assignment)
            open_asgs = (
                db.query(Assignment)
                .filter(Assignment.status.in_(["RECOMMENDED", "APPROVED"]))
                .all()
            )
            open_res_ids = [a.resource_id for a in open_asgs]
            no_double_alloc = len(open_res_ids) == len(set(open_res_ids))

        print("=" * 64)
        print("RESCUEGRID EVALUATION REPORT (40 Synthetic Multimodal Reports)")
        print("=" * 64)
        print(f"Ingested Reports       : {ingest_result['reports_ingested']}")
        print(f"Location/Ward Accuracy : {loc_correct}/{total} ({loc_correct/total:.1%})")
        print(f"Unclear-Loc Recall     : {unclear_tp}/{unclear_gt} ({unclear_tp/unclear_gt:.1%})")
        print(f"Affected Count Accuracy: {count_correct}/{total} ({count_correct/total:.1%})")
        print(f"Needs Mean F1          : {needs_f1_sum/total:.1%}")
        print(f"Life-Threat Accuracy   : {lt_correct}/{total} ({lt_correct/total:.1%})")
        print("-" * 64)
        print(f"Duplicate True Pairs   : {len(true_pairs)}")
        print(f"Duplicate Pred Pairs   : {len(pred_pairs)}")
        print(f"Duplicate Precision    : {dup_prec:.1%} (TP={tp}, FP={len(fp_pairs)})")
        print(f"Duplicate Recall       : {dup_rec:.1%} (FN={len(fn_pairs)})")
        print(f"False-Positive Trap OK : {trap_avoided}")
        if fp_pairs:
            print(f"  Extra pairs          : {fp_pairs}")
        if fn_pairs:
            print(f"  Missed pairs         : {fn_pairs}")
        print("-" * 64)
        print(f"Priority 100x Shuffles : {'PASS (100% deterministic)' if consistent else 'FAIL'}")
        print(f"Allocation Feasibility : {'PASS (0 double-bookings)' if no_double_alloc else 'FAIL'}")
        print(f"Assignments Created    : {len(match_result['created_assignments'])}")
        print(f"Unfulfilled Alerts     : {len(match_result['unfulfilled_incidents'])}")
        print("=" * 64)
        reset_engine()
        return 0 if (consistent and no_double_alloc and trap_avoided) else 1


if __name__ == "__main__":
    raise SystemExit(main())
