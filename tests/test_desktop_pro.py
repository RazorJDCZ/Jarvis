from __future__ import annotations

import asyncio
from dataclasses import asdict
from threading import Event
from unittest.mock import AsyncMock, Mock
from xml.etree.ElementTree import fromstring
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from test_workflows import make_app

from jarvis.actions.desktop_pro import Frame, Window, desktop_intent, fingerprint, literal_text
from jarvis.actions.models import ActionName, ActionPlan, ActionStatus


def fixture_pdf(path):
    with PdfWriter() as writer:
        page = writer.add_blank_page(600, 800)
        page[NameObject("/Resources")] = DictionaryObject(
            {
                NameObject("/Font"): DictionaryObject(
                    {
                        NameObject("/F1"): DictionaryObject(
                            {
                                NameObject("/Type"): NameObject("/Font"),
                                NameObject("/Subtype"): NameObject("/Type1"),
                                NameObject("/BaseFont"): NameObject("/Helvetica"),
                            }
                        ),
                    }
                ),
            }
        )
        stream = DecodedStreamObject()
        stream.set_data(
            b"BT /F1 18 Tf 45 740 Td (Rubrica de Fisica) Tj 0 -35 Td "
            b"(La tabla debe incluir unidades.) Tj ET"
        )
        page[NameObject("/Contents")] = writer._add_object(stream)
        writer.write(path)


@pytest.mark.parametrize(
    ("text", "intent"),
    [
        (
            "Oye Jarvis, abre el PDF de Física, busca la rúbrica y arma un borrador en Word",
            ("draft", ""),
        ),
        (
            'Ñaño, usa control visual en "Rúbrica de Física" para bajar dos páginas',
            ("window", "Rúbrica de Física"),
        ),
        ("Jarvis, detén el control visual", ("stop", "")),
        ("Abre Chrome y busca libros de Física", None),
        ("Abre el PDF", None),
        ("¿Qué es un borrador de Word?", None),
        ('Explícame cómo usar control visual en "Rúbrica" para bajar', None),
        ("Si te pido que abre el PDF y hagas un borrador en Word, ¿puedes?", None),
        ("Abre el PDF y avísame si me respondieron", None),
        ("Oye, reacomoda mis bloques de hoy", None),
    ],
)
def test_realistic_routing(text, intent):
    assert desktop_intent(text) == intent


@pytest.mark.parametrize(
    ("text", "literal"),
    [
        ('En "Editor" escribe "Ñaño: + ^ {texto}"', "Ñaño: + ^ {texto}"),
        ('En "Editor" escribe lo que dice la pantalla', ""),
        ('Escribe "primero" e inserta "segundo"', ""),
    ],
)
def test_literal_input_comes_from_request_only(text, literal):
    assert literal_text(text) == literal


def setup(tmp_path):
    app, project = make_app(tmp_path)
    engine = app.state.action_engine
    engine.desktop_pro.codex = Mock(generate_json=AsyncMock())
    return app, project, engine


def test_composite_via_chat_and_explicit_approval_creates_verified_new_word_file(tmp_path):
    app, project, engine = setup(tmp_path)
    pdf = project / "Física.pdf"
    fixture_pdf(pdf)
    original = pdf.read_bytes()
    existing = project / "Borrador - Física.docx"
    existing.write_text("archivo existente", encoding="utf-8")
    engine.desktop_pro.codex.generate_json.return_value = {
        "found": True,
        "title": "Informe",
        "evidence": ["La tabla debe incluir unidades."],
        "paragraphs": ["Introducción", "Registra las mediciones con sus unidades."],
    }
    text = 'Abre "Física.pdf", encuentra la rúbrica y prepara un borrador en Word'
    with TestClient(app) as client:
        reply = client.post(
            "/api/chat", json={"session_id": "qa", "message": text, "pro_project": "Fisica"}
        ).json()
        pending = reply["action"]
        assert pending["name"] == "desktop.pro" and pending["requires_confirmation"]
        assert "Física.pdf" in pending["description"]
        payload = {"session_id": "qa", "action_id": pending["action_id"], "approve": True}
        endpoint = "/api/actions/decision"
        assert client.post(endpoint, json=payload).json()["action"]["status"] == "pending"
        assert (
            client.post(
                endpoint, json={**payload, "session_id": "otro", "choice": "autorizar-escritorio"}
            ).json()["action"]["status"]
            == "rejected"
        )
        engine.desktop_pro.codex.generate_json.assert_not_awaited()
        result = client.post(endpoint, json={**payload, "choice": "autorizar-escritorio"}).json()
        assert result["action"]["status"] == "completed", result
        assert result["action"]["details"]["steps"] == [
            "leer PDF",
            "verificar citas",
            "guardar DOCX",
        ]
    assert original == pdf.read_bytes()
    assert existing.read_text(encoding="utf-8") == "archivo existente"
    with ZipFile(project / "Borrador - Física 2.docx") as doc:
        assert doc.testzip() is None
        xml = fromstring(doc.read("word/document.xml"))
        assert "La tabla debe incluir unidades." in list(xml.itertext())
    assert not list(project.glob("*.tmp"))
    assert "La tabla debe incluir unidades." not in engine.audit.path.read_text(encoding="utf-8")
    assert (
        engine.desktop_pro.codex.generate_json.await_args.kwargs["model"]
        == engine.settings.codex_pro_model
    )


