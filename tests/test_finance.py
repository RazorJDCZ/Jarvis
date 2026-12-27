from __future__ import annotations

import base64
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from jarvis.config import Settings
from jarvis.main import create_app
from jarvis.services.finance import FinanceTracker
from jarvis.services.mail import MailService
from jarvis.services.organizer import Organizer


@pytest.fixture
def finance(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "jarvis.services.mail_store.protect",
        lambda value, decrypt=False: (
            base64.b64decode(value) if decrypt else base64.b64encode(value)
        ),
    )
    settings = Settings(
        project_root=tmp_path,
        brain_mode="fallback",
        action_model_planning=False,
        appa_auto_discover=False,
        voice_preload=False,
    )
    mail = MailService(settings, None)
    account = mail.store.connect(
        "google",
        "owner@example.com",
        {
            "access_token": "test",
            "refresh_token": "test",
            "expires_at": time.time() + 3600,
            "client": {"client_id": "fixture"},
        },
    )
    organizer = Organizer(settings, mail, None)
    return organizer.finance, mail, account


def add(
    mail,
    account,
    version,
    subject,
    body,
    *,
    sender="bancaenlinea@produbanco.com",
    received="2026-10-20T15:00:00+00:00",
):
    mail.store.ingest(
        account,
        {
            "thread_id": "thread-" + version,
            "version": version,
            "subject": subject,
            "sender": sender,
            "received": received,
            "body": body,
            "url": "https://mail.google.com/mail/#all/" + version,
            "message_id": "<" + version + "@example.com>",
        },
    )


def add_purchase(mail, account, version, day, month, amount, merchant):
    add(
        mail,
        account,
        version,
        f"Consumo tarjeta de débito por USD {amount}",
        f"Fecha y Hora: {day:02d}/{month:02d}/2026 10:00 "
        "Transacción: Consumo Tarjeta de Débito Produbanco Detalle "
        f"Valor: USD {amount} Establecimiento: {merchant} "
        "Cuenta Débito: XXXXXX12345 Atentamente Produbanco",
        received=f"2026-{month:02d}-{day:02d}T15:00:00+00:00",
    )


def test_finance_extracts_known_movements_and_ignores_promotions(finance):
    tracker, mail, account = finance
    add(
        mail,
        account,
        "purchase",
        "Consumo tarjeta de débito por USD 12.34",
        "Fecha y Hora: 20/Octubre/2026 10:00 Transacción: Consumo Tarjeta de Débito "
        "Produbanco Detalle Valor: USD 12.34 Establecimiento: KFC QUITO EC "
        "Cuenta Débito: ANA XXXXXX12345 Atentamente Produbanco",
    )
    add(
        mail,
        account,
        "transfer",
        "Transferencia enviada por $20.00",
        "Fecha y Hora: 20/10/2026 09:30:00 Transacción: Transferencia Acreditada "
        "Produbanco Detalle Beneficiario: Persona Uno Banco Beneficiario: Produbanco "
        "Cuenta Beneficiario: XXXXXX12345 Monto: $20.00 Descripción: Almuerzo "
        "Canal: App Móvil Referencia: 12345",
    )
    add(
        mail,
        account,
        "withdrawal",
        "Retiro de Efectivo Produbanco en Cajero Automático",
        "Fecha y Hora de Proceso: 19/10/2026 11:00 Transacción: Retiro de Efectivo "
        "Produbanco en Cajero Automático Detalle Monto: $10.00 Cuenta débito: ANA "
        "XXXXXX12345 Cajero: Produbanco Centro Si no realizaste esta transacción",
    )
    add(
        mail,
        account,
        "pichincha",
        "NOTIFICACION BANCO PICHINCHA",
        "TRANSFERENCIA Pago realizado correctamente Detalle Cuenta de origen: ******1234 "
        "Banco destino: DE UNA Cuenta acreditada: ******9999 Fecha: 18/10/2026 "
        "Nombre del beneficiario: Comercio Dos Identificación beneficiario: 1234567890 "
        "Monto: USD 5.25 Descripción: Número de documento: 12345",
        sender="Banco Pichincha <banco@pichincha.com>",
    )
    add(
        mail,
        account,
        "promo",
        "30% OFF en Rappi",
        "Válido en compras desde $30 y tope de descuento de $12 con tarjetas Produbanco.",
    )

    result = tracker.summary("2026-10")
    assert result["total_spent"] == "47.59"
    assert result["purchases"] == "12.34"
    assert result["transfers"] == "25.25"
    assert result["withdrawals"] == "10.00"
    assert result["transaction_count"] == 4
    assert len(result["transactions"]) == 4
    assert result["review_count"] == 2
    assert result["categories"][0]["name"] == "Transferencias"
    pichincha = next(item for item in result["transactions"] if item["bank"] == "Banco Pichincha")
    assert pichincha["merchant"] == "Comercio Dos"


