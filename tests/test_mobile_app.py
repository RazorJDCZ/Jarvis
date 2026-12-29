from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ANDROID = ROOT / "mobile" / "android" / "app"


def test_android_shell_waits_for_real_microphone_and_authentication_state() -> None:
    source = (
        ANDROID / "src" / "main" / "java" / "com" / "juandi" / "jarvis" / "MainActivity.java"
    ).read_text(encoding="utf-8")

    assert 'addJavascriptInterface(new NativeBridge(), "JarvisNative")' in source
    assert "webConnectionReady" in source
    assert "pendingVoiceSubmit" in source
    assert '"recording".equals(voiceState)' in source
    assert "waitForAmbientStop" in source
    assert "Desbloquea Jarvis con tu biometría" in source


def test_android_ambient_voice_stops_cleanly_when_session_expires() -> None:
    source = (
        ANDROID
        / "src"
        / "main"
        / "java"
        / "com"
        / "juandi"
        / "jarvis"
        / "AmbientVoiceService.java"
    ).read_text(encoding="utf-8")

    assert "VoiceRequestException" in source
    assert "error.statusCode == 401 || error.statusCode == 403" in source
    assert "showProblemNotification" in source
    assert "Abre Jarvis y desbloquéalo con tu biometría" in source


def test_android_release_and_web_cache_versions_are_current() -> None:
    gradle = (ANDROID / "build.gradle.kts").read_text(encoding="utf-8")
    manifest = (ANDROID / "src" / "main" / "AndroidManifest.xml").read_text(
        encoding="utf-8"
    )
    app = (ROOT / "src" / "jarvis" / "web" / "app.js").read_text(encoding="utf-8")
    index = (ROOT / "src" / "jarvis" / "web" / "index.html").read_text(encoding="utf-8")
    styles = (ROOT / "src" / "jarvis" / "web" / "styles.css").read_text(encoding="utf-8")
    worker = (ROOT / "src" / "jarvis" / "web" / "service-worker.js").read_text(
        encoding="utf-8"
    )

    assert "versionCode = 8" in gradle
    assert 'versionName = "1.4.1"' in gradle
    assert "android.permission.MODIFY_AUDIO_SETTINGS" in manifest
    assert "syncNativeConnectionState" in app
    assert 'notifyNative("onVoiceState", "recording"' in app
    assert "include_acknowledged: true" in app
    assert 'id="notificationCenterDialog"' in index
    assert "styles.css?v=agent-v21" in index
    assert "html.native-android .notification-center-dialog" in styles
    assert "/static/styles.css?v=agent-v21" in worker
    assert "jarvis-assistant-interface-v54" in worker


def test_mobile_day_is_sectioned_and_voice_is_faster_without_an_apk() -> None:
    root = ROOT / "src" / "jarvis" / "web"
    html = (root / "organizer.html").read_text(encoding="utf-8")
    css = (root / "organizer.css").read_text(encoding="utf-8")
    organizer = (root / "organizer.js").read_text(encoding="utf-8")
    app = (root / "app.js").read_text(encoding="utf-8")

    for section in ("overview", "finances", "agenda", "ideas", "consumption", "connections"):
        assert f'data-mobile-view="{section}"' in html or section == "agenda"
    assert 'data-mobile-view="overview agenda"' in html
    assert 'id="events" role="region" aria-label="Próximos eventos" tabindex="0"' in html
    assert 'id="financeSummaryToggle"' in html
    assert 'class="day-core"' in html
    assert "mobile-day-tabs-ready" in organizer
    assert "syncFinanceDisclosures" in organizer
    assert "IntersectionObserver" in organizer
    assert 'api("overview")' in organizer
    assert "proposals?offset=" in organizer
    assert 'id="proposalsMore"' in html
    assert "content-visibility: auto" in css
    assert "data-day-section" in css
    assert "html.native-android .day-topbar { display: none; }" in css
    assert "grid-template-columns: repeat(2,minmax(0,1fr)); grid-auto-flow: row" in css
    assert "position: fixed; inset: auto 10px" in css
    assert "@keyframes daySectionIn" in css
    assert ".day-planner .day-panel-body { min-height: 0; flex: 1; overflow-y: auto;" in css
    assert ".finance-categories { display: grid" in css
    assert "appState.remote ? 1.03 : 1" in app
    assert "appState.remote ? 1.28 : 1.2" in app
    assert 'document.createElement("canvas")' in app
