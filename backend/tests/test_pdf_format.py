"""Testy formátování v PDF: rozpočet s měnou a oddělovači, výrazy oddělené čárkou, font s diakritikou."""
from __future__ import annotations

import os
import sys
import json
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pdf_generator as p  # noqa: E402

NBSP = " "


def test_format_money():
    assert p._format_money(40000000) == f"40{NBSP}000{NBSP}000{NBSP}CZK"
    assert p._format_money(1_000_000, "EUR") == f"1{NBSP}000{NBSP}000{NBSP}EUR"
    assert p._format_money("40 000 000") == f"40{NBSP}000{NBSP}000{NBSP}CZK"
    assert p._format_money(950) == f"950{NBSP}CZK"
    assert p._format_money("cca 40 mil.") == "cca 40 mil."
    assert p._format_money(None) == ""


def test_format_budget_variants():
    assert p._format_budget({"target": 40000000, "currency": "CZK"}) == f"40{NBSP}000{NBSP}000{NBSP}CZK"
    assert p._format_budget({"target": 1000000, "max": 1200000}) == (
        f"1{NBSP}000{NBSP}000{NBSP}CZK (max 1{NBSP}200{NBSP}000{NBSP}CZK)"
    )
    assert p._format_budget({"max": 5000000, "currency": "EUR"}) == f"max 5{NBSP}000{NBSP}000{NBSP}EUR"
    assert p._format_budget({}) == "—"


def test_join_terms():
    assert p._join_terms(["minimalismus", "kámen", "bílá", "sklo"]) == "minimalismus, kámen, bílá, sklo"
    assert p._join_terms(["  kámen ", "", None]) == "kámen"
    assert p._join_terms([]) == "—"


def test_format_building():
    assert p._format_building({"floors": 1, "roof_type": "flat"}) == "1 podlaží (přízemní), plochá střecha"
    assert p._format_building({"floors": 2}) == "2 podlaží"
    assert p._format_building({}) == ""


def test_pdf_uses_font_with_czech_glyphs():
    from reportlab.pdfbase import pdfmetrics

    font = pdfmetrics.getFont(p.FONT)
    for ch in "čřěůňťďČŘŠŽ":
        assert ord(ch) in font.face.charToGlyph, ch


def test_heading_styles_have_sufficient_leading():
    styles = p._styles()
    for name in ("title", "subtitle", "h2"):
        assert styles[name].leading >= styles[name].fontSize


def test_sparse_fixture_story_hides_prompt_and_empty_sections():
    fixture = Path(__file__).parent / "fixtures" / "chata_ridky_model.json"
    model = json.loads(fixture.read_text(encoding="utf-8"))
    story = []
    styles = p._styles()
    p._section_summary(story, model, styles)
    p._section_image(story, None, "technical prompt must not appear", styles)
    p._section_floorplan(story, None, styles)
    p._section_program(story, model, styles)
    p._section_unknown(story, model, None, styles)
    p._section_json(story, model, styles)
    text = "\n".join(getattr(item, "text", "") for item in story)
    assert "Cíle" in text and "Vedlejší cíle" in text
    assert "technical prompt" not in text
    assert "Schematický půdorys" not in text
    assert "Prostorový program" not in text
    assert "Zatím nezjištěno" in text
    for missing in ("prostorový program", "rozpočet", "styl a materiály", "uživatelé", "parcela", "podlažnost"):
        assert missing in text


def test_apartment_does_not_report_plot_or_storeys_as_missing():
    missing = p._missing_areas({"project": {"type": "Byt 2+kk"}}, None)
    assert "parcela" not in missing
    assert "podlažnost" not in missing


def test_pdf_json_attachment_removes_empty_values():
    story = []
    p._section_json(story, {"empty": None, "blank": "", "none": [], "nested": {"x": {}}}, p._styles())
    text = "\n".join(getattr(item, "text", "") for item in story)
    assert "Příloha: datový model" in text
    assert "empty" not in text and "blank" not in text and "nested" not in text


def test_generate_pdf_smoke():
    model = {
        "project": {"name": "Nový dům v Garganu", "type": "rodinný dům"},
        "intent": {"primary_goal": "přízemní dům u moře"},
        "building": {"floors": 1, "roof_type": "flat"},
        "style": {"keywords": ["minimalismus", "středomořská"], "materials": ["kámen", "sklo"]},
        "budget": {"target": 40000000, "currency": "CZK"},
        "program": {
            "spaces": [{"id": "living", "name": "obývací pokoj", "area_target": 45},
                       {"id": "kitchen", "name": "kuchyň", "area_target": 20}],
            "relationships": [{"from": "living", "to": "kitchen", "type": "direct"}],
        },
    }
    pdf = p.generate_pdf({"intent_model": model}, "demo@example.test")
    assert pdf.startswith(b"%PDF")
    assert b"DejaVuSans" in pdf
    # ReportLab Helveticu registruje jako výchozí font stránky; text ale musí jít přes DejaVu
    assert all(st.fontName.startswith("DejaVuSans") for st in p._styles().values())
