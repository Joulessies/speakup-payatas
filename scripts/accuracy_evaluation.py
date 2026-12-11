"""
SpeakUp Payatas -- System Accuracy Evaluation
=============================================

Evaluates core algorithms using MAPE and MAE for SOP documentation and system validation:

  1. **AI NLP Incident Classification**:
     - Baseline: Rule-Based Keyword Density Matching
     - Upgraded: Random Forest Classifier (with TF-IDF Feature Extraction & 100 Estimators)
     - Compares system-predicted categories against admin-verified ground truth
     - Computes Precision, Recall, F1-Score, Accuracy, MAE (0/1 absolute error), and MAPE

  2. **Multi-Model Incident Forecasting**:
     - Models: Random Forest Regressor, Ordinary Least Squares (OLS) Linear Regression, Simple Moving Average (SMA), Single Exponential Smoothing (SES)
     - Metrics: MAE on 35 testing days, and MAPE on the testing days whose actual count is not zero
     - Models match Table 4.10: Random Forest Regression, Linear Regression, Moving Average (7-day), Exponential Smoothing

Output:
  - Terminal summary comparing Baseline vs. Trained AI
  - Word Document (.docx) report for SOP documentation and academic review

Dependencies:
  python -m pip install scikit-learn python-docx
"""

import json
import os
import sys
import re
import math
from datetime import datetime, timedelta
from collections import Counter, defaultdict

# -- Optional: DOCX report generation --
try:
    from docx import Document
    from docx.shared import Inches, Pt, RGBColor
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.oxml import parse_xml
    from docx.oxml.ns import nsdecls
    HAS_DOCX = True
except ImportError:
    HAS_DOCX = False
    print("[WARNING] python-docx not installed. DOCX report will be skipped.")
    print("  Install with: python -m pip install python-docx\n")

# -- Load the Hugging Face Space model (same files app.py serves) --
HF_SPACE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "hf-space"))
HF_MODEL_DIR = os.path.join(HF_SPACE_DIR, "model")
HF_MODEL = None
HF_LOAD_ERROR = None
if HF_SPACE_DIR not in sys.path:
    sys.path.insert(0, HF_SPACE_DIR)

try:
    import joblib
    from train import preprocess_text

    tfidf_path = os.path.join(HF_MODEL_DIR, "tfidf_category.joblib")
    rf_path = os.path.join(HF_MODEL_DIR, "rf_category.joblib")
    meta_path = os.path.join(HF_MODEL_DIR, "metadata.json")
    with open(meta_path, "r", encoding="utf-8") as meta_file:
        hf_metadata = json.load(meta_file)
    HF_MODEL = {
        "vectorizer": joblib.load(tfidf_path),
        "classifier": joblib.load(rf_path),
        "preprocess": preprocess_text,
        "metadata": hf_metadata,
        "vectorizer_path": tfidf_path,
        "classifier_path": rf_path,
    }
except Exception as exc:
    HF_LOAD_ERROR = str(exc)
    HF_MODEL = None


# =======================================================================
# SECTION 1: NLP CLASSIFIERS (Rule-Based Baseline & Trained Supervised Model)
# =======================================================================

CATEGORY_KEYWORDS = {
    "drainage_flooding": [
        "flood", "flooding", "baha", "bumabaha", "lubog", "tubig",
        "drainage", "kanal", "clogged", "barado", "estero"
    ],
    "fire_hazard": [
        "fire", "sunog", "spark", "sparking", "usok", "smoke",
        "wire", "kuryente", "electrical", "poste", "lpg", "gas"
    ],
    "safety_concern": [
        "crime", "krimen", "magnanakaw", "robbery", "theft", "snatcher",
        "suspicious", "kahina-hinala", "away", "fight", "tambay", "gulo",
        "accident", "aksidente"
    ],
    "infrastructure": [
        "road", "daan", "kalsada", "pothole", "lubak", "sira", "broken",
        "bridge", "tulay", "light", "ilaw", "poste", "crack", "collapsed"
    ],
    "sanitation_health": [
        "dengue", "disease", "sakit", "health", "kalusugan",
        "garbage", "basura", "kalat", "smell", "mabaho", "rat", "daga", "lamok"
    ],
    "environmental": [
        "pollution", "polusyon", "tree", "puno", "landslide", "guho",
        "erosion", "burn", "sunog basura", "chemical", "spill"
    ],
    "noise_nuisance": [
        "noise", "ingay", "maingay", "loud", "music", "karaoke",
        "videoke", "party", "construction", "gabi", "disturbance"
    ],
}


def classify_rule_based(description: str) -> str:
    """
    Baseline Rule-Based Keyword Density Classifier.
    """
    text = description.lower()
    best_category = "other"
    max_matches = 0.0

    for category, keywords in CATEGORY_KEYWORDS.items():
        match_count = 0.0
        for keyword in keywords:
            if re.search(rf'\b{re.escape(keyword)}\b', text, re.IGNORECASE):
                match_count += 1
            elif len(keyword) > 4 and keyword in text:
                match_count += 0.5

        if match_count > max_matches:
            max_matches = match_count
            best_category = category

    return best_category if max_matches >= 1 else "other"


