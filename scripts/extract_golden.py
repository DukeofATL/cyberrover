"""Pull cached Engine / Combos / Return values out of the stress-test workbook."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / "data" / "stress-test.xlsx"
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def col_row(ref: str) -> tuple[str, int]:
    col = ""
    row = ""
    for ch in ref:
        if ch.isalpha():
            col += ch
        else:
            row += ch
    return col, int(row)


def load_strings(z: zipfile.ZipFile) -> list[str]:
    root = ET.fromstring(z.read("xl/sharedStrings.xml"))
    out = []
    for si in root.findall("m:si", NS):
        texts = [
            t.text or ""
            for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t")
        ]
        out.append("".join(texts))
    return out


def load_sheet(z: zipfile.ZipFile, name: str, strings: list[str]) -> dict[int, dict[str, str]]:
    root = ET.fromstring(z.read(f"xl/worksheets/{name}.xml"))
    rows: dict[int, dict[str, str]] = {}
    for cell in root.findall(".//m:c", NS):
        ref = cell.attrib.get("r")
        if not ref:
            continue
        col, row = col_row(ref)
        v = cell.find("m:v", NS)
        if v is None or v.text is None:
            continue
        val = strings[int(v.text)] if cell.attrib.get("t") == "s" else v.text
        rows.setdefault(row, {})[col] = val
    return rows


def num(row: dict[str, str], col: str) -> float:
    return float(row[col])


def flag(row: dict[str, str], col: str) -> bool:
    return float(row[col]) >= 0.5


def main() -> None:
    z = zipfile.ZipFile(XLSX)
    strings = load_strings(z)
    engine = load_sheet(z, "sheet4", strings)
    combos = load_sheet(z, "sheet5", strings)
    ret = load_sheet(z, "sheet6", strings)

    golden: dict[str, dict] = {}
    daylight: dict[str, dict] = {}
    for r in range(3, 81):
        row = engine[r]
        key = row["A"]
        via = row.get("E") or ""
        frm = row["D"]
        to = row["F"]
        dkey = f"{frm}>{via}>{to}" if via else f"{frm}>{to}"
        sun = {"sunrise": num(row, "L"), "sunset": num(row, "M")}
        if dkey in daylight and daylight[dkey] != sun:
            raise SystemExit(f"daylight mismatch for {dkey}")
        daylight[dkey] = sun
        golden[key] = {
            "miles": num(row, "AT"),
            "driveMin": num(row, "AU"),
            "stops": num(row, "AS"),
            "chargeMin": num(row, "AV"),
            "elapsedMin": num(row, "AW"),
            "driveH": num(row, "AX"),
            "arriveSoc": num(row, "AQ"),
            "minSoc": num(row, "AR"),
            "departAbs": num(row, "N"),
            "arriveAbs": num(row, "AZ"),
            "limit": flag(row, "AY"),
            "dark": flag(row, "BB"),
            "lowSoc": flag(row, "BC"),
            "daylightKey": dkey,
            "sunrise": sun["sunrise"],
            "sunset": sun["sunset"],
        }

    combo_out: dict[str, dict] = {}
    for r in range(4, 31):
        row = combos[r]
        wed = row["B"].split(":")[0].strip()
        thu = row["C"].split(":")[0].strip()
        combo_out[f"{row['A']}|{wed}|{thu}"] = {
            "status": row["D"],
            "flags": row.get("E", "").strip(),
        }

    return_out: dict[str, dict] = {}
    for r in range(4, 13):
        row = ret[r]
        mon = row["A"].split(":")[0].strip()
        tue = row["B"].split(":")[0].strip()
        return_out[f"{mon}|{tue}"] = {
            "status": row["C"],
            "flags": row.get("D", "").strip(),
        }

    fix = ROOT / "tests" / "fixtures"
    fix.mkdir(parents=True, exist_ok=True)
    (fix / "engine.json").write_text(json.dumps(golden, indent=1) + "\n")
    (fix / "combos.json").write_text(json.dumps(combo_out, indent=1) + "\n")
    (fix / "return.json").write_text(json.dumps(return_out, indent=1) + "\n")
    (ROOT / "src" / "data" / "daylight.json").write_text(json.dumps(daylight, indent=1) + "\n")
    print(f"engine rows {len(golden)} daylight {len(daylight)} combos {len(combo_out)} return {len(return_out)}")


if __name__ == "__main__":
    main()