def test_finance_uses_received_date_to_disambiguate_produbanco_numeric_date(finance):
    tracker, mail, account = finance
    add(
        mail,
        account,
        "november-transfer",
        "Transferencia enviada por $40.00",
        "Fecha y Hora: 11/01/2026 11:36:41 Transacción: Transferencia Acreditada "
        "Produbanco Detalle Beneficiario: Persona Uno Banco Beneficiario: Produbanco "
        "Cuenta Beneficiario: XXXXXX12345 Monto: $40.00 Descripción: Transferencia Local "
        "Canal: App Móvil Referencia: 12345",
        received="2026-11-01T16:36:50+00:00",
    )

    november = tracker.summary("2026-11")
    assert november["transfers"] == "40.00"
    assert november["transactions"][0]["occurred_at"].startswith("2026-11-01T11:36")
    assert tracker.summary("2026-01")["transaction_count"] == 0


def test_finance_extracts_pichincha_incoming_and_compact_outgoing_transfers(finance):
    tracker, mail, account = finance
    add(
        mail,
        account,
        "incoming-pichincha",
        "NOTIFICACION BANCO PICHINCHA",
        "Transferencia recibida correctamente Detalle Cuenta acreditada: ******9999 "
        "Fecha: 02/10/2026 Nombre del ordenante: Persona Remitente Monto: USD 12.50 "
        "Concepto: Apoyo Número de documento: 12345",
        sender="Banco Pichincha <banco@pichincha.com>",
        received="2026-10-02T15:25:39+00:00",
    )
    add(
        mail,
        account,
        "compact-pichincha",
        "NOTIFICACION BANCO PICHINCHA",
        "Transferencia exitosa! Realizaste una transferencia. Detalle de la transacción "
        "Monto: Concepto 8.51 Abono Cuenta de origen Número de cuenta: ******1234 "
        "Cuenta destino Nombre: Número de cuenta: Persona Destino Documento: 76546634 "
        "Fecha: 76546634 14/10/2026",
        sender="Banco Pichincha <banco@pichincha.com>",
        received="2026-10-15T02:55:19+00:00",
    )

    result = tracker.summary("2026-10")
    assert result["income"] == "12.50"
    assert result["transfers"] == "8.51"
    assert result["transaction_count"] == 1
    incoming = next(item for item in result["transactions"] if item["direction"] == "income")
    outgoing = next(item for item in result["transactions"] if item["direction"] == "expense")
    assert incoming["merchant"] == "Persona Remitente"
    assert outgoing["occurred_at"].startswith("2026-10-14")


def test_finance_classifies_banco_guayaquil_transfer_by_account_holder(finance):
    tracker, mail, account = finance
    add(
        mail,
        account,
        "guayaquil-transfer",
        "Transferencias Interbancarias",
        "Datos del Ordenante Titular Cuenta: Persona Uno No. de Cuenta: 000XXX1111 "
        "Datos del Beneficiario Titular Cuenta: Persona Dos No. de Cuenta: 222XXX3333 "
        "Banco de la Cuenta: BANCO PRODUBANCO "
        "Valor Transferido: 6.00 Total Debitado: 6.36 Concepto: Pago Transacción exitosa",
        sender="Banco Guayaquil <bancavirtual@bancoguayaquil.com>",
        received="2026-10-02T15:10:39+00:00",
    )

    ambiguous = tracker.summary("2026-10")
    assert ambiguous["transfers"] == "6.00"
    assert ambiguous["transactions"][0]["direction"] == "expense"

    incoming_tracker = FinanceTracker(mail.store, tracker.store, "Persona Dos")
    incoming = incoming_tracker.summary("2026-10")
    assert incoming["transfers"] == "0.00"
    assert incoming["income"] == "6.00"
    assert incoming["transactions"][0]["merchant"] == "Persona Uno"

    outgoing_tracker = FinanceTracker(mail.store, tracker.store, "Persona Uno")
    outgoing = outgoing_tracker.summary("2026-10")
    assert outgoing["transfers"] == "6.00"
    assert outgoing["income"] == "0.00"
    assert outgoing["transactions"][0]["merchant"] == "Persona Dos"