@pytest.mark.asyncio
async def test_wrong_quote_and_changed_source_fail_without_writing(tmp_path):
    _, project, engine = setup(tmp_path)
    path = project / "Física.pdf"
    fixture_pdf(path)
    args = {
        "mode": "draft",
        "project": "Fisica",
        "instruction": 'abre "Física.pdf" y arma un borrador en Word',
        "confirmed_project": str(project),
        "pdf": path.name,
        "pdf_version": fingerprint(path),
    }
    engine.desktop_pro.codex.generate_json.return_value = {
        "found": True,
        "title": "Informe",
        "evidence": ["Datos que no estaban en el PDF"],
        "paragraphs": ["Hola"],
    }
    assert not (await engine.desktop_pro.run(args, Event(), Mock())).success
    path.write_bytes(b"changed")
    assert not (await engine.desktop_pro.run(args, Event(), Mock())).success
    engine.desktop_pro.codex.generate_json.assert_awaited_once()
    assert not list(project.glob("*.docx"))


WINDOW = Window(23, 24, "Rúbrica", (-320, 40, 80, 240), (-315, 43, 75, 235))


def step(operation, **values):
    return {
        "operation": operation,
        "x": 90,
        "y": 60,
        "amount": -2,
        "confidence": 0.96,
        "observation": "Criterio visible",
        **values,
    }


def fake_io():
    frame = Frame(WINDOW, b"synthetic png", (200, 100), (-245, 80))
    return Mock(resolve=Mock(return_value=WINDOW), capture=Mock(return_value=frame))


@pytest.mark.asyncio
async def test_visual_loop_reobserves_after_each_input_and_reuses_engine(tmp_path):
    _, _, engine = setup(tmp_path)
    desktop = engine.desktop_pro
    desktop.io = fake_io()
    actions = [step("move"), step("click"), step("scroll"), step("finish")]

    async def model(**kwargs):
        assert kwargs["local_image_paths"][0].read_bytes() == b"synthetic png"
        return actions.pop(0)

    desktop.codex.generate_json.side_effect = model
    pending = await engine.try_handle(
        "phone", 'Usa control visual en "Rúbrica" para leer la última página', remote=True
    )
    voice = await engine.try_handle("phone", "confirma", remote=True)
    assert voice.requires_confirmation and voice.action_id == pending.action_id
    result = await engine.decide("phone", pending.action_id, True, "autorizar-escritorio")
    assert result.status is ActionStatus.COMPLETED
    assert result.details["steps"] == ["move", "click", "scroll"]
    assert desktop.io.capture.call_count == 4
    assert desktop.io.capture.return_value.point(90, 60) == (-140, 160)
    assert not list((engine.settings.data_dir / "tmp").glob("desktop-pro-*"))


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "unsafe",
    [
        step("click", confidence=0.5),
        step("click", x=200),
        step("scroll", amount=-20),
        step("type"),
        step("finish", observation=""),
        step("pause"),
    ],
)
async def test_unverified_visual_steps_do_not_send_input(tmp_path, unsafe):
    _, _, engine = setup(tmp_path)
    desktop = engine.desktop_pro
    desktop.io = fake_io()
    desktop.codex.generate_json.return_value = unsafe
    result = await desktop.run(
        {"mode": "window", "window": asdict(WINDOW), "instruction": "Ve al final"}, Event(), Mock()
    )
    assert not result.success
    desktop.io.input.assert_not_called()


@pytest.mark.asyncio
async def test_desktop_exclusive_and_local_stop_for_remote_job(tmp_path):
    _, _, engine = setup(tmp_path)
    desktop = engine.desktop_pro
    desktop.io = fake_io()
    entered = asyncio.Event()

    async def model(**_):
        entered.set()
        await asyncio.Event().wait()

    desktop.codex.generate_json.side_effect = model
    command = 'Usa control visual en "Rúbrica" para ver el final'
    first = await engine.try_handle("phone", command, remote=True)
    task = asyncio.create_task(
        engine.decide("phone", first.action_id, True, "autorizar-escritorio")
    )
    await asyncio.wait_for(entered.wait(), 3)
    assert engine.desktop_status("pc", local=True)["active"]
    assert not engine.desktop_status("other", local=False)["active"]
    assert not engine.stop_desktop("other", local=False)
    second = await engine.try_handle("pc", command)
    assert (
        await engine.decide("pc", second.action_id, True, "autorizar-escritorio")
    ).requires_confirmation
    opening = engine.catalog.prepare(ActionPlan(ActionName.APP_OPEN, {"app": "chrome"}))
    assert not (await engine._execute_catalog("pc", opening)).success
    assert engine.stop_desktop("pc", local=True)
    assert (await task).status is ActionStatus.CANCELLED
    assert not engine.desktop_status("pc", local=True)["active"]
    desktop.io.input.assert_not_called()