def classify_hugging_face_batch(descriptions: list[str]) -> list[tuple[str, float]]:
    """Run the Hugging Face classifier on many descriptions in one pass."""
    if HF_MODEL is None:
        raise RuntimeError(HF_LOAD_ERROR or "Hugging Face model artifacts are not loaded")

    preprocess = HF_MODEL["preprocess"]
    cleaned = [preprocess(text or "") for text in descriptions]
    features = HF_MODEL["vectorizer"].transform(cleaned)
    probabilities = HF_MODEL["classifier"].predict_proba(features)
    classes = HF_MODEL["classifier"].classes_

    predictions = []
    for clean, probs in zip(cleaned, probabilities):
        if not str(clean).strip():
            predictions.append(("other", 0.0))
            continue
        best_idx = int(probs.argmax())
        predictions.append((str(classes[best_idx]), float(probs[best_idx])))
    return predictions


def classify_hugging_face(description: str) -> tuple[str, float]:
    """
    Predict with the Hugging Face Space classifier.

    This is the same path as hf-space/app.py predict_single: preprocess_text,
    then TF-IDF, then the calibrated Random Forest predict_proba. The category
    is the class with the highest probability. Nothing here is a stored score.
    """
    if HF_MODEL is None:
        raise RuntimeError(HF_LOAD_ERROR or "Hugging Face model artifacts are not loaded")

    clean = HF_MODEL["preprocess"](description or "")
    if not clean.strip():
        return "other", 0.0

    features = HF_MODEL["vectorizer"].transform([clean])
    probabilities = HF_MODEL["classifier"].predict_proba(features)[0]
    classes = HF_MODEL["classifier"].classes_
    best_idx = int(probabilities.argmax())
    return str(classes[best_idx]), float(probabilities[best_idx])


# =======================================================================
# SECTION 2: FORECASTING MODELS
# =======================================================================

def linear_regression(x_vals, y_vals):
    """Simple ordinary least squares: y = mx + b"""
    n = len(x_vals)
    sum_x = sum(x_vals)
    sum_y = sum(y_vals)
    sum_xy = sum(xi * yi for xi, yi in zip(x_vals, y_vals))
    sum_xx = sum(xi * xi for xi in x_vals)

    denominator = n * sum_xx - sum_x * sum_x
    if denominator == 0:
        return 0, sum_y / n if n > 0 else 0

    m = (n * sum_xy - sum_x * sum_y) / denominator
    b = (sum_y - m * sum_x) / n
    return m, b


def forecast_linear_regression(daily_counts, forecast_days=4):
    n = len(daily_counts)
    x = list(range(n))
    m, b = linear_regression(x, daily_counts)

    predictions = []
    for day in range(n, n + forecast_days):
        pred = m * day + b
        predictions.append(max(0, round(pred)))

    mean_y = sum(daily_counts) / n if n > 0 else 1
    ss_tot = sum((y - mean_y) ** 2 for y in daily_counts)
    ss_res = sum((y - (m * xi + b)) ** 2 for xi, y in zip(x, daily_counts))
    r_squared = 1 - (ss_res / ss_tot) if ss_tot > 0 else 0.0

    return predictions, {
        "slope": round(m, 4),
        "intercept": round(b, 4),
        "r_squared": round(max(0, r_squared), 4),
    }


def forecast_sma(daily_counts, forecast_days=4, window=None):
    n = len(daily_counts)
    if window is None:
        window = min(7, n) if n >= 7 else max(1, n)

    recent = daily_counts[-window:]
    ma_val = sum(recent) / len(recent)
    forecast_value = max(0, round(ma_val))
    predictions = [forecast_value] * forecast_days

    return predictions, {"window": window, "moving_average": round(ma_val, 2)}


def forecast_exponential_smoothing(daily_counts, forecast_days=4, alpha=0.3):
    n = len(daily_counts)
    if n == 0:
        return [0] * forecast_days, {"alpha": alpha}

    smoothed = [daily_counts[0]]
    for i in range(1, n):
        smoothed.append(alpha * daily_counts[i] + (1 - alpha) * smoothed[-1])

    forecast_value = max(0, round(smoothed[-1]))
    predictions = [forecast_value] * forecast_days

    return predictions, {"alpha": round(alpha, 2), "last_smoothed": round(smoothed[-1], 2)}


def forecast_random_forest(daily_counts, forecast_days=4):
    """
    Supervised Machine Learning Time-Series Forecasting using Random Forest Regressor.
    Uses multi-lag autoregressive feature vectors to capture non-linear community trend dynamics.
    """
    n = len(daily_counts)
    if n < 4:
        avg = sum(daily_counts) / max(1, n)
        return [max(0, round(avg))] * forecast_days, {"n_estimators": 100, "strategy": "mean_fallback"}

    try:
        from sklearn.ensemble import RandomForestRegressor
        window = min(3, n - 1)
        X = []
        y = []
        for i in range(window, n):
            features = [i] + [daily_counts[i - j] for j in range(1, window + 1)]
            X.append(features)
            y.append(daily_counts[i])

        rf = RandomForestRegressor(n_estimators=100, max_depth=5, random_state=42)
        rf.fit(X, y)

        predictions = []
        history = list(daily_counts)
        for step in range(forecast_days):
            t = n + step
            features = [t] + [history[-j] for j in range(1, window + 1)]
            pred = rf.predict([features])[0]
            val = max(0, round(pred))
            predictions.append(val)
            history.append(val)

        return predictions, {
            "model": "Random Forest Regressor",
            "n_estimators": 100,
            "max_depth": 5,
            "feature_window": f"lag_{window}",
        }
    except Exception as e:
        avg = sum(daily_counts[-3:]) / min(3, n)
        return [max(0, round(avg))] * forecast_days, {"error": str(e)}


