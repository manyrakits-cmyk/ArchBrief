"""Testy promptu pro vizualizaci: respektuje styl, materiály, podlažnost a střechu."""
from __future__ import annotations

import os
import sys
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import image_generator  # noqa: E402
from image_generator import build_image_prompt, image_seed  # noqa: E402

GARGANO = {
    "project": {"type": "rodinný dům"},
    "site": {"location": "Gargano, Itálie"},
    "building": {"floors": 1, "roof_type": "flat"},
    "style": {
        "keywords": ["minimalismus", "bílá", "středomořská"],
        "materials": ["kámen", "sklo"],
        "atmosphere": "klidná, světlá",
    },
    "program": {"spaces": [
        {"id": "living", "name": "obývací pokoj"},
        {"id": "terrace", "name": "terasa"},
        {"id": "pool", "name": "bazén"},
    ]},
}


def test_gargano_prompt_respects_model():
    prompt = build_image_prompt(GARGANO)
    assert prompt.startswith("Photorealistic exterior of a single-storey family house, flat roof,")
    for expected in ("natural stone", "large glass windows", "minimalist", "white",
                     "Mediterranean", "bright", "in Gargano, Italy",
                     "with terrace", "with swimming pool"):
        assert expected in prompt
    # materiály před stylem
    assert prompt.index("natural stone") < prompt.index("minimalist")


def test_prompt_contains_no_czech():
    assert build_image_prompt(GARGANO).isascii()


def test_missing_data_is_not_invented():
    prompt = build_image_prompt({"project": {"type": "rodinný dům"}})
    assert "storey" not in prompt
    assert "roof" not in prompt
    assert prompt.startswith("Photorealistic exterior of a family house,")


def test_legacy_model_without_building_field():
    legacy = {k: v for k, v in GARGANO.items() if k != "building"}
    prompt = build_image_prompt(legacy)
    assert "natural stone" in prompt and "storey" not in prompt


def test_building_type_is_detected_from_project_name_and_intent():
    apartment = build_image_prompt({
        "project": {"name": "Byt 2+kk", "type": "novostavba"},
        "building": {"floors": 3, "roof_type": "gable"},
    })
    assert apartment.startswith("Photorealistic interior of an apartment, living room,")
    assert "storey" not in apartment and "roof" not in apartment

    renovated_apartment = build_image_prompt({
        "project": {"type": "rekonstrukce"},
        "intent": {"primary_goal": "rekonstrukce bytu 2+kk"},
    })
    assert renovated_apartment.startswith("Photorealistic interior of a renovated apartment,")

    renovated_cottage = build_image_prompt({
        "project": {"name": "Chata Beskydy", "type": "rekonstrukce"},
    })
    assert "exterior of a renovated cottage" in renovated_cottage

    assert "exterior of a family house" in build_image_prompt({
        "project": {"name": "Rodinný dům", "type": "novostavba"},
    })

    assert "exterior of a cottage" in build_image_prompt({
        "project": {"type": "chata"},
        "intent": {"primary_goal": "obytné podkroví"},
    })
    assert "apartment" not in build_image_prompt({
        "project": {"type": "dům"},
        "intent": {"primary_goal": "zbytek pozemku"},
    })
    assert "interior of an apartment" in build_image_prompt({
        "project": {"type": "bytový dům"},
    })


def test_region_and_mountain_names_are_translated():
    for location, expected in (
        ("Kalábrie", "Calabria"), ("Toskánsko", "Tuscany"),
        ("Sicílie", "Sicily"), ("Apulie", "Apulia"),
        ("Orlické hory", "Orlicke Mountains"), ("Krkonoše", "Krkonose Mountains"),
        ("Šumava", "Bohemian Forest"), ("Morava", "Moravia"),
        ("Jižní Morava", "South Moravia"),
    ):
        assert f"in {expected}" in build_image_prompt({"site": {"location": location}})


def test_roof_and_floors_variants():
    assert "two-storey" in build_image_prompt({"building": {"floors": "2"}})
    assert "gable roof" in build_image_prompt({"building": {"roof_type": "sedlová"}})
    assert "flat green roof" in build_image_prompt({"building": {"roof_type": "green"}})
    # sedlová ve stylu neznamená šedou
    prompt = build_image_prompt({"style": {"keywords": ["sedlová střecha"]}})
    assert "gable roof" in prompt and "grey" not in prompt


def test_location_note_is_skipped():
    prompt = build_image_prompt({"site": {"location": "hledá se — preference jižní svah"}})
    assert " in " not in prompt


def test_seed_is_stable_and_per_session():
    assert image_seed("abc") == image_seed("abc")
    assert image_seed("abc") != image_seed("abd")
    assert 0 <= image_seed("abc") < 2**31


def test_generate_image_passes_seed_and_dev_model():
    fake = {"images": [{"url": "https://example.test/x.png"}]}
    with mock.patch.object(image_generator.fal_client, "run", return_value=fake) as run:
        url = image_generator.generate_image("prompt", seed=42)
    assert url == "https://example.test/x.png"
    model_id, = run.call_args.args
    args = run.call_args.kwargs["arguments"]
    assert model_id == "fal-ai/flux/dev"
    assert args["seed"] == 42 and args["image_size"] == "landscape_16_9"

    with mock.patch.object(image_generator.fal_client, "run", return_value=fake) as run:
        image_generator.generate_image("prompt", "https://example.test/ref.png", seed=7)
    assert run.call_args.args[0] == "fal-ai/flux/dev/image-to-image"
    assert run.call_args.kwargs["arguments"]["seed"] == 7