def test_finance_extracts_produbanco_purchase_refund_as_income(finance):
    tracker, mail, account = finance
    add(
        mail,
        account,
        "produbanco-refund",
        "Notificación Reverso Consumo Tarjeta de Débito Produbanco",
        "Fecha y Hora: 10/31/2026 20:16:47 Transacción: Reverso Consumo Tarjeta de "
        "Débito Produbanco Te informamos que se registró el reverso Detalle "
        "Valor: USD 7.25 Establecimiento: TIENDA UNO",
        received="2026-11-01T01:16:56+00:00",
    )

    result = tracker.summary("2026-10")
    assert result["income"] == "7.25"
    assert result["unparsed_count"] == 0
    assert result["transactions"][0]["kind"] == "refund"
    assert result["transactions"][0]["occurred_at"].startswith("2026-10-31")


def test_finance_manual_income_expense_update_and_delete(finance):
    tracker, _mail, _account = finance
    income = tracker.create_manual(
        direction="income",
        amount="120.75",
        occurred_on="2026-10-31",
        merchant="Reembolso entradas",
        category="entretenimiento",
        note="Aportes del grupo",
    )
    expense = tracker.create_manual(
        direction="expense",
        amount="5",
        occurred_on="2026-10-30",
        merchant="Agua",
        category="alimentacion",
    )

    summary = tracker.summary("2026-10")
    assert summary["income"] == "120.75"
    assert summary["total_spent"] == "5.00"
    manual = {item["id"]: item for item in summary["transactions"]}
    assert manual[income["id"]]["source"] == "manual"
    assert manual[income["id"]]["description"] == "Aportes del grupo"

    updated = tracker.update_manual(
        income["id"],
        version=income["version"],
        direction="income",
        amount="121.00",
        occurred_on="2026-10-31",
        merchant="Reembolso fútbol",
        category="entretenimiento",
        note="Aportes corregidos",
    )
    tracker.update(
        expense["id"],
        version=expense["version"],
        category="otros",
        included=False,
    )
    assert tracker.summary("2026-10")["income"] == "121.00"
    tracker.delete_manual(income["id"], version=updated["version"])
    assert tracker.summary("2026-10")["income"] == "0.00"


def test_finance_archive_preserves_each_message_in_the_same_gmail_thread(finance):
    tracker, mail, account = finance
    for version, day, amount in (("one", 10, "3.00"), ("two", 11, "4.00")):
        mail.store.ingest(
            account,
            {
                "thread_id": "shared-bank-thread",
                "version": version,
                "subject": "Consumo tarjeta de débito",
                "sender": "Produbanco <bancaenlinea@produbanco.com>",
                "received": f"2026-10-{day:02d}T15:00:00+00:00",
                "body": f"Fecha y Hora: {day}/10/2026 10:00 Transacción: Consumo Tarjeta "
                f"de Débito Produbanco Detalle Valor: USD {amount} Establecimiento: TIENDA "
                "Cuenta Débito: XXXXXX12345",
                "url": "https://mail.google.com/mail/#all/shared-bank-thread",
            },
        )
    assert len(mail.store.list(True)) == 1
    assert len(mail.store.archived_messages()) == 2
    assert tracker.summary("2026-10")["total_spent"] == "7.00"


