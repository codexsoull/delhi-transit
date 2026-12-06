# DMRC Static GTFS — Data Authorization Checklist

- **Project:** Delhi Transit (Android-first React Native + Expo)
- **Milestone:** 05B — Authorized DMRC Data Acquisition & Validation
- **Checklist Prepared:** `2026-12-06`
- **Authorization Status:** **PENDING PROJECT OWNER ACTION** (No legal agreements have been accepted or applications submitted on the project owner's behalf.)

> **Legal Gate Policy**
> Downloading a publicly visible archive does **not** automatically grant permission to bundle, cache offline, or redistribute transit data inside a public commercial mobile application. No DMRC GTFS archive will be downloaded, validated, or staged for Delhi Transit until the project owner completes this checklist and confirms authorization.

---

## 1. Official DMRC Data Portals Reviewed

| Portal | URL | Managing Authority | Relevant Datasets | Governing Legal Documents |
|---|---|---|---|---|
| **Delhi Transport Stack (DTS)** *(Primary)* | `https://delhi.transportstack.in/` | Transport Department, GNCTD (with IIIT-Delhi / JICA DXLab) | DMRC Static GTFS (`dmrc_static_gtfs*.zip`), `OpenGTFSStation` (gates, lifts, parking) | **Delhi Transport Stack Terms of Use**, Privacy Policy, and dataset-specific **`LicenceAgreement1.0.pdf`** |
| **Open Transit Data (OTD) Delhi** *(Secondary / Legacy Mirror)* | `https://otd.delhi.gov.in/` | Department of Transport, GNCTD (in association with IIIT-Delhi) | DMRC Static GTFS (stops, routes, trips, stop_times) | **Open Transit Data (OTD) Terms and Conditions** |

*(Unofficial GitHub repositories, Kaggle mirrors, and scraped consumer website tables from `delhimetrorail.com` are explicitly excluded from production use.)*

---

## 2. Licensing & Legal Verification Checklist (Project Owner Review)

Before downloading or using DMRC static GTFS data, the project owner must inspect the primary legal text on the chosen portal and verify each item below:

| # | Legal Requirement | What to Verify in Primary License Text (`LicenceAgreement1.0.pdf` / OTD Terms) | Status |
|---|---|---|---|
| **1** | **Developer Registration** | Create a personal/organization developer profile on `delhi.transportstack.in` (or complete the usage declaration form on `otd.delhi.gov.in`) stating identity, purpose (*Mobile App — Delhi Transit*), and timeframe. | [ ] Pending |
| **2** | **Commercial vs. Non-Commercial Classification** | Declare the accurate usage type (`Commercial` if the Play Store app will ever monetize via ads/subscriptions/business entity, or `Non-Commercial` if strictly free/non-profit). Confirm the selected tier permits public Google Play distribution. | [ ] Pending |
| **3** | **Public Mobile App Redistribution** | Confirm the license permits distributing derived routing data (compiled `expo-sqlite` snapshots) to end-user Android devices rather than restricting use strictly to internal analytics. Confirm raw GTFS files are not resold standalone. | [ ] Pending |
| **4** | **Offline Caching & Storage** | Confirm local on-device offline storage (`expo-sqlite`) is permitted for commuter journey planning and verify any mandatory refresh / staleness obligations. | [ ] Pending |
| **5** | **Data Modification & Normalization** | Confirm normalizing GTFS tables into Delhi Transit's PostgreSQL/SQLite schema (and patching verified Phase IV station gaps from official DMRC notices) is permitted under the agreement. | [ ] Pending |
| **6** | **Mandatory Attribution & Branding** | Record the exact attribution wording required in the app's Profile/About screen (crediting Transport Department, GNCTD and DMRC) and confirm no implied official endorsement. | [ ] Pending |
| **7** | **As-Is / Accuracy Disclaimer** | Note that OTD/DTS static GTFS stop-times may contain estimated travel times provided "as-is"; confirm Delhi Transit displays scheduled/estimated disclaimers clearly. | [ ] Pending |

---

## 3. Step-by-Step Instructions for the Project Owner

1. **Visit the Official Portal:**
   - Primary: Open [https://delhi.transportstack.in/](https://delhi.transportstack.in/), navigate to **Register / How to Join**, create your developer profile, and open the **DMRC Static GTFS** catalog entry.
   - Alternative: Open [https://otd.delhi.gov.in/](https://otd.delhi.gov.in/), click **Terms and Conditions** in the footer, and open **Static Data → DMRC**.
2. **Download & Read the Full License PDF:**
   - Download `LicenceAgreement1.0.pdf` (on DTS) or review the full **OTD Terms and Conditions** text.
   - Save a local copy of the license PDF for project compliance records.
3. **Accept Terms & Download the Official Archive (Outside Git):**
   - After confirming all 7 items in Section 2, download the official DMRC static GTFS `.zip` archive.
   - Place the `.zip` file at a **gitignored** local path so it is never committed to Git:
     - Recommended local path: `etl/raw/dmrc_static_gtfs.zip` *(already excluded in `.gitignore`)*, or any folder outside the repository (e.g., `C:\Users\adiis\Downloads\dmrc_static_gtfs.zip`).
4. **Confirm Authorization to Proceed:**
   - Record the sign-off details in Section 4 below (or reply in chat confirming authorization and the local `.zip` file path).

---

## 4. Project Owner Sign-Off Record (Complete Before Running ETL)

- **Authorized By (Project Owner):** `_PENDING_`
- **Authorization Date:** `_PENDING_`
- **Selected Official Portal:** `_PENDING (delhi.transportstack.in / otd.delhi.gov.in)_`
- **Declared Usage Type:** `_PENDING (Commercial / Non-Commercial)_`
- **Exact License Document & Version Reviewed:** `_PENDING_`
- **Required In-App Attribution Text:** `_PENDING_`
- **Local Archive Path (Outside Git):** `_PENDING_`

---

## 5. Next Command Once Authorized

As soon as the project owner confirms authorization and provides the local archive path, Milestone 05B will execute the dry-run validator (zero production DB writes):

```bash
python -m etl.gtfs.dry_run "<LOCAL_ARCHIVE_PATH>" \
  --source DMRC_DTS \
  --version "<DATASET_VERSION_LABEL>" \
  --license "<EXACT_LICENSE_REFERENCE>" \
  --report-out etl/reports/dmrc_validation_report.md \
  --preview-out etl/reports/dmrc_import_preview.json
```

This will produce the remaining three Milestone 05B evidence-based reports:
1. `docs/dmrc-gtfs-validation-report.md`
2. `docs/dmrc-phase-iv-gap-report.md`
3. `docs/dmrc-import-preview-report.md`