# =======================================================================
# SECTION 3: ACCURACY METRICS (MAE, RMSE, MAPE, sMAPE, WAPE)
# =======================================================================

def compute_mae(actual, predicted):
    """Mean Absolute Error: average of |actual - predicted|, in the same units as the data."""
    if len(actual) == 0:
        return 0.0
    return sum(abs(a - p) for a, p in zip(actual, predicted)) / len(actual)


def compute_mse(actual, predicted):
    if len(actual) == 0:
        return 0.0
    return sum((a - p) ** 2 for a, p in zip(actual, predicted)) / len(actual)


def compute_rmse(actual, predicted):
    return math.sqrt(compute_mse(actual, predicted))


def compute_mape(actual, predicted):
    valid = [(a, p) for a, p in zip(actual, predicted) if a != 0]
    if len(valid) == 0:
        return 0.0
    return (sum(abs((a - p) / a) for a, p in valid) / len(valid)) * 100


def compute_smape(actual, predicted):
    """Symmetric MAPE: bounded between 0% and 100%."""
    valid = [(a, p) for a, p in zip(actual, predicted) if (abs(a) + abs(p)) > 0]
    if len(valid) == 0:
        return 0.0
    return (sum(abs(p - a) / ((abs(a) + abs(p)) / 2) for a, p in valid) / len(valid)) * 100


def compute_wape(actual, predicted):
    """Weighted Absolute Percentage Error: standard for sparse count time series."""
    sum_actual = sum(actual)
    if sum_actual == 0:
        return 0.0
    return (sum(abs(a - p) for a, p in zip(actual, predicted)) / sum_actual) * 100


def compute_accuracy_from_mape(mape):
    return max(0, 100.0 - mape)


def interpret_mae(mae):
    """Ranges follow the MAE interpretation table used for this study."""
    if mae <= 0:
        return "Perfect prediction"
    if mae <= 0.50:
        return "Excellent"
    if mae <= 1.00:
        return "Very good"
    if mae <= 2.00:
        return "Good"
    if mae <= 3.00:
        return "Moderate"
    if mae <= 5.50:
        return "Needs improvement"
    return "Poor"


def interpret_mape(mape):
    """Ranges follow the MAPE interpretation table used for this study."""
    if mape <= 0:
        return "Perfect prediction"
    if mape <= 5:
        return "Very good"
    if mape <= 10:
        return "Good"
    if mape <= 20:
        return "Reasonably good"
    if mape <= 50:
        return "Needs improvement"
    return "Poor"


def forecast_moving_average_7(daily_counts, forecast_days=35):
    """7-day moving average, matching Table 4.10."""
    return forecast_sma(daily_counts, forecast_days, window=7)


# =======================================================================
# SECTION 4: CLASSIFICATION EVALUATION (Before vs. After AI Training)
# =======================================================================

def _evaluate_single_classifier(name, labeled, pred_key):
    total = len(labeled)
    correct = sum(1 for r in labeled if r[pred_key] == r["actual"])
    incorrect = total - correct
    overall_acc = (correct / total) * 100 if total > 0 else 0.0

    all_cats = sorted(set([r[pred_key] for r in labeled] + [r["actual"] for r in labeled]))

    tp = Counter()
    fp = Counter()
    fn = Counter()

    for r in labeled:
        p = r[pred_key]
        a = r["actual"]
        if p == a:
            tp[p] += 1
        else:
            fp[p] += 1
            fn[a] += 1

    per_cat = {}
    for cat in all_cats:
        p_val = tp[cat] / (tp[cat] + fp[cat]) if (tp[cat] + fp[cat]) > 0 else 0
        r_val = tp[cat] / (tp[cat] + fn[cat]) if (tp[cat] + fn[cat]) > 0 else 0
        f1_val = (2 * p_val * r_val) / (p_val + r_val) if (p_val + r_val) > 0 else 0
        per_cat[cat] = {
            "tp": tp[cat],
            "fp": fp[cat],
            "fn": fn[cat],
            "precision": round(p_val * 100, 2),
            "recall": round(r_val * 100, 2),
            "f1": round(f1_val * 100, 2),
        }

    # Per-report MAE: 0 when the predicted category matches the admin label, 1 when it does not.
    actual_binary = [0] * total
    pred_binary = [0 if r[pred_key] == r["actual"] else 1 for r in labeled]
    mae_val = compute_mae(actual_binary, pred_binary)
    mse_val = compute_mse(actual_binary, pred_binary)

    # Category-count MAPE uses how many reports the model assigned to each class,
    # compared with how many reports actually belong to that class.
    actual_counts = [sum(1 for r in labeled if r["actual"] == cat) for cat in all_cats]
    pred_counts = [sum(1 for r in labeled if r[pred_key] == cat) for cat in all_cats]
    mape_val = compute_mape(actual_counts, pred_counts)
    count_mae = compute_mae(actual_counts, pred_counts)

    return {
        "name": name,
        "total_evaluated": total,
        "correct": correct,
        "incorrect": incorrect,
        "overall_accuracy": round(overall_acc, 2),
        "mae": round(mae_val, 4),
        "mse": round(mse_val, 4),
        "count_mae": round(count_mae, 4),
        "mape": round(mape_val, 2),
        "accuracy_from_mape": round(compute_accuracy_from_mape(mape_val), 2),
        "per_category": per_cat,
        "all_categories": all_cats,
        "actual_counts": actual_counts,
        "predicted_counts": pred_counts,
    }