def test_finance_counts_notification_copies_once_without_merging_equal_purchases(finance):
    tracker, mail, account = finance
    add_purchase(mail, account, "original", 20, 10, "12.34", "KFC")
    add_purchase(mail, account, "different-purchase", 20, 10, "12.34", "KFC")
    original = next(
        row for row in mail.store.archived_messages() if row["version"] == "original"
    )
    with mail.store.db() as db:
        db.execute(
            "INSERT INTO accounts(id,provider,email) VALUES ('copy','google','copy@test.org')"
        )
    mail.store.archive("copy", {**original, "version": "copy", "thread_id": "different-thread"})
    tracker.update(
        original["id"], version="original", category="alimentacion", included=False,
    )

    tz = ZoneInfo("America/Guayaquil")
    transactions, _ = tracker._transactions(
        datetime(2026, 10, 1, tzinfo=tz), datetime(2026, 11, 1, tzinfo=tz)
    )
    assert {item["version"]: item["included"] for item in transactions} == {
        "original": False, "different-purchase": True,
    }
    assert tracker.summary("2026-10")["total_spent"] == "12.34"


def test_finance_review_can_exclude_and_recategorize_without_changing_mail(finance):
    tracker, mail, account = finance
    add(
        mail,
        account,
        "transfer",
        "Transferencia enviada por $9.50",
        "Fecha y Hora: 20/10/2026 09:30 Transacción: Transferencia Acreditada Produbanco "
        "Beneficiario: Cuenta propia Banco Beneficiario: Produbanco Cuenta Beneficiario: "
        "XXXXXX12345 Monto: $9.50 Descripción: Ahorro Canal: App Móvil Referencia: 123",
    )
    transaction = tracker.summary("2026-10")["transactions"][0]
    tracker.update(
        transaction["id"],
        version=transaction["version"],
        category="otros",
        included=False,
    )
    updated = tracker.summary("2026-10")
    assert updated["total_spent"] == "0.00"
    assert updated["transactions"][0]["included"] is False
    assert updated["transactions"][0]["reviewed"] is True
    assert mail.store.get(mail.store.list(True)[0]["id"])["body"]


def test_finance_api_and_chat_query(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "jarvis.services.mail_store.protect",
        lambda value, decrypt=False: (
            base64.b64decode(value) if decrypt else base64.b64encode(value)
        ),
    )
    config = Settings(
        project_root=tmp_path,
        brain_mode="fallback",
        action_model_planning=False,
        appa_auto_discover=False,
        voice_preload=False,
        safe_actions_enabled=False,
    )
    app = create_app(config)
    account = app.state.mail.store.connect("google", "owner@example.com", {})
    add(
        app.state.mail,
        account,
        "purchase",
        "Consumo tarjeta de débito por USD 7.25",
        "Fecha y Hora: 20/Octubre/2026 10:00 Transacción: Consumo Tarjeta de Débito "
        "Produbanco Detalle Valor: USD 7.25 Establecimiento: KFC Cuenta Débito: XXXXXX1",
    )
    with TestClient(app) as client:
        response = client.get("/api/organizer/finance?month=2026-10")
        assert response.status_code == 200 and response.json()["total_spent"] == "7.25"
        chat = client.post(
            "/api/chat", json={"message": "¿Cuánto he gastado en octubre de 2026?"}
        ).json()
        assert chat["provider"] == "local-finance" and "$7.25" in chat["response"]
        assert client.get("/api/organizer/finance?month=octubre").status_code == 400


def test_finance_20_budgets_profile_history_and_csv(finance):
    tracker, mail, account = finance
    add_purchase(mail, account, "food", 20, 10, "40.00", "KFC QUITO EC")
    add_purchase(mail, account, "prior", 20, 9, "25.00", "KFC QUITO EC")

    assert tracker.set_budget("total", "200.00")["monthly_limit"] == "200.00"
    assert tracker.set_budget("alimentacion", "60")["monthly_limit"] == "60.00"
    profile = tracker.set_profile(monthly_income="500", savings_goal="100")
    assert profile["monthly_income"] == "500.00"

    result = tracker.summary("2026-10")
    assert result["budget"] == {
        "limit": "200.00",
        "configured": True,
        "source": "total",
        "spent": "40.00",
        "remaining": "160.00",
        "used_percent": 20.0,
    }
    food = next(item for item in result["categories"] if item["id"] == "alimentacion")
    assert food["budget"] == "60.00" and food["budget_remaining"] == "20.00"
    assert result["history"][-2]["total"] == "25.00"
    assert result["history"][-1]["total"] == "40.00"
    assert result["profile"]["monthly_income"] == "500.00"
    assert float(result["projection"]["amount"]) >= 40

    name, content = tracker.csv_export("2026-10")
    decoded = content.decode("utf-8-sig")
    assert name == "jarvis-finanzas-2026-10.csv"
    assert "Fecha,Banco,Tipo,Comercio" in decoded
    assert "KFC" in decoded and "40.00" in decoded