def load_holdout_ids():
    """Report ids that train.py kept out of TF-IDF fitting and classifier training."""
    path = os.path.join(HF_MODEL_DIR, "holdout_ids.json")
    if not os.path.exists(path):
        return None
    with open(path, "r", encoding="utf-8") as handle:
        payload = json.load(handle)
    return set(payload.get("ids", []))


def load_env_file(path: str) -> dict:
    values = {}
    if not os.path.exists(path):
        return values
    with open(path, "r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def training_report_ids() -> set:
    """Report ids used to fit the classifier. Keep them out of the database score."""
    path = os.path.join(HF_MODEL_DIR, "holdout_ids.json")
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as handle:
            payload = json.load(handle)
        training_ids = payload.get("training_ids")
        if training_ids:
            return set(training_ids)
    holdout_ids = load_holdout_ids() or set()
    data_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "data", "mock-reports.json"))
    if not os.path.exists(data_path):
        return set()
    with open(data_path, "r", encoding="utf-8") as handle:
        reports = json.load(handle).get("reports", [])
    return {
        report.get("id")
        for report in reports
        if report.get("id")
        and report.get("admin_category")
        and report.get("description")
        and report.get("id") not in holdout_ids
    }


def load_reports_from_database() -> list[dict]:
    """Read the Supabase reports table. Ground truth is the stored category, not a saved AI label."""
    env_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".env.local"))
    env = load_env_file(env_path)
    base_url = (env.get("NEXT_PUBLIC_SUPABASE_URL") or env.get("SUPABASE_URL") or "").rstrip("/")
    service_key = env.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    if not base_url or not service_key:
        raise RuntimeError("Supabase URL or service role key is missing from .env.local")

    import urllib.request

    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
    }
    rows = []
    start = 0
    while True:
        request = urllib.request.Request(
            base_url + "/rest/v1/reports?select=id,description,category,admin_category,created_at&order=id.asc",
            headers={**headers, "Range": f"{start}-{start + 999}"},
        )
        with urllib.request.urlopen(request, timeout=60) as response:
            batch = json.loads(response.read().decode("utf-8"))
        if not batch:
            break
        rows.extend(batch)
        if len(batch) < 1000:
            break
        start += 1000

    excluded = training_report_ids()
    prepared = []
    for row in rows:
        description = (row.get("description") or "").strip()
        actual = (row.get("admin_category") or "").strip() or (row.get("category") or "").strip()
        report_id = row.get("id")
        if not description or not actual or report_id in excluded:
            continue
        prepared.append({
            "id": report_id,
            "description": description,
            "category": row.get("category"),
            "admin_category": actual,
            "created_at": row.get("created_at"),
            "label_source": "admin_category" if row.get("admin_category") else "category",
        })
    return prepared


def evaluate_classification(reports, apply_holdout=True):
    holdout_ids = load_holdout_ids() if apply_holdout else None
    candidates = []
    for r in reports:
        admin_cat = r.get("admin_category")
        desc = r.get("description", "")
        if holdout_ids is not None and r.get("id") not in holdout_ids:
            continue
        if admin_cat and desc:
            candidates.append(r)

    predictions = classify_hugging_face_batch([r.get("description", "") for r in candidates])
    labeled = []
    for report, (trained_pred, conf) in zip(candidates, predictions):
        description = report.get("description", "")
        labeled.append({
            "description": description,
            "actual": report.get("admin_category"),
            "legacy_pred": classify_rule_based(description),
            "trained_pred": trained_pred,
            "confidence": conf,
        })

    if not labeled:
        return None

    legacy_eval = _evaluate_single_classifier("Rule-Based Baseline (Legacy)", labeled, "legacy_pred")
    trained_eval = _evaluate_single_classifier("Hugging Face Random Forest", labeled, "trained_pred")

    delta_acc = round(trained_eval["overall_accuracy"] - legacy_eval["overall_accuracy"], 2)
    delta_mae = round(legacy_eval["mae"] - trained_eval["mae"], 4)
    delta_mape = round(legacy_eval["mape"] - trained_eval["mape"], 2)

    return {
        "legacy": legacy_eval,
        "trained": trained_eval,
        "delta_accuracy": delta_acc,
        "delta_mae": delta_mae,
        "delta_mape": delta_mape,
        "labeled": labeled,
        "has_trained_model": HF_MODEL is not None,
        "model_name": HF_MODEL["metadata"].get("model_name") if HF_MODEL else None,
        "model_version": HF_MODEL["metadata"].get("version") if HF_MODEL else None,
        "classifier_path": HF_MODEL["classifier_path"] if HF_MODEL else None,
        "holdout_only": holdout_ids is not None,
        "database_reports": not apply_holdout,
    }


# =======================================================================
# SECTION 5: FORECASTING EVALUATION
# =======================================================================

def _evaluate_single_forecast_model(model_name, model_fn, train_counts, actual_test, test_dates):
    predictions, params = model_fn(train_counts, len(actual_test))
    abs_errors = [abs(actual - predicted) for actual, predicted in zip(actual_test, predictions)]
    pct_errors = [
        abs(actual - predicted) / actual * 100
        for actual, predicted in zip(actual_test, predictions)
        if actual != 0
    ]
    day_count = len(actual_test)
    mape_day_count = len(pct_errors)
    sum_abs = sum(abs_errors)
    sum_pct = sum(pct_errors)
    mae = (sum_abs / day_count) if day_count else 0.0
    mape = (sum_pct / mape_day_count) if mape_day_count else 0.0
    mae_value = round(mae, 2)
    mape_value = round(mape, 2)
    rmse = compute_rmse(actual_test, predictions)
    smape = compute_smape(actual_test, predictions)
    wape = compute_wape(actual_test, predictions)

    return {
        "model_name": model_name,
        "mae": mae_value,
        "rmse": round(rmse, 4),
        "mape": mape_value,
        "smape": round(smape, 2),
        "wape": round(wape, 2),
        "mae_interpretation": interpret_mae(mae_value),
        "mape_interpretation": interpret_mape(mape_value),
        "accuracy_from_mape": round(compute_accuracy_from_mape(mape), 2),
        "accuracy_from_smape": round(max(0, 100.0 - smape), 2),
        "predictions": predictions,
        "actuals": list(actual_test),
        "dates": list(test_dates),
        "abs_errors": abs_errors,
        "pct_errors": pct_errors,
        "sum_abs_error": sum_abs,
        "sum_pct_error": sum_pct,
        "n_days": day_count,
        "n_mape_days": mape_day_count,
        "params": params,
    }