def test_finance_20_detects_recurring_anomaly_and_remembers_merchant(finance):
    tracker, mail, account = finance
    for version, month in (("spotify-aug", 8), ("spotify-sep", 9), ("spotify-oct", 10)):
        add_purchase(mail, account, version, 10, month, "9.99", "SPOTIFY QUITO EC")
    for version, month in (("amazon-may", 5), ("amazon-jun", 6), ("amazon-jul", 7)):
        add_purchase(mail, account, version, 12, month, "10.00", "AMAZON QUITO EC")
    add_purchase(mail, account, "amazon-oct", 12, 10, "100.00", "AMAZON QUITO EC")
    add_purchase(
        mail,
        account,
        "coffee-one",
        13,
        10,
        "4.00",
        "PAYPHONE * CAFETERIA QUITO EC",
    )
    add_purchase(
        mail,
        account,
        "coffee-two",
        14,
        10,
        "5.00",
        "PAYPHONE * CAFETERIA QUITO EC",
    )

    first = next(
        item for item in tracker.summary("2026-10")["transactions"] if item["amount"] == "4.00"
    )
    tracker.update(
        first["id"],
        version=first["version"],
        category="alimentacion",
        included=True,
        merchant="Cafetería Central",
        remember_merchant=True,
    )
    result = tracker.summary("2026-10")
    coffees = [item for item in result["transactions"] if item["amount"] in {"4.00", "5.00"}]
    assert {item["merchant"] for item in coffees} == {"Cafetería Central"}
    spotify = next(item for item in result["recurring"] if item["merchant"] == "Spotify")
    assert spotify["monthly_estimate"] == "9.99" and spotify["confidence"] == "high"
    amazon = next(item for item in result["alerts"] if item["merchant"] == "Amazon")
    assert amazon["amount"] == "100.00" and amazon["baseline"] == "10.00"


def test_finance_20_api_configuration_query_and_export(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "jarvis.services.mail_store.protect",
        lambda value, decrypt=False: (
            base64.b64decode(value) if decrypt else base64.b64encode(value)
        ),
    )
    config = Settings(
        project_root=tmp_path,
        brain_mode="fallback",
        action_model_planning=False,
        appa_auto_discover=False,
        voice_preload=False,
    )
    app = create_app(config)
    account = app.state.mail.store.connect("google", "owner@example.com", {})
    add_purchase(app.state.mail, account, "finance-api", 20, 10, "7.25", "KFC")
    with TestClient(app) as client:
        budget = client.put(
            "/api/organizer/finance/budget",
            json={"category": "total", "monthly_limit": "100"},
        )
        assert budget.status_code == 200 and budget.json()["monthly_limit"] == "100.00"
        assert (
            client.put(
                "/api/organizer/finance/profile",
                json={"monthly_income": "500", "savings_goal": "100"},
            ).status_code
            == 200
        )
        queried = client.post("/api/organizer/finance/query", json={"month": "2026-10"})
        assert queried.status_code == 200 and queried.json()["budget"]["limit"] == "100.00"
        exported = client.get("/api/organizer/finance/export.csv?month=2026-10")
        assert exported.status_code == 200
        assert exported.content.startswith(b"\xef\xbb\xbf")
        assert "jarvis-finanzas-2026-10.csv" in exported.headers["content-disposition"]
        invalid = client.put(
            "/api/organizer/finance/profile",
            json={"monthly_income": "50", "savings_goal": "100"},
        )
        assert invalid.status_code == 400
        created = client.post(
            "/api/organizer/finance/manual",
            json={
                "direction": "income",
                "amount": "120.75",
                "occurred_on": "2026-10-31",
                "merchant": "Reembolso entradas",
                "category": "entretenimiento",
                "note": "Aportes del grupo",
            },
        )
        assert created.status_code == 200
        record = created.json()
        assert client.post(
            f"/api/organizer/finance/manual/{record['id']}/delete",
            json={"version": record["version"]},
        ).status_code == 200