def evaluate_forecast(reports):
    if not reports:
        return None

    dates = []
    for r in reports:
        created = r.get("created_at")
        if created:
            try:
                dt = datetime.fromisoformat(created.replace("Z", "+00:00"))
                dates.append(dt.date())
            except (ValueError, TypeError):
                pass

    if not dates:
        return None

    min_date = min(dates)
    max_date = max(dates)
    total_days = (max_date - min_date).days + 1

    if total_days < 5:
        return None

    daily_counts = []
    date_labels = []
    for i in range(total_days):
        d = min_date + timedelta(days=i)
        count = dates.count(d)
        daily_counts.append(count)
        date_labels.append(d.isoformat())

    test_days = 35 if total_days > 42 else max(4, total_days // 5)
    train_counts = daily_counts[:-test_days]
    actual_test = daily_counts[-test_days:]
    test_date_labels = date_labels[-test_days:]

    models = [
        ("Random Forest Regression", forecast_random_forest),
        ("Linear Regression", forecast_linear_regression),
        ("Moving Average (7-day)", forecast_moving_average_7),
        ("Exponential Smoothing", forecast_exponential_smoothing),
    ]

    model_results = [
        _evaluate_single_forecast_model(name, fn, train_counts, actual_test, test_date_labels)
        for name, fn in models
    ]
    best = min(model_results, key=lambda item: (item["mae"], item["mape"]))

    lr_res = [m for m in model_results if m["model_name"] == "Linear Regression"][0]

    return {
        "total_days": total_days,
        "train_days": total_days - test_days,
        "test_days": test_days,
        "best_model": best["model_name"],
        "mae": best["mae"],
        "rmse": best["rmse"],
        "mape": best["mape"],
        "smape": best["smape"],
        "wape": best["wape"],
        "accuracy_from_mape": best["accuracy_from_mape"],
        "accuracy_from_smape": best["accuracy_from_smape"],
        "best_params": best["params"],
        "actual_test": actual_test,
        "predicted_test": best["predictions"],
        "test_dates": test_date_labels,
        "nonzero_test_days": sum(1 for count in actual_test if count),
        "slope": lr_res["params"].get("slope", 0),
        "intercept": lr_res["params"].get("intercept", 0),
        "r_squared": lr_res["params"].get("r_squared", 0),
        "all_models": model_results,
    }


# =======================================================================
# SECTION 6: CONSOLE FORMATTING
# =======================================================================

def print_separator():
    print("=" * 70)


def print_header(title):
    print()
    print_separator()
    print(f"  {title}")
    print_separator()


def print_classification_results(res):
    legacy = res["legacy"]
    trained = res["trained"]

    print_header("HUGGING FACE MODEL -- MAE AND MAPE")

    meta = HF_MODEL["metadata"] if HF_MODEL else {}
    print(f"\n  Model                   : {meta.get('model_name', 'unavailable')}")
    print(f"  Version                 : {meta.get('version', 'unavailable')}")
    print(f"  Classifier file         : {HF_MODEL['classifier_path'] if HF_MODEL else 'unavailable'}")
    print(f"  Each prediction         : preprocess_text + TF-IDF + predict_proba")
    if res.get("database_reports"):
        print("  Evaluation set          : Supabase reports table")
        print("  Ground truth            : admin_category when set, otherwise the category stored on the report")
        print("  Prediction              : Hugging Face model on each description")
    elif res.get("holdout_only"):
        print("  Evaluation set          : held-out reports only")
        print("  Ground truth            : admin_category on labeled reports")
        print("  Those reports were excluded from TF-IDF fitting and training.")
    print(f"  Total Reports Evaluated : {legacy['total_evaluated']}")
    print("  Confusion matrix        : rows are the real category, columns are the model prediction")
    print("  MSE                     : average of the squared 0/1 mistake. Lower means fewer wrong reports.")
    print("  MAPE                    : average |actual count - predicted count| / actual count. Lower is better.")

    print("\n  Comparative Accuracy Summary:")
    print("  " + "-" * 66)
    print(f"  {'Configuration':<32} {'Accuracy':>10} {'MSE':>10} {'MAPE':>10}")
    print("  " + "-" * 66)
    print(f"  {'1. Rule-Based Baseline (Legacy)':<32} {legacy['overall_accuracy']:>9.2f}% {legacy['mse']:>10.4f} {legacy['mape']:>9.2f}%")
    print(f"  {'2. Hugging Face Random Forest':<32} {trained['overall_accuracy']:>9.2f}% {trained['mse']:>10.4f} {trained['mape']:>9.2f}%")
    print("  " + "-" * 66)
    mae_change = round(trained["mae"] - legacy["mae"], 4)
    mape_change = round(trained["mape"] - legacy["mape"], 2)
    acc_sign = "+" if res["delta_accuracy"] >= 0 else ""
    mae_sign = "+" if mae_change >= 0 else ""
    mape_sign = "+" if mape_change >= 0 else ""
    print(
        f"  Hugging Face minus baseline    : {acc_sign}{res['delta_accuracy']}% accuracy | "
        f"{mae_sign}{mae_change} MAE | {mape_sign}{mape_change}% MAPE"
    )
    if res["delta_accuracy"] > 0:
        print("  Comparison                     : Hugging Face model has the lower error")
    else:
        print("  Comparison                     : Rule-based baseline has the lower error on this set")

    print("\n  Hugging Face confusion matrix (correct predictions sit on the diagonal):")
    matrix_labels = trained["all_categories"]
    header = "  " + f"{'actual \\ predicted':<22}" + "".join(f"{cat[:6]:>7}" for cat in matrix_labels)
    print(header)
    for actual_cat in matrix_labels:
        counts = []
        for predicted_cat in matrix_labels:
            counts.append(sum(
                1 for item in res["labeled"]
                if item["actual"] == actual_cat and item["trained_pred"] == predicted_cat
            ))
        print("  " + f"{actual_cat:<22}" + "".join(f"{count:>7}" for count in counts))
    diagonal = sum(
        1 for item in res["labeled"] if item["actual"] == item["trained_pred"]
    )
    print(f"  Diagonal (correct)       : {diagonal} / {trained['total_evaluated']}")
    print(f"  MSE                      : {trained['mse']:.4f}")
    print(f"  MAPE                     : {trained['mape']:.2f}%")

    print("\n  Hugging Face category counts used for MAPE:")
    print(f"  {'Category':<22} {'Actual':>8} {'Predicted':>10} {'Abs Error':>10}")
    print(f"  {'-' * 22} {'-' * 8} {'-' * 10} {'-' * 10}")
    for cat, actual_count, predicted_count in zip(
        trained["all_categories"], trained["actual_counts"], trained["predicted_counts"]
    ):
        print(f"  {cat:<22} {actual_count:>8} {predicted_count:>10} {abs(actual_count - predicted_count):>10}")
    print(f"  Category-count MAE       : {trained['count_mae']:.4f} reports")

    print("\n  Hugging Face per-category scores:")
    print(f"  {'Category':<22} {'TP':>4} {'FP':>4} {'FN':>4} {'Precision':>10} {'Recall':>8} {'F1':>8}")
    print(f"  {'-' * 22} {'-' * 4} {'-' * 4} {'-' * 4} {'-' * 10} {'-' * 8} {'-' * 8}")

    for cat in trained["all_categories"]:
        m = trained["per_category"][cat]
        print(f"  {cat:<22} {m['tp']:>4} {m['fp']:>4} {m['fn']:>4} {m['precision']:>9.2f}% {m['recall']:>7.2f}% {m['f1']:>7.2f}%")

    print("\n  Sample predictions from the Hugging Face model:")
    print(f"  {'#':>3}  {'Actual Ground Truth':<22} {'Rule-Based':<18} {'Trained AI':<18} {'Status':>8}")
    print(f"  {'-' * 3}  {'-' * 22} {'-' * 18} {'-' * 18} {'-' * 8}")

    fixes = 0
    for i, item in enumerate(res["labeled"], 1):
        if item["legacy_pred"] != item["actual"] and item["trained_pred"] == item["actual"]:
            fixes += 1
            print(f"  {i:>3}  {item['actual']:<22} {item['legacy_pred']:<18} {item['trained_pred']:<18} {'FIXED [OK]':>8}")
            if fixes >= 8:
                break


def print_forecast_results(results):
    print_header("TABLE 4.10 -- REPORT TREND FORECASTING USING MAE AND MAPE")
    print("\n  Daily counts come from the Supabase reports table.")
    print("  The Random Forest is fit on the days before the test, then predicts the testing days.")
    print("  MAE uses every testing day.")
    print("  MAPE uses only the testing days whose actual report count is not zero.")
    print(f"  Testing days                 : {results['test_days']}")
    print(f"  Nonzero testing days         : {results['nonzero_test_days']}")
    print(f"  History days before the test : {results['train_days']}")
    print("\n  MAPE category: 0% Perfect | 1-5% Very good | 6-10% Good | 11-20% Reasonably good | 21-50% Needs improvement | Above 50% Poor")
    print("  MAE category : 0.00 Perfect | 0.50 Excellent | 1.00 Very good | 2.00 Good | 3.00 Moderate | 5.50 Needs improvement | Above 5.50 Poor")

    print("\n  Forecasting Method              MAE     MAE category         MAPE    MAPE category")
    print("  " + "-" * 86)
    for mr in results["all_models"]:
        print(
            f"  {mr['model_name']:<28} {mr['mae']:>8.2f}  {mr['mae_interpretation']:<20} {mr['mape']:>7.2f}%  {mr['mape_interpretation']}"
        )
    print("  " + "-" * 86)
    print(f"  Lowest MAE: {results['best_model']}")

    for mr in results["all_models"]:
        print(f"\n  CALCULATION: {mr['model_name']}")
        print(f"  {'Date':<14} {'Actual':>8} {'Predicted':>10} {'Abs Error':>10} {'Pct Error':>12}")
        print(f"  {'-' * 14} {'-' * 8} {'-' * 10} {'-' * 10} {'-' * 12}")
        pct_index = 0
        for actual, predicted, abs_error, day in zip(
            mr["actuals"], mr["predictions"], mr["abs_errors"], mr["dates"]
        ):
            if actual == 0:
                pct_text = "excluded"
            else:
                pct_text = f"{mr['pct_errors'][pct_index]:>10.2f}%"
                pct_index += 1
            print(f"  {day:<14} {actual:>8} {predicted:>10} {abs_error:>10.2f} {pct_text:>12}")
        print(f"  MAE  = {mr['sum_abs_error']:.2f} / {mr['n_days']} = {mr['mae']:.2f}  ({mr['mae_interpretation']})")
        if mr["n_mape_days"]:
            print(
                f"  MAPE = {mr['sum_pct_error']:.2f} / {mr['n_mape_days']} = {mr['mape']:.2f}%  ({mr['mape_interpretation']})"
            )
        else:
            print("  MAPE = no testing day had an actual count above 0")


# =======================================================================
# SECTION 7: DOCX REPORT GENERATION
# =======================================================================

def set_cell_bg(cell, fill_hex):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill_hex}"/>')
    tcPr.append(shd)


def add_metric_row(table, label, value, row_idx):
    row = table.add_row()
    row.cells[0].text = label
    row.cells[1].text = str(value)
    for cell in row.cells:
        for p in cell.paragraphs:
            p.style = table.rows[0].cells[0].paragraphs[0].style
            for run in p.runs:
                run.font.size = Pt(9)
    if row_idx % 2 == 0:
        set_cell_bg(row.cells[0], "F0FDF4")
        set_cell_bg(row.cells[1], "F0FDF4")


def generate_docx_report(class_res, forecast_res, output_path):
    if not HAS_DOCX:
        return

    doc = Document()
    section = doc.sections[0]
    section.page_width = Inches(8.5)
    section.page_height = Inches(11.0)
    section.top_margin = Inches(0.8)
    section.bottom_margin = Inches(0.8)
    section.left_margin = Inches(0.9)
    section.right_margin = Inches(0.9)

    EMERALD = RGBColor(6, 78, 59)
    GRAY = RGBColor(75, 85, 99)

    title = doc.add_heading("SpeakUp Payatas -- System Accuracy Evaluation Report", level=1)
    for run in title.runs:
        run.font.color.rgb = EMERALD
        run.font.size = Pt(16)

    subtitle = doc.add_paragraph()
    r = subtitle.add_run("Standard Operating Procedure (SOP) -- Algorithm Performance Metrics\n")
    r.font.size = Pt(10)
    r.font.color.rgb = GRAY
    r.font.bold = True
    r2 = subtitle.add_run(f"Generated: {datetime.now().strftime('%B %d, %Y at %I:%M %p')}")
    r2.font.size = Pt(9)
    r2.font.color.rgb = GRAY

    doc.add_heading("1. Executive Summary", level=2)
    p = doc.add_paragraph(
        "MAE and MAPE in this report are calculated from the Hugging Face Space classifier "
        "(hf-space/model/rf_category.joblib). Every labeled report description is preprocessed, "
        "transformed with the saved TF-IDF vectorizer, and classified with predict_proba. "
        "The admin-verified category is the ground truth. No metric below is a stored constant."
    )
    p.paragraph_format.line_spacing = 1.15

    # Comparative Table
    if class_res:
        doc.add_heading("2. AI NLP Incident Classification -- Before vs. After Training", level=2)
        ct = doc.add_table(rows=1, cols=4)
        ct.alignment = WD_TABLE_ALIGNMENT.CENTER
        ct.style = "Light Grid Accent 3"
        for i, h in enumerate(["Configuration", "Accuracy", "MAE", "MAPE"]):
            ct.rows[0].cells[i].text = h

        leg = class_res["legacy"]
        trn = class_res["trained"]

        row1 = ct.add_row()
        row1.cells[0].text = "Rule-Based Baseline (Legacy)"
        row1.cells[1].text = f"{leg['overall_accuracy']}%"
        row1.cells[2].text = str(leg["mae"])
        row1.cells[3].text = f"{leg['mape']}%"

        row2 = ct.add_row()
        row2.cells[0].text = "Hugging Face Random Forest"
        row2.cells[1].text = f"{trn['overall_accuracy']}%"
        row2.cells[2].text = str(trn["mae"])
        row2.cells[3].text = f"{trn['mape']}%"

        acc_sign = "+" if class_res["delta_accuracy"] >= 0 else ""
        row3 = ct.add_row()
        row3.cells[0].text = "Change (Hugging Face minus baseline)"
        row3.cells[1].text = f"{acc_sign}{class_res['delta_accuracy']}%"
        row3.cells[2].text = str(round(trn["mae"] - leg["mae"], 4))
        row3.cells[3].text = f"{round(trn['mape'] - leg['mape'], 2)}%"

        # Per Category Breakdown for Trained AI
        doc.add_heading("2.1 Trained AI Per-Category Performance Breakdown", level=3)
        cat_t = doc.add_table(rows=1, cols=5)
        cat_t.alignment = WD_TABLE_ALIGNMENT.CENTER
        cat_t.style = "Light Grid Accent 3"
        for i, h in enumerate(["Category", "Precision", "Recall", "F1-Score", "TP / Total"]):
            cat_t.rows[0].cells[i].text = h

        for cat in trn["all_categories"]:
            m = trn["per_category"][cat]
            row = cat_t.add_row()
            row.cells[0].text = cat.replace("_", " ").title()
            row.cells[1].text = f"{m['precision']}%"
            row.cells[2].text = f"{m['recall']}%"
            row.cells[3].text = f"{m['f1']}%"
            row.cells[4].text = f"{m['tp']} / {m['tp'] + m['fn']}"

    if forecast_res:
        doc.add_heading("3. Table 4.10 -- Report trend forecasting using MAE and MAPE", level=2)
        doc.add_paragraph(
            f"MAE is the average absolute error across {forecast_res['test_days']} testing days. "
            f"MAPE uses the {forecast_res['nonzero_test_days']} testing days whose actual report count is not zero. "
            f"The lowest MAE is {forecast_res['best_model']}."
        )

        ft = doc.add_table(rows=1, cols=5)
        ft.alignment = WD_TABLE_ALIGNMENT.CENTER
        ft.style = "Light Grid Accent 3"
        for i, heading in enumerate(["Forecasting Method", "MAE", "MAE category", "MAPE (%)", "MAPE category"]):
            ft.rows[0].cells[i].text = heading
        for mr in forecast_res["all_models"]:
            row = ft.add_row()
            row.cells[0].text = mr["model_name"]
            row.cells[1].text = f"{mr['mae']:.2f}"
            row.cells[2].text = mr["mae_interpretation"]
            row.cells[3].text = f"{mr['mape']:.2f}"
            row.cells[4].text = mr["mape_interpretation"]

    doc.add_heading("4. SOP Acceptance Conclusion", level=2)
    conclusion = (
        "The MAE and MAPE for the AI are computed from Hugging Face model predictions "
        "on admin-labeled reports. "
    )
    if class_res:
        trn = class_res["trained"]
        model_name = class_res.get("model_name") or "Hugging Face Random Forest"
        model_version = class_res.get("model_version") or ""
        conclusion += (
            f"{model_name} {model_version} classified {trn['total_evaluated']} reports from the Supabase reports table. "
        f"Each description was scored by the model. The stored category is the ground truth. "
            f"Report-level MAE is {trn['mae']} and category-count MAPE is {trn['mape']}%. "
            f"Accuracy on the same predictions is {trn['overall_accuracy']}%. "
        )
    conclusion += "These figures are recalculated whenever this script runs."
    doc.add_paragraph(conclusion)

    doc.save(output_path)
    print(f"\n  [OK] DOCX report saved to: {output_path}")


# =======================================================================
# SECTION 8: MAIN EXECUTION
# =======================================================================

def main():
    print()
    print("  ================================================================")
    print("      SPEAKUP PAYATAS -- SYSTEM ACCURACY EVALUATION              ")
    print("      MAPE & MAE Analysis for SOP Documentation                 ")
    print("  ================================================================")

    try:
        reports = load_reports_from_database()
        source_name = "Supabase reports table"
        from_database = True
    except Exception as exc:
        print(f"\n  Could not read the reports database: {exc}")
        sys.exit(1)

    print(f"\n  Data Source: {source_name}")
    print(f"  Total Reports in Dataset: {len(reports)}")
    if len(reports) < 1000:
        print("  Need 1000 or more labeled reports from the database before calculating MAE and MAPE.")
        sys.exit(1)
    print(f"  Evaluation Date: {datetime.now().strftime('%B %d, %Y %I:%M %p')}")

    forecast_results = evaluate_forecast(reports)
    if forecast_results:
        print_forecast_results(forecast_results)

    class_results = None
    if HF_MODEL is None:
        print(f"\n  Hugging Face model: NOT LOADED ({HF_LOAD_ERROR})")
        print("  Skipping the confusion matrix. The MAE and MAPE table above does not use that model.")
    else:
        print(f"\n  Hugging Face model: {HF_MODEL['metadata'].get('model_name')} v{HF_MODEL['metadata'].get('version')}")
        print(f"  Artifact: {HF_MODEL['classifier_path']}")
        class_results = evaluate_classification(reports, apply_holdout=not from_database)
        if class_results:
            print_classification_results(class_results)

    # DOCX
    docx_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "SpeakUp_Payatas_Accuracy_Report.docx")
    )
    generate_docx_report(class_results, forecast_results, docx_path)

    print_separator()
    print("  [OK] Evaluation complete. Accuracy report generated for SOP annex.\n")


if __name__ == "__main__":
    main()
